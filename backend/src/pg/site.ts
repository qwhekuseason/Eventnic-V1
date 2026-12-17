/**
 * The smaller pieces: account profile, contact form, newsletter, organizer broadcasts and
 * signed Cloudinary uploads.
 */
import { createHash, randomUUID } from 'crypto';
import { and, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as s from '../db/schema';
import type { AppDatabase } from '../db/client';
import type { SessionInfo } from '../auth/service';
import type { Mailer } from '../auth/delivery';
import { logger } from '../lib/logger';
import { ApiError, asSystem, asUser, escapeHtml, requireRole, requireUser } from './common';
import { uploadedImage } from './marketplace';
import { assertManages } from './tickets';

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
export const profileInput = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(120).optional(),
  avatarUrl: z.union([uploadedImage, z.literal('')]).optional(),
  organizer: z.object({
    companyName: z.string().trim().max(160).optional(),
    registrationNumber: z.string().trim().max(60).optional(),
    ghanaCardNumber: z.union([
      z.string().trim().toUpperCase().regex(/^GHA-\d{9}-\d$/, 'Enter the Ghana Card number as GHA-123456789-0.'),
      z.literal(''),
    ]).optional(),
  }).strict().optional(),
}).strict();

export async function getProfile(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireUser(auth);
  const [u] = await asUser(db, me, (tx) => tx.select({ name: s.users.name, avatarUrl: s.users.avatarUrl, organizer: s.users.organizerProfile })
    .from(s.users).where(eq(s.users.id, me.user.id)).limit(1));
  return { name: u.name, avatarUrl: u.avatarUrl ?? '', organizer: (u.organizer as Record<string, string> | null) ?? {} };
}

export async function updateProfile(db: AppDatabase, auth: SessionInfo | undefined, input: z.infer<typeof profileInput>) {
  const me = requireUser(auth);
  if (input.organizer && me.user.role !== 'ORGANIZER') throw new ApiError(403, 'forbidden', 'Only organizers have business details.');
  await asUser(db, me, (tx) => tx.update(s.users).set({
    ...(input.name ? { name: input.name } : {}),
    ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl || null } : {}),
    ...(input.organizer ? {
      organizerProfile: Object.fromEntries(Object.entries(input.organizer).filter(([, v]) => v)),
    } : {}),
  }).where(eq(s.users.id, me.user.id)));
  return getProfile(db, auth);
}

// ---------------------------------------------------------------------------
// Contact and newsletter
// ---------------------------------------------------------------------------
export const contactInput = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().min(10, 'Write at least 10 characters.').max(5000),
}).strict();

export async function submitContact(db: AppDatabase, input: z.infer<typeof contactInput>) {
  // No RETURNING: only staff can read messages back.
  await asUser(db, undefined, (tx) => tx.insert(s.contactMessages).values({ id: randomUUID(), ...input, subject: input.subject || null }));
  return { received: true };
}

export const newsletterInput = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254) }).strict();

/** Always answers the same way, so the form can't be used to test who is subscribed. */
export async function subscribe(db: AppDatabase, email: string) {
  await asUser(db, undefined, (tx) => tx.insert(s.newsletterSubscribers).values({ id: randomUUID(), email }).onConflictDoNothing());
  return { subscribed: true };
}

// ---------------------------------------------------------------------------
// Broadcasts
// ---------------------------------------------------------------------------
export const MAX_BROADCASTS_PER_DAY = 5;
const MAX_RECIPIENTS = 5000;

export const broadcastInput = z.object({
  subject: z.string().trim().min(3, 'Add a subject.').max(150),
  message: z.string().trim().min(10, 'Write at least 10 characters.').max(5000),
  audience: z.enum(['attendees', 'voters', 'all']).default('attendees'),
}).strict();

export async function listBroadcasts(db: AppDatabase, auth: SessionInfo | undefined, eventId: string) {
  const me = requireUser(auth);
  await assertManages(db, me, eventId);
  const rows = await asUser(db, me, (tx) => tx.select({ b: s.broadcasts, sender: s.users.name })
    .from(s.broadcasts).leftJoin(s.users, eq(s.users.id, s.broadcasts.sentBy))
    .where(eq(s.broadcasts.eventId, eventId)).orderBy(desc(s.broadcasts.createdAt)).limit(100));
  return rows.map(({ b, sender }) => ({
    id: b.id, subject: b.subject, message: b.body, recipientCount: b.recipientCount, sentBy: sender ?? '', sentAt: b.createdAt.getTime(),
  }));
}

