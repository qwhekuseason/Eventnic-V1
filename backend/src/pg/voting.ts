/**
 * Voting and nominations on Postgres.
 *
 *   results        public vote counts per category (published and ended events only)
 *   ResultsHub     live results over Server-Sent Events: one poller per watched event
 *   nominations    public nomination form; organizers accept (adds a nominee) or reject
 *   my nominees    a nominee's standings and their own campaign card
 *   USSD           dial code → event code → nominee code → number of votes → confirm → MoMo
 *
 * Votes are always paid: they are counted only by finalizeOrder after Paystack confirms the
 * payment (web checkout callback or the signed webhook), never by these functions.
 */
import { randomUUID, timingSafeEqual } from 'crypto';
import type { Response } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as s from '../db/schema';
import type { AppDatabase, Tx } from '../db/client';
import { claimNomineeProfiles, normalizePhone, type SessionInfo } from '../auth/service';
import { logger } from '../lib/logger';
import { ApiError, UUID, asSystem, asUser, endOfDay, friendlyDbError, isoDate, notFound, priceOrder, requireUser, toCedis, loadFees } from './common';
import { createUssdVoteOrder, failPendingOrder, type OrderDeps } from './orders';
import { assertManages } from './tickets';

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------
export interface EventResults {
  eventId: string;
  totalVotes: number;
  categories: Array<{ id: string; name: string; nominees: Array<{ id: string; name: string; votes: number }> }>;
}

async function readResults(tx: Tx, eventId: string): Promise<EventResults> {
  const cats = await tx.select({ id: s.votingCategories.id, name: s.votingCategories.name }).from(s.votingCategories)
    .where(eq(s.votingCategories.eventId, eventId)).orderBy(asc(s.votingCategories.sortOrder), asc(s.votingCategories.createdAt));
  const noms = await tx.select({ id: s.nominees.id, name: s.nominees.name, votes: s.nominees.voteCount, categoryId: s.nominees.categoryId })
    .from(s.nominees).where(eq(s.nominees.eventId, eventId)).orderBy(desc(s.nominees.voteCount), asc(s.nominees.name));
  return {
    eventId,
    totalVotes: noms.reduce((n, x) => n + x.votes, 0),
    categories: cats.map((c) => ({
      id: c.id,
      name: c.name,
      nominees: noms.filter((n) => n.categoryId === c.id).map(({ id, name, votes }) => ({ id, name, votes })),
    })),
  };
}

/** Finds a public (published or ended) event by id or slug; RLS hides everything else. */
async function publicEventId(db: AppDatabase, idOrSlug: string): Promise<string> {
  const [e] = await asUser(db, undefined, (tx) => tx.select({ id: s.events.id }).from(s.events)
    .where(UUID.test(idOrSlug) ? eq(s.events.id, idOrSlug) : eq(s.events.slug, idOrSlug)).limit(1));
  if (!e) throw notFound('Event');
  return e.id;
}

export async function eventResults(db: AppDatabase, idOrSlug: string): Promise<EventResults> {
  const id = await publicEventId(db, idOrSlug);
  return asUser(db, undefined, (tx) => readResults(tx, id));
}

/**
 * Pushes results to browsers as they change. Each watched event has one poller (every
 * `intervalMs`) no matter how many people watch, so the database load does not grow with the
 * audience. Neon's pooled connections don't support LISTEN/NOTIFY, hence polling.
 */
export class ResultsHub {
  private feeds = new Map<string, { clients: Set<Response>; last: string; timer: NodeJS.Timeout; busy: boolean }>();
  private clientCount = 0;

  constructor(private db: AppDatabase, private opts = { intervalMs: 3000, heartbeatMs: 25_000, maxClients: 2000 }) {}

  get size() {
    return this.clientCount;
  }

  async subscribe(idOrSlug: string, res: Response): Promise<void> {
    if (this.clientCount >= this.opts.maxClients) throw new ApiError(503, 'busy', 'Live results are busy right now. Refresh to see the latest.');
    const eventId = await publicEventId(this.db, idOrSlug);
    const first = await asUser(this.db, undefined, (tx) => readResults(tx, eventId));

    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write('retry: 5000\n\n');
    const payload = JSON.stringify(first);
    res.write(`event: results\ndata: ${payload}\n\n`);

    let feed = this.feeds.get(eventId);
    if (!feed) {
      const created = { clients: new Set<Response>(), last: payload, busy: false, timer: setInterval(() => void this.poll(eventId), this.opts.intervalMs) };
      created.timer.unref();
      this.feeds.set(eventId, created);
      feed = created;
    }
    feed.clients.add(res);
    this.clientCount++;

    const heartbeat = setInterval(() => res.write(': ping\n\n'), this.opts.heartbeatMs);
    heartbeat.unref();
    res.on('close', () => {
      clearInterval(heartbeat);
      const f = this.feeds.get(eventId);
      if (f?.clients.delete(res)) this.clientCount--;
      if (f && f.clients.size === 0) {
        clearInterval(f.timer);
        this.feeds.delete(eventId);
      }
    });
  }

  /** Reads once and fans out to every watcher, only when something changed. */
  private async poll(eventId: string) {
    const feed = this.feeds.get(eventId);
    if (!feed || feed.busy) return;
    feed.busy = true;
    try {
      const payload = JSON.stringify(await asUser(this.db, undefined, (tx) => readResults(tx, eventId)));
      if (payload !== feed.last) {
        feed.last = payload;
        for (const c of feed.clients) c.write(`event: results\ndata: ${payload}\n\n`);
      }
    } catch (err) {
      logger.warn('Live results poll failed', { eventId, error: (err as Error).message });
    } finally {
      feed.busy = false;
    }
  }

  /** Ends every stream (graceful shutdown). */
  closeAll() {
    for (const [id, f] of this.feeds) {
      clearInterval(f.timer);
      for (const c of f.clients) c.end();
      this.feeds.delete(id);
    }
    this.clientCount = 0;
  }
}

// ---------------------------------------------------------------------------
// Nominations
// ---------------------------------------------------------------------------
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);

export const nominationInput = z.object({
  categoryId: z.string().regex(UUID, 'Pick a category.'),
  nomineeName: z.string().trim().min(2, 'Enter the nominee’s name.').max(120),
  nomineeEmail: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254).or(z.literal('')).optional(),
  nomineePhone: z.string().trim().max(20).or(z.literal('')).optional()
    .refine((v) => !v || normalizePhone(v) !== null, 'Enter a valid phone number, like 024 123 4567.'),
  reason: optionalText(2000),
  submittedByName: optionalText(120),
  submittedByEmail: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254).or(z.literal('')).optional(),
}).strict();

export interface NominationDto {
  id: string;
  categoryId: string;
  categoryName: string;
  nomineeName: string;
  nomineeEmail: string | null;
  nomineePhone: string | null;
  reason: string | null;
  submittedByName: string | null;
  submittedByEmail: string | null;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: number;
}