async function recipientsOf(db: AppDatabase, eventId: string, audience: 'attendees' | 'voters' | 'all') {
  return asSystem(db, async (tx) => {
    const emails = new Set<string>();
    if (audience !== 'voters') {
      const holders = await tx.selectDistinct({ e: s.tickets.holderEmail }).from(s.tickets)
        .where(and(eq(s.tickets.eventId, eventId), isNotNull(s.tickets.holderEmail))).limit(MAX_RECIPIENTS);
      holders.forEach((r) => r.e && emails.add(r.e.toLowerCase()));
    }
    const kinds: Array<'ticket' | 'vote'> = audience === 'attendees' ? ['ticket'] : audience === 'voters' ? ['vote'] : ['ticket', 'vote'];
    const buyers = await tx.selectDistinct({ e: s.orders.buyerEmail }).from(s.orders)
      .where(and(eq(s.orders.eventId, eventId), eq(s.orders.status, 'paid'), inArray(s.orders.kind, kinds), isNotNull(s.orders.buyerEmail)))
      .limit(MAX_RECIPIENTS);
    buyers.forEach((r) => r.e && emails.add(r.e.toLowerCase()));
    return [...emails].slice(0, MAX_RECIPIENTS);
  });
}

/**
 * Emails ticket holders and/or voters of an event. Each person gets their own copy (no shared
 * To/BCC list). The send happens in the background; the request returns once it is queued.
 */
export async function sendBroadcast(
  deps: { db: AppDatabase; mailer: Mailer }, auth: SessionInfo | undefined, eventId: string, input: z.infer<typeof broadcastInput>,
) {
  const me = requireUser(auth);
  await assertManages(deps.db, me, eventId);
  const since = new Date(Date.now() - 86_400_000);
  const [{ n }] = await asUser(deps.db, me, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(s.broadcasts)
    .where(and(eq(s.broadcasts.eventId, eventId), gte(s.broadcasts.createdAt, since))));
  if (n >= MAX_BROADCASTS_PER_DAY) {
    throw new ApiError(429, 'broadcast_limit', `You can send ${MAX_BROADCASTS_PER_DAY} messages per event a day. Try again tomorrow.`);
  }
  const recipients = await recipientsOf(deps.db, eventId, input.audience);
  if (!recipients.length) throw new ApiError(422, 'no_recipients', input.audience === 'voters' ? 'Nobody has voted with an email address yet.' : 'Nobody has a ticket with an email address yet.');

  const [event] = await asUser(deps.db, me, (tx) => tx.select({ title: s.events.title, organizerName: s.events.organizerName }).from(s.events).where(eq(s.events.id, eventId)).limit(1));
  const id = randomUUID();
  await asUser(deps.db, me, (tx) => tx.insert(s.broadcasts).values({
    id, eventId, sentBy: me.user.id, subject: input.subject, body: input.message, recipientCount: recipients.length,
  }));

  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1c1b1f;max-width:560px">
<p style="color:#666;font-size:13px">A message from ${escapeHtml(event.organizerName)} about ${escapeHtml(event.title)}</p>
<p>${escapeHtml(input.message).replace(/\n/g, '<br/>')}</p>
<p style="color:#888;font-size:12px;margin-top:24px">You're getting this because you have a ticket or voted for this event on Eventnic.</p></div>`;
  const text = `A message from ${event.organizerName} about ${event.title}\n\n${input.message}\n\n— Sent with Eventnic`;
  void (async () => {
    let failed = 0;
    for (let i = 0; i < recipients.length; i += 5) {
      const batch = recipients.slice(i, i + 5);
      const results = await Promise.allSettled(batch.map((to) => deps.mailer.send({ to, subject: input.subject, text, html })));
      failed += results.filter((r) => r.status === 'rejected').length;
    }
    if (failed) logger.warn('Some broadcast emails failed', { broadcastId: id, failed, total: recipients.length });
  })();

  return { id, recipientCount: recipients.length };
}

// ---------------------------------------------------------------------------
// Cloudinary signed uploads
// ---------------------------------------------------------------------------
export interface CloudinaryConfig { cloudName: string; apiKey: string; apiSecret: string }

export const uploadPurpose = z.object({ purpose: z.enum(['listing', 'event', 'avatar', 'nominee']) }).strict();

const PURPOSE_ROLES = {
  listing: ['VENDOR'],
  event: ['ORGANIZER'],
  avatar: ['ORGANIZER', 'NOMINEE', 'VOTER', 'VENDOR'],
  nominee: ['ORGANIZER', 'NOMINEE'],
} as const;

/**
 * Signs one direct upload. The browser sends the file straight to Cloudinary with these
 * fields; Cloudinary rejects anything whose parameters don't match the signature, so the
 * folder, formats and size cap can't be changed client-side. Signatures expire after an hour.
 */
export function signUpload(cfg: CloudinaryConfig | null, auth: SessionInfo | undefined, purpose: keyof typeof PURPOSE_ROLES) {
  const me = requireRole(auth, ...PURPOSE_ROLES[purpose]);
  if (!cfg) throw new ApiError(503, 'uploads_not_configured', 'Photo uploads are not set up yet.');
  const params: Record<string, string> = {
    allowed_formats: 'jpg,jpeg,png,webp',
    folder: `eventnic/${purpose}/${me.user.id}`,
    timestamp: String(Math.floor(Date.now() / 1000)),
    transformation: 'c_limit,w_1600,h_1600',
  };
  const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  const signature = createHash('sha1').update(toSign + cfg.apiSecret).digest('hex');
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`,
    fields: { ...params, api_key: cfg.apiKey, signature },
    maxBytes: 8 * 1024 * 1024,
  };
}