/** Public form. Accepted only while the organizer has nominations open (enforced by RLS too). */
export async function submitNomination(db: AppDatabase, auth: SessionInfo | undefined, eventId: string, input: z.infer<typeof nominationInput>) {
  if (!UUID.test(eventId)) throw notFound('Event');
  try {
    return await asUser(db, auth && !auth.mfaRequired ? auth : undefined, async (tx) => {
      const [event] = await tx.select({ id: s.events.id, open: s.events.nominationsOpen, status: s.events.status }).from(s.events).where(eq(s.events.id, eventId)).limit(1);
      if (!event) throw notFound('Event');
      if (event.status !== 'published' || !event.open) throw new ApiError(422, 'nominations_closed', 'Nominations are closed for this event.');
      const [cat] = await tx.select({ id: s.votingCategories.id }).from(s.votingCategories)
        .where(and(eq(s.votingCategories.id, input.categoryId), eq(s.votingCategories.eventId, eventId))).limit(1);
      if (!cat) throw notFound('Category');
      // The public can't read nominations back, so no RETURNING (RLS checks it against SELECT).
      const id = randomUUID();
      await tx.insert(s.nominations).values({
        id,
        eventId,
        categoryId: cat.id,
        nomineeName: input.nomineeName,
        nomineeEmail: input.nomineeEmail || null,
        nomineePhone: input.nomineePhone ? normalizePhone(input.nomineePhone) : null,
        reason: input.reason ?? null,
        submittedByName: input.submittedByName ?? null,
        submittedByEmail: input.submittedByEmail || null,
        status: 'pending',
      });
      return { id, status: 'pending' as const };
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    return friendlyDbError(err, { '42501': 'Nominations are closed for this event.' });
  }
}

export async function listNominations(db: AppDatabase, auth: SessionInfo | undefined, eventId: string, status?: NominationDto['status']): Promise<NominationDto[]> {
  const me = requireUser(auth);
  await assertManages(db, me, eventId);
  return asUser(db, me, async (tx) => {
    const rows = await tx.select({ n: s.nominations, categoryName: s.votingCategories.name }).from(s.nominations)
      .innerJoin(s.votingCategories, eq(s.votingCategories.id, s.nominations.categoryId))
      .where(and(eq(s.nominations.eventId, eventId), status ? eq(s.nominations.status, status) : undefined))
      .orderBy(desc(s.nominations.createdAt)).limit(1000);
    return rows.map(({ n, categoryName }) => ({
      id: n.id, categoryId: n.categoryId, categoryName, nomineeName: n.nomineeName, nomineeEmail: n.nomineeEmail, nomineePhone: n.nomineePhone,
      reason: n.reason, submittedByName: n.submittedByName, submittedByEmail: n.submittedByEmail, status: n.status, createdAt: n.createdAt.getTime(),
    }));
  });
}

/** Accepting puts the person on the ballot with the next nominee code; they claim it by signing in. */
export async function decideNomination(db: AppDatabase, auth: SessionInfo | undefined, eventId: string, nominationId: string, decision: 'accept' | 'reject') {
  const me = requireUser(auth);
  if (!UUID.test(nominationId)) throw notFound('Nomination');
  await assertManages(db, me, eventId);
  try {
    return await asUser(db, me, async (tx) => {
      const [n] = await tx.select().from(s.nominations)
        .where(and(eq(s.nominations.id, nominationId), eq(s.nominations.eventId, eventId))).for('update').limit(1);
      if (!n) throw notFound('Nomination');
      if (n.status !== 'pending') throw new ApiError(409, 'already_decided', `This nomination was already ${n.status}.`);
      let nomineeId: string | null = null;
      if (decision === 'accept') {
        // Serialize code allocation per event so two acceptances can't pick the same code.
        await tx.select({ id: s.events.id }).from(s.events).where(eq(s.events.id, eventId)).for('update').limit(1);
        const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(nullif(regexp_replace(${s.nominees.code}, '\\D', '', 'g'), '')::int), 0)` })
          .from(s.nominees).where(eq(s.nominees.eventId, eventId));
        const [nominee] = await tx.insert(s.nominees).values({
          eventId,
          categoryId: n.categoryId,
          name: n.nomineeName,
          email: n.nomineeEmail,
          phone: n.nomineePhone,
          description: n.reason,
          code: String(Number(max) + 1).padStart(2, '0'),
        }).returning({ id: s.nominees.id });
        nomineeId = nominee.id;
      }
      await tx.update(s.nominations).set({ status: decision === 'accept' ? 'accepted' : 'rejected' }).where(eq(s.nominations.id, n.id));
      return { id: n.id, status: decision === 'accept' ? 'accepted' : 'rejected', nomineeId };
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    return friendlyDbError(err);
  }
}

// ---------------------------------------------------------------------------
// A nominee's own view
// ---------------------------------------------------------------------------
export interface NomineeStanding {
  nomineeId: string;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  eventStatus: string;
  categoryId: string;
  category: string;
  code: string;
  ussdCode: string;
  name: string;
  description: string;
  imageUrl: string;
  socialLink: string;
  votes: number;
  rank: number;
  totalNominees: number;
  leaderVotes: number;
  votePrice: number;
  votingEndDate: string;
}

export async function myNominees(db: AppDatabase, auth: SessionInfo | undefined): Promise<NomineeStanding[]> {
  const me = requireUser(auth);
  const mine = await asUser(db, me, (tx) => tx.select({ n: s.nominees, e: s.events, categoryName: s.votingCategories.name }).from(s.nominees)
    .innerJoin(s.events, eq(s.events.id, s.nominees.eventId))
    .innerJoin(s.votingCategories, eq(s.votingCategories.id, s.nominees.categoryId))
    .where(eq(s.nominees.userId, me.user.id)).orderBy(desc(s.events.createdAt)).limit(100));
  if (!mine.length) return [];
  // Rivals' counts come through a separate system read (never nested inside the user's
  // transaction): RLS would hide them while the event is not yet public, and only ids and
  // counts are taken, no contact details.
  const categoryIds = [...new Set(mine.map(({ n }) => n.categoryId))];
  const allRivals = await asSystem(db, (tx) => tx.select({ id: s.nominees.id, categoryId: s.nominees.categoryId, votes: s.nominees.voteCount })
    .from(s.nominees).where(inArray(s.nominees.categoryId, categoryIds)).orderBy(desc(s.nominees.voteCount)));
  {
    const out: NomineeStanding[] = [];
    for (const { n, e, categoryName } of mine) {
      const rivals = allRivals.filter((r) => r.categoryId === n.categoryId);
      const rank = rivals.findIndex((r) => r.id === n.id) + 1;
      out.push({
        nomineeId: n.id, eventId: e.id, eventSlug: e.slug, eventTitle: e.title, eventStatus: e.status, categoryId: n.categoryId, category: categoryName,
        code: n.code, ussdCode: e.ussdCode ?? '', name: n.name, description: n.description ?? '', imageUrl: n.photoUrl ?? '', socialLink: n.socialLink ?? '',
        votes: n.voteCount, rank, totalNominees: rivals.length, leaderVotes: rivals[0]?.votes ?? 0,
        votePrice: toCedis(e.votePricePesewas), votingEndDate: isoDate(e.votingEndsAt),
      });
    }
    return out;
  }
}

/** Re-runs claiming for a signed-in user (e.g. an organizer just added them as a nominee). */
export async function claimMyNominees(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireUser(auth);
  await asSystem(db, async (tx) => {
    const [user] = await tx.select().from(s.users).where(eq(s.users.id, me.user.id)).limit(1);
    if (user) await claimNomineeProfiles(tx, user);
  });
  return myNominees(db, auth);
}

const MAX_PHOTO_CHARS = 1_400_000;
export const nomineeProfileInput = z.object({
  description: z.string().trim().max(1000).optional(),
  imageUrl: z.string().max(MAX_PHOTO_CHARS).refine(
    (v) => v === '' || /^https:\/\//.test(v) || /^data:image\/(png|jpe?g|webp);base64,/.test(v),
    'Photos must be a PNG, JPEG or WebP image.',
  ).optional(),
  socialLink: z.string().trim().max(300).refine((v) => v === '' || /^https:\/\//i.test(v), 'Links must start with https://').optional(),
}).strict();

export async function updateMyNominee(db: AppDatabase, auth: SessionInfo | undefined, nomineeId: string, input: z.infer<typeof nomineeProfileInput>) {
  const me = requireUser(auth);
  if (!UUID.test(nomineeId)) throw notFound('Nominee profile');
  try {
    return await asUser(db, me, async (tx) => {
      const [row] = await tx.update(s.nominees).set({
        ...(input.description !== undefined ? { description: input.description || null } : {}),
        ...(input.imageUrl !== undefined ? { photoUrl: input.imageUrl || null } : {}),
        ...(input.socialLink !== undefined ? { socialLink: input.socialLink || null } : {}),
      }).where(and(eq(s.nominees.id, nomineeId), eq(s.nominees.userId, me.user.id))).returning({ id: s.nominees.id });
      if (!row) throw notFound('Nominee profile');
      return { id: row.id };
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    return friendlyDbError(err);
  }
}

// ---------------------------------------------------------------------------
// A voter's own history
// ---------------------------------------------------------------------------
export interface MyVote {
  reference: string;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  categoryId: string;
  category: string;
  nomineeId: string;
  nominee: string;
  votes: number;
  total: number;
  paidAt: number;
}

/** Paid vote orders made while signed in (guest and USSD votes have no account to show them on). */
export async function myVotes(db: AppDatabase, auth: SessionInfo | undefined): Promise<MyVote[]> {
  const me = requireUser(auth);
  return asUser(db, me, async (tx) => {
    const rows = await tx.select({
      reference: s.orders.reference, items: s.orders.items, total: s.orders.totalPesewas, paidAt: s.orders.paidAt, createdAt: s.orders.createdAt,
      eventId: s.events.id, eventSlug: s.events.slug, eventTitle: s.events.title,
    }).from(s.orders).innerJoin(s.events, eq(s.events.id, s.orders.eventId))
      .where(and(eq(s.orders.userId, me.user.id), eq(s.orders.kind, 'vote'), eq(s.orders.status, 'paid')))
      .orderBy(desc(s.orders.createdAt)).limit(200);
    const items = rows.map((r) => r.items as { categoryId: string; nomineeId: string; qty: number });
    const ids = [...new Set(items.map((i) => i.nomineeId))];
    const names = ids.length
      ? await tx.select({ id: s.nominees.id, name: s.nominees.name, category: s.votingCategories.name }).from(s.nominees)
        .innerJoin(s.votingCategories, eq(s.votingCategories.id, s.nominees.categoryId)).where(inArray(s.nominees.id, ids))
      : [];
    const byId = new Map(names.map((n) => [n.id, n]));
    return rows.map((r, i) => ({
      reference: r.reference, eventId: r.eventId, eventSlug: r.eventSlug, eventTitle: r.eventTitle,
      categoryId: items[i].categoryId, category: byId.get(items[i].nomineeId)?.category ?? '',
      nomineeId: items[i].nomineeId, nominee: byId.get(items[i].nomineeId)?.name ?? 'Removed nominee',
      votes: items[i].qty, total: toCedis(r.total), paidAt: (r.paidAt ?? r.createdAt).getTime(),
    }));
  });
}

// ---------------------------------------------------------------------------
// USSD (Africa's Talking format: sessionId, phoneNumber, text = inputs joined by '*')
// ---------------------------------------------------------------------------
export interface UssdDeps extends OrderDeps {
  /** Shared secret the gateway sends as ?key=…; required when set. */
  secret: string | null;
  siteHost: string;
}

export const checkUssdKey = (secret: string | null, given: unknown) => {
  if (!secret) return true;
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

const ussdLocal = (phone: string): { local: string; provider: 'mtn' | 'vod' | 'atl' } | null => {
  const e164 = normalizePhone(phone);
  if (!e164?.startsWith('+233')) return null;
  const local = `0${e164.slice(4)}`;
  const prefix = local.slice(0, 3);
  if (['024', '025', '053', '054', '055', '059'].includes(prefix)) return { local, provider: 'mtn' };
  if (['020', '050'].includes(prefix)) return { local, provider: 'vod' };
  if (['026', '027', '056', '057'].includes(prefix)) return { local, provider: 'atl' };
  return null;
};

const money = (pesewas: number) => `GHS ${(pesewas / 100).toFixed(2)}`;
const short = (t: string, n = 22) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Returns the full USSD reply: "CON …" keeps the session open, "END …" closes it. */
export async function handleUssd(deps: UssdDeps, body: { sessionId?: unknown; phoneNumber?: unknown; text?: unknown }): Promise<string> {
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 100) : '';
  const phone = typeof body.phoneNumber === 'string' ? body.phoneNumber : '';
  const text = typeof body.text === 'string' ? body.text.slice(0, 200) : '';
  if (!sessionId || !phone) return 'END Something went wrong. Please try again.';
  const inputs = text === '' ? [] : text.split('*').map((x) => x.trim());

  if (inputs.length === 0) return 'CON Welcome to Eventnic voting.\nEnter the event code:';

  const code = inputs[0].toUpperCase();
  if (!/^[A-Z0-9]{3,8}$/.test(code)) return 'END That event code is not valid.';
  const event = await asSystem(deps.db, async (tx) => {
    const [e] = await tx.select().from(s.events).where(eq(s.events.ussdCode, code)).limit(1);
    return e ?? null;
  });
  if (!event || event.status !== 'published' || !event.votingEnabled) return 'END No event is voting with that code. Check the code and try again.';
  const end = event.votingEndsAt ?? endOfDay(isoDate(event.startsAt));
  if (end && new Date() > end) return 'END Voting for this event has ended.';
  if (event.votePricePesewas <= 0) return `END Voting for this event isn't open yet. Visit ${deps.siteHost}`;

  if (inputs.length === 1) return `CON ${short(event.title)}\nEnter the nominee code:`;

  const nomineeCode = inputs[1].replace(/\D/g, '');
  const nominee = nomineeCode ? await asSystem(deps.db, async (tx) => {
    const [n] = await tx.select({ id: s.nominees.id, name: s.nominees.name, category: s.votingCategories.name }).from(s.nominees)
      .innerJoin(s.votingCategories, eq(s.votingCategories.id, s.nominees.categoryId))
      .where(and(eq(s.nominees.eventId, event.id), sql`ltrim(${s.nominees.code}, '0') = ltrim(${nomineeCode}, '0')`)).limit(1);
    return n ?? null;
  }) : null;
  if (!nominee) return 'END No nominee has that code for this event.';

  if (inputs.length === 2) {
    return `CON ${short(nominee.name)} (${short(nominee.category, 18)})\n${money(event.votePricePesewas)} per vote.\nHow many votes?`;
  }

  const qty = /^\d{1,5}$/.test(inputs[2]) ? Number(inputs[2]) : 0;
  if (qty < 1 || qty > 10_000) return 'END Enter a number of votes between 1 and 10000.';
  const fees = await asSystem(deps.db, (tx) => loadFees(tx));
  const price = priceOrder(event.votePricePesewas, qty, fees.voteFeePercent, event.feeMode === 'organizer');

  if (inputs.length === 3) {
    return `CON ${qty} vote${qty === 1 ? '' : 's'} for ${short(nominee.name)}\nTotal: ${money(price.total)}\n1. Pay with MoMo\n2. Cancel`;
  }
  if (inputs.length > 4) return 'END Invalid input.';
  if (inputs[3] !== '1') return 'END Cancelled. No money was taken.';

  const momo = ussdLocal(phone);
  if (!momo) return `END Your network isn't supported for MoMo here. Vote at ${deps.siteHost}`;
  if (!deps.payments.chargeMomo) return `END Payments are unavailable. Vote at ${deps.siteHost}`;

  const { order, created } = await createUssdVoteOrder(deps, { eventId: event.id, nomineeId: nominee.id, qty, phone: `+233${momo.local.slice(1)}`, sessionId });
  if (!created) {
    return order.status === 'paid' ? 'END Your votes were already counted. Thank you!' : 'END Your payment is in progress. Approve the MoMo prompt on your phone.';
  }
  try {
    const status = await deps.payments.chargeMomo({
      phone: momo.local,
      provider: momo.provider,
      amount: Math.round(order.total * 100),
      reference: order.reference,
      email: `${momo.local}@ussd.eventnic.app`,
      metadata: { type: 'ussd_vote', event_id: event.id, nominee_id: nominee.id },
    });
    if (status === 'send_otp') {
      await failPendingOrder(deps, order.reference, 'network needs OTP');
      return `END Your network needs an extra step. Please vote at ${deps.siteHost}`;
    }
    return `END Approve the ${money(price.total)} MoMo prompt on your phone to cast ${qty} vote${qty === 1 ? '' : 's'} for ${short(nominee.name)}.`;
  } catch (err) {
    logger.error('USSD MoMo charge failed', { reference: order.reference, error: (err as Error).message });
    await failPendingOrder(deps, order.reference, (err as Error).message);
    return `END We couldn't start the payment. Please try again or vote at ${deps.siteHost}`;
  }
}
