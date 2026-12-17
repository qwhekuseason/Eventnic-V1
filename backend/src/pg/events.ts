/**
 * Events on Postgres: public listing and pages, organizer create/edit, ticket types, voting
 * categories and nominees, co-organizers, and admin moderation.
 *
 * Reads and writes run as the signed-in user, so row-level security decides what each person
 * can see and change; this module adds the business rules on top (can't drop a ticket type
 * that has sales, can't publish your own event, …).
 */
import { and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import * as s from '../db/schema';
import type { AppDatabase, Tx } from '../db/client';
import type { SessionInfo } from '../auth/service';
import { normalizePhone } from '../auth/service';
import {
  ApiError, UUID, asUser, decodeCursor, encodeCursor, endOfDay, friendlyDbError, isAdmin, isoDate, isoTime, notFound,
  requireUser, startsAt, toCedis, toPesewas,
} from './common';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const MAX_IMAGE_CHARS = 1_400_000; // ~1 MB image as a data URL, until Cloudinary is set up
const image = z.string().max(MAX_IMAGE_CHARS).refine(
  (v) => v === '' || /^https:\/\//.test(v) || /^data:image\/(png|jpe?g|webp|gif);base64,/.test(v),
  'Images must be an https link or an uploaded PNG, JPEG, WebP or GIF.',
);
const money = z.number().min(0).max(1_000_000).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most 2 decimal places.');
const text = (max: number) => z.string().trim().max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-30.').or(z.literal(''));
const time = z.string().regex(/^\d{2}:\d{2}$/, 'Use a time like 18:00.').or(z.literal(''));
const clientId = z.string().max(64).optional();

export const tierInput = z.object({
  id: clientId,
  name: text(80).min(1, 'Give each ticket type a name.'),
  price: money,
  quantity: z.number().int().min(0).max(1_000_000),
  admitsCount: z.number().int().min(1).max(100).optional(),
});

const phone = z.string().trim().max(20).or(z.literal('')).optional()
  .refine((v) => !v || normalizePhone(v) !== null, 'Enter a valid phone number, like 024 123 4567.');
const link = z.string().trim().max(300).or(z.literal('')).optional()
  .refine((v) => !v || /^https:\/\//i.test(v), 'Links must start with https://');

export const nomineeInput = z.object({
  id: clientId,
  name: text(120).min(1, 'Give each nominee a name.'),
  description: text(1000).optional(),
  email: z.string().trim().toLowerCase().email().max(254).or(z.literal('')).optional(),
  /** With email, how the nominee claims their profile by signing in. */
  phone,
  imageUrl: image.optional(),
  socialLink: link,
});

export const categoryInput = z.object({
  id: clientId,
  name: text(120).min(1, 'Give each category a name.'),
  nominees: z.array(nomineeInput).max(200).default([]),
});

const speaker = z.object({ id: clientId, name: text(120), title: text(120).optional(), imageUrl: image.optional() });
const agendaItem = z.object({ id: clientId, title: text(200), start: text(20).optional(), end: text(20).optional(), description: text(1000).optional() });

export const eventFields = z.object({
  title: text(160).min(3, 'Give your event a title.'),
  category: text(60).optional(),
  locationType: z.enum(['physical', 'online', 'hybrid']).default('physical'),
  location: text(300).optional(),
  locationCoordinates: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullable().optional(),
  description: text(10_000).optional(),
  coverImage: image.optional(),
  date: date.optional(),
  time: time.optional(),
  speakers: z.array(speaker).max(50).optional(),
  agenda: z.array(agendaItem).max(100).optional(),
  rsvpEnabled: z.boolean().optional(),
  votingEnabled: z.boolean().optional(),
  votingEndDate: date.optional(),
  votePrice: money.optional(),
  nominationsOpen: z.boolean().optional(),
  feeBearer: z.enum(['customer', 'organizer']).optional(),
  /** Code USSD voters dial for this event, chosen by the organizer. */
  ussdCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,8}$/, 'Use 3 to 8 letters or digits for the USSD code.').or(z.literal('')).optional(),
});

export const createEventInput = eventFields.extend({
  status: z.enum(['draft', 'pending']).default('pending'),
  ticketTiers: z.array(tierInput).max(20).default([]),
  votingCategories: z.array(categoryInput).max(50).default([]),
}).strict();

export const updateEventInput = eventFields.partial().strict();

export const structureInput = z.object({
  ticketTiers: z.array(tierInput).max(20).optional(),
  votingCategories: z.array(categoryInput).max(50).optional(),
}).strict();

export type CreateEventInput = z.infer<typeof createEventInput>;
export type UpdateEventInput = z.infer<typeof updateEventInput>;
export type StructureInput = z.infer<typeof structureInput>;

// ---------------------------------------------------------------------------
// Output (mirrors the frontend's EventRecord so pages need few changes)
// ---------------------------------------------------------------------------
interface Details {
  speakers?: unknown[];
  agenda?: unknown[];
  rsvpEnabled?: boolean;
  locationCoordinates?: { lat: number; lng: number } | null;
}

export interface EventDto {
  id: string;
  slug: string;
  title: string;
  category: string;
  locationType: string;
  location: string;
  locationCoordinates: { lat: number; lng: number } | null;
  description: string;
  coverImage: string;
  date: string;
  time: string;
  organizerId: string;
  organizerName: string;
  votePrice: number;
  speakers: unknown[];
  agenda: unknown[];
  rsvpEnabled: boolean;
  votingEnabled: boolean;
  votingEndDate: string;
  nominationsOpen: boolean;
  ussdCode: string;
  status: s.EventRow['status'];
  createdAt: number;
  feeBearer: 'customer' | 'organizer';
  ticketTiers: Array<{ id: string; name: string; price: number; quantity: number; sold: number; admitsCount: number }>;
  votingCategories: Array<{
    id: string;
    name: string;
    nominees: Array<{ id: string; name: string; description: string; votes: number; imageUrl: string; code: string; socialLink: string; email?: string; phone?: string; claimed?: boolean }>;
  }>;
  /** Only for the event's managers and admins. */
  manage?: {
    organizerEmail: string | null;
    rejectionReason: string | null;
    coAdmins: Array<{ id: string; email: string; name: string | null; role: string; addedAt: number }>;
  };
}

interface Bundle {
  tiers: Map<string, s.TicketTierRow[]>;
  categories: Map<string, Array<typeof s.votingCategories.$inferSelect>>;
  nominees: Map<string, Array<typeof s.nominees.$inferSelect>>;
}

const group = <T, K>(rows: T[], key: (r: T) => K) => {
  const m = new Map<K, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
};

/** Loads tiers, categories and nominees for many events in three queries (no N+1). */
async function loadBundle(tx: Tx, eventIds: string[]): Promise<Bundle> {
  if (!eventIds.length) return { tiers: new Map(), categories: new Map(), nominees: new Map() };
  const [tiers, categories, nominees] = await Promise.all([
    tx.select().from(s.ticketTiers).where(inArray(s.ticketTiers.eventId, eventIds)).orderBy(asc(s.ticketTiers.sortOrder), asc(s.ticketTiers.createdAt)),
    tx.select().from(s.votingCategories).where(inArray(s.votingCategories.eventId, eventIds)).orderBy(asc(s.votingCategories.sortOrder), asc(s.votingCategories.createdAt)),
    tx.select().from(s.nominees).where(inArray(s.nominees.eventId, eventIds)).orderBy(asc(s.nominees.createdAt)),
  ]);
  return { tiers: group(tiers, (t) => t.eventId), categories: group(categories, (c) => c.eventId), nominees: group(nominees, (n) => n.categoryId) };
}

function toDto(e: s.EventRow, b: Bundle, manage?: EventDto['manage']): EventDto {
  const d = (e.details ?? {}) as Details;
  const priv = Boolean(manage);
  return {
    id: e.id,
    slug: e.slug,
    title: e.title,
    category: e.category ?? '',
    locationType: e.locationType,
    location: e.venue ?? '',
    locationCoordinates: d.locationCoordinates ?? null,
    description: e.description ?? '',
    coverImage: e.coverUrl ?? '',
    date: isoDate(e.startsAt),
    time: isoTime(e.startsAt),
    organizerId: e.organizerId,
    organizerName: e.organizerName,
    votePrice: toCedis(e.votePricePesewas),
    speakers: d.speakers ?? [],
    agenda: d.agenda ?? [],
    rsvpEnabled: Boolean(d.rsvpEnabled),
    votingEnabled: e.votingEnabled,
    votingEndDate: isoDate(e.votingEndsAt),
    nominationsOpen: e.nominationsOpen,
    ussdCode: e.ussdCode ?? '',
    status: e.status,
    createdAt: e.createdAt.getTime(),
    feeBearer: e.feeMode,
    ticketTiers: (b.tiers.get(e.id) ?? []).map((t) => ({
      id: t.id, name: t.name, price: toCedis(t.pricePesewas), quantity: t.quantity, sold: t.sold, admitsCount: t.admits,
    })),
    votingCategories: (b.categories.get(e.id) ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      nominees: (b.nominees.get(c.id) ?? []).map((n) => ({
        id: n.id, name: n.name, description: n.description ?? '', votes: n.voteCount, imageUrl: n.photoUrl ?? '', code: n.code,
        socialLink: n.socialLink ?? '',
        ...(priv ? { email: n.email ?? '', phone: n.phone ?? '', claimed: Boolean(n.userId) } : {}),
      })),
    })),
    ...(manage ? { manage } : {}),
  };
}

/** True when the caller may see private fields: admin, owner or co-organizer. */
async function managesEvent(tx: Tx, auth: SessionInfo | undefined, e: s.EventRow) {
  if (!auth || auth.mfaRequired) return false;
  if (isAdmin(auth) || e.organizerId === auth.user.id) return true;
  if (!auth.user.email) return false;
  const [m] = await tx.select({ id: s.eventManagers.id }).from(s.eventManagers)
    .where(and(eq(s.eventManagers.eventId, e.id), eq(s.eventManagers.email, auth.user.email))).limit(1);
  return Boolean(m);
}

async function manageBlock(tx: Tx, e: s.EventRow): Promise<NonNullable<EventDto['manage']>> {
  const [owner] = await tx.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, e.organizerId)).limit(1);
  const managers = await tx.select().from(s.eventManagers).where(eq(s.eventManagers.eventId, e.id)).orderBy(asc(s.eventManagers.createdAt));
  return {
    // RLS hides other users' rows, so a co-organizer may not see the owner's email; that's fine.
    organizerEmail: owner?.email ?? null,
    rejectionReason: e.rejectionReason,
    coAdmins: managers.map((m) => ({ id: m.id, email: m.email, name: m.name, role: m.role, addedAt: m.createdAt.getTime() })),
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------
export interface ListOptions {
  q?: string;
  category?: string;
  upcoming?: boolean;
  cursor?: string;
  limit?: number;
}

const FAR_FUTURE = new Date('9999-12-31T00:00:00Z');

/** Published events, soonest first, with keyset pagination. */
export async function listPublicEvents(db: AppDatabase, auth: SessionInfo | undefined, opts: ListOptions) {
  const limit = Math.min(Math.max(opts.limit ?? 24, 1), 100);
  return asUser(db, auth, async (tx) => {
    const sortKey = sql<Date>`coalesce(${s.events.startsAt}, ${FAR_FUTURE.toISOString()}::timestamptz)`;
    const where: SQL[] = [eq(s.events.status, 'published')];
    if (opts.q) {
      const term = `%${opts.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      where.push(or(ilike(s.events.title, term), ilike(s.events.venue, term), ilike(s.events.organizerName, term))!);
    }
    if (opts.category) where.push(eq(s.events.category, opts.category));
    if (opts.upcoming) where.push(or(isNull(s.events.startsAt), gt(s.events.startsAt, new Date(Date.now() - 24 * 3600_000)))!);
    const cursor = decodeCursor(opts.cursor);
    if (cursor) where.push(sql`(${sortKey}, ${s.events.id}) > (${cursor.at.toISOString()}::timestamptz, ${cursor.id}::uuid)`);

    const rows = await tx.select().from(s.events).where(and(...where)).orderBy(asc(sortKey), asc(s.events.id)).limit(limit + 1);
    const page = rows.slice(0, limit);
    const bundle = await loadBundle(tx, page.map((e) => e.id));
    const last = page[page.length - 1];
    return {
      events: page.map((e) => toDto(e, bundle)),
      nextCursor: rows.length > limit && last ? encodeCursor(last.startsAt ?? FAR_FUTURE, last.id) : null,
    };
  });
}

/** Events the caller owns or co-organizes, newest first. */
export async function listMyEvents(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireUser(auth);
  return asUser(db, me, async (tx) => {
    const mine = or(
      eq(s.events.organizerId, me.user.id),
      me.user.email
        ? sql`exists (select 1 from ${s.eventManagers} m where m.event_id = ${s.events.id} and m.email = ${me.user.email})`
        : sql`false`,
    );
    const rows = await tx.select().from(s.events).where(mine).orderBy(desc(s.events.createdAt)).limit(200);
    const bundle = await loadBundle(tx, rows.map((e) => e.id));
    return Promise.all(rows.map(async (e) => toDto(e, bundle, await manageBlock(tx, e))));
  });
}

/** Admin moderation queue (or any status), newest first. */
export async function listEventsForAdmin(db: AppDatabase, auth: SessionInfo | undefined, status?: s.EventRow['status']) {
  if (!isAdmin(auth)) throw new ApiError(403, 'forbidden', 'Only admins can see this.');
  return asUser(db, auth, async (tx) => {
    const rows = await tx.select().from(s.events).where(status ? eq(s.events.status, status) : undefined).orderBy(desc(s.events.createdAt)).limit(500);
    const bundle = await loadBundle(tx, rows.map((e) => e.id));
    return Promise.all(rows.map(async (e) => toDto(e, bundle, await manageBlock(tx, e))));
  });
}

async function findVisible(tx: Tx, idOrSlug: string) {
  const [e] = await tx.select().from(s.events)
    .where(UUID.test(idOrSlug) ? or(eq(s.events.id, idOrSlug), eq(s.events.slug, idOrSlug)) : eq(s.events.slug, idOrSlug))
    .limit(1);
  return e ?? null;
}

/** One event by id or slug, if the caller may see it. Managers get private fields too. */
export async function getEvent(db: AppDatabase, auth: SessionInfo | undefined, idOrSlug: string): Promise<EventDto> {
  return asUser(db, auth, async (tx) => {
    const e = await findVisible(tx, idOrSlug);
    if (!e) throw notFound('Event');
    const bundle = await loadBundle(tx, [e.id]);
    return toDto(e, bundle, (await managesEvent(tx, auth, e)) ? await manageBlock(tx, e) : undefined);
  });
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------
const slugify = (t: string) => t.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'event';
const randomSuffix = () => Math.random().toString(36).slice(2, 6);

function eventColumns(input: UpdateEventInput, current?: s.EventRow) {
  const details = { ...((current?.details ?? {}) as Details) };
  if (input.speakers !== undefined) details.speakers = input.speakers;
  if (input.agenda !== undefined) details.agenda = input.agenda;
  if (input.rsvpEnabled !== undefined) details.rsvpEnabled = input.rsvpEnabled;
  if (input.locationCoordinates !== undefined) details.locationCoordinates = input.locationCoordinates;

  const cols: Partial<typeof s.events.$inferInsert> = { details };
  if (input.title !== undefined) cols.title = input.title;
  if (input.category !== undefined) cols.category = input.category || null;
  if (input.locationType !== undefined) cols.locationType = input.locationType;
  if (input.location !== undefined) cols.venue = input.location || null;
  if (input.description !== undefined) cols.description = input.description || null;
  if (input.coverImage !== undefined) cols.coverUrl = input.coverImage || null;
  if (input.date !== undefined || input.time !== undefined) {
    cols.startsAt = startsAt(input.date ?? isoDate(current?.startsAt ?? null), input.time ?? isoTime(current?.startsAt ?? null));
  }
  if (input.votingEnabled !== undefined) cols.votingEnabled = input.votingEnabled;
  if (input.votingEndDate !== undefined) cols.votingEndsAt = endOfDay(input.votingEndDate);
  if (input.votePrice !== undefined) cols.votePricePesewas = toPesewas(input.votePrice);
  if (input.nominationsOpen !== undefined) cols.nominationsOpen = input.nominationsOpen;
  if (input.feeBearer !== undefined) cols.feeMode = input.feeBearer;
  if (input.ussdCode !== undefined) cols.ussdCode = input.ussdCode || null;
  return cols;
}

const USSD_TAKEN = 'That USSD code is already used by another event. Pick a different one.';
const PRICE_NEEDED = 'Set a price per vote before sending this event for review. Votes are always paid.';

/** Votes are always paid, so voting can't be on with no price once the event leaves draft. */
function assertVotingPriced(status: s.EventRow['status'], votingEnabled: boolean, pricePesewas: number) {
  if (status !== 'draft' && votingEnabled && pricePesewas <= 0) throw new ApiError(422, 'vote_price_required', PRICE_NEEDED);
}

export async function createEvent(db: AppDatabase, auth: SessionInfo | undefined, input: CreateEventInput): Promise<EventDto> {
  const me = requireUser(auth);
  if (me.user.role !== 'ORGANIZER' && me.user.role !== 'ADMIN') {
    throw new ApiError(403, 'forbidden', 'Only organizer accounts can create events.');
  }
  assertVotingPriced(input.status, input.votingEnabled ?? false, toPesewas(input.votePrice ?? 0));
  try {
    return await asUser(db, me, async (tx) => {
      const [e] = await tx.insert(s.events).values({
        ...eventColumns(input),
        title: input.title,
        organizerId: me.user.id,
        organizerName: me.user.name,
        slug: `${slugify(input.title)}-${randomSuffix()}`,
        status: input.status,
      }).returning();
      await writeStructure(tx, e.id, { ticketTiers: input.ticketTiers, votingCategories: input.votingCategories });
      const bundle = await loadBundle(tx, [e.id]);
      return toDto(e, bundle, await manageBlock(tx, e));
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    return friendlyDbError(err, { '23505': USSD_TAKEN, '23514': PRICE_NEEDED });
  }
}

async function loadManageable(tx: Tx, auth: SessionInfo, id: string) {
  if (!UUID.test(id)) throw notFound('Event');
  // Plain read first: a published event someone else runs is visible but not theirs (403);
  // one they can't see at all stays a 404 so its existence isn't revealed.
  const [visible] = await tx.select().from(s.events).where(eq(s.events.id, id)).limit(1);
  if (!visible) throw notFound('Event');
  if (!(await managesEvent(tx, auth, visible))) throw new ApiError(403, 'forbidden', 'You do not manage this event.');
  const [e] = await tx.select().from(s.events).where(eq(s.events.id, id)).for('update').limit(1);
  if (!e) throw new ApiError(403, 'forbidden', 'You do not manage this event.');
  return e;
}

export async function updateEvent(db: AppDatabase, auth: SessionInfo | undefined, id: string, input: UpdateEventInput): Promise<EventDto> {
  const me = requireUser(auth);
  try {
    return await asUser(db, me, async (tx) => {
      const current = await loadManageable(tx, me, id);
      assertVotingPriced(current.status, input.votingEnabled ?? current.votingEnabled,
        input.votePrice !== undefined ? toPesewas(input.votePrice) : current.votePricePesewas);
      const [e] = await tx.update(s.events).set(eventColumns(input, current)).where(eq(s.events.id, id)).returning();
      const bundle = await loadBundle(tx, [id]);
      return toDto(e, bundle, await manageBlock(tx, e));
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    return friendlyDbError(err, { '23505': USSD_TAKEN, '23514': PRICE_NEEDED });
  }
}

/**
 * Replaces ticket types and/or voting categories. Counters (`sold`, `votes`) always come from
 * the database. Things that already have sales or votes can be renamed but not removed.
 */
async function writeStructure(tx: Tx, eventId: string, input: StructureInput) {
  if (input.ticketTiers) {
    const existing = await tx.select().from(s.ticketTiers).where(eq(s.ticketTiers.eventId, eventId));
    const byId = new Map(existing.map((t) => [t.id, t]));
    const kept = new Set<string>();
    for (const [i, t] of input.ticketTiers.entries()) {
      const current = t.id ? byId.get(t.id) : undefined;
      const values = { name: t.name, pricePesewas: toPesewas(t.price), quantity: t.quantity, admits: t.admitsCount ?? 1, sortOrder: i };
      if (current) {
        if (t.quantity < current.sold) {
          throw new ApiError(422, 'below_sold', `"${t.name}" can't have fewer tickets than the ${current.sold} already sold.`);
        }
        if (current.sold > 0 && values.pricePesewas !== current.pricePesewas) {
          throw new ApiError(422, 'price_locked', `"${current.name}" has sales, so its price can't change. Add a new ticket type instead.`);
        }
        await tx.update(s.ticketTiers).set(values).where(eq(s.ticketTiers.id, current.id));
        kept.add(current.id);
      } else {
        await tx.insert(s.ticketTiers).values({ ...values, eventId });
      }
    }
    for (const t of existing) {
      if (kept.has(t.id)) continue;
      if (t.sold > 0) throw new ApiError(409, 'has_sales', `"${t.name}" has sales and can't be removed. Set its quantity to the number sold to stop sales.`);
      await tx.delete(s.ticketTiers).where(eq(s.ticketTiers.id, t.id));
    }
  }

  if (input.votingCategories) {
    const cats = await tx.select().from(s.votingCategories).where(eq(s.votingCategories.eventId, eventId));
    const noms = await tx.select().from(s.nominees).where(eq(s.nominees.eventId, eventId));
    const catById = new Map(cats.map((c) => [c.id, c]));
    const nomById = new Map(noms.map((n) => [n.id, n]));
    const keptCats = new Set<string>();
    const keptNoms = new Set<string>();
    let nextCode = noms.reduce((max, n) => Math.max(max, Number.parseInt(n.code, 10) || 0), 0) + 1;

    for (const [ci, c] of input.votingCategories.entries()) {
      let catId: string;
      const existingCat = c.id ? catById.get(c.id) : undefined;
      if (existingCat) {
        await tx.update(s.votingCategories).set({ name: c.name, sortOrder: ci }).where(eq(s.votingCategories.id, existingCat.id));
        catId = existingCat.id;
      } else {
        const [row] = await tx.insert(s.votingCategories).values({ eventId, name: c.name, sortOrder: ci }).returning({ id: s.votingCategories.id });
        catId = row.id;
      }
      keptCats.add(catId);

      for (const n of c.nominees) {
        const values = {
          name: n.name, description: n.description || null, email: n.email || null, phone: n.phone ? normalizePhone(n.phone) : null,
          photoUrl: n.imageUrl || null, socialLink: n.socialLink || null, categoryId: catId,
        };
        const existingNom = n.id ? nomById.get(n.id) : undefined;
        if (existingNom) {
          // New contact details mean a different person: whoever claimed the old ones loses it.
          const contactChanged = values.email !== existingNom.email || values.phone !== existingNom.phone;
          await tx.update(s.nominees).set({ ...values, ...(contactChanged ? { userId: null } : {}) }).where(eq(s.nominees.id, existingNom.id));
          keptNoms.add(existingNom.id);
        } else {
          await tx.insert(s.nominees).values({ ...values, eventId, code: String(nextCode++).padStart(2, '0') });
        }
      }
    }
    for (const n of noms) {
      if (keptNoms.has(n.id)) continue;
      if (n.voteCount > 0) throw new ApiError(409, 'has_votes', `${n.name} already has votes and can't be removed.`);
      await tx.delete(s.nominees).where(eq(s.nominees.id, n.id));
    }
    for (const c of cats) {
      if (keptCats.has(c.id)) continue;
      const [{ votes }] = await tx.select({ votes: sql<number>`coalesce(sum(${s.nominees.voteCount}), 0)::int` }).from(s.nominees).where(eq(s.nominees.categoryId, c.id));
      if (votes > 0) throw new ApiError(409, 'has_votes', `The "${c.name}" category has votes and can't be removed.`);
      await tx.delete(s.votingCategories).where(eq(s.votingCategories.id, c.id));
    }
  }
}

export async function saveStructure(db: AppDatabase, auth: SessionInfo | undefined, id: string, input: StructureInput): Promise<EventDto> {
  const me = requireUser(auth);
  try {
    return await asUser(db, me, async (tx) => {
      const e = await loadManageable(tx, me, id);
      await writeStructure(tx, id, input);
      const bundle = await loadBundle(tx, [id]);
      return toDto(e, bundle, await manageBlock(tx, e));
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    return friendlyDbError(err, { '23503': 'That item already has tickets or votes, so it cannot be removed.' });
  }
}

/** Organizer sends a draft (or a rejected event, after fixing it) for review. */
export async function submitEvent(db: AppDatabase, auth: SessionInfo | undefined, id: string): Promise<EventDto> {
  const me = requireUser(auth);
  return asUser(db, me, async (tx) => {
    const e = await loadManageable(tx, me, id);
    if (e.status !== 'draft' && e.status !== 'rejected') throw new ApiError(409, 'invalid_state', 'Only drafts and rejected events can be sent for review.');
    assertVotingPriced('pending', e.votingEnabled, e.votePricePesewas);
    const [updated] = await tx.update(s.events).set({ status: 'pending' }).where(eq(s.events.id, id)).returning();
    const bundle = await loadBundle(tx, [id]);
    return toDto(updated, bundle, await manageBlock(tx, updated));
  });
}

export async function moderateEvent(db: AppDatabase, auth: SessionInfo | undefined, id: string, decision: 'approve' | 'reject', reason?: string): Promise<EventDto> {
  if (!isAdmin(auth)) throw new ApiError(403, 'forbidden', 'Only admins can approve or reject events.');
  return asUser(db, auth, async (tx) => {
    if (!UUID.test(id)) throw notFound('Event');
    const [e] = await tx.select().from(s.events).where(eq(s.events.id, id)).for('update').limit(1);
    if (!e) throw notFound('Event');
    if (decision === 'reject' && !reason?.trim()) throw new ApiError(422, 'reason_required', 'Tell the organizer why the event was rejected.');
    const [updated] = await tx.update(s.events)
      .set(decision === 'approve' ? { status: 'published', rejectionReason: null } : { status: 'rejected', rejectionReason: reason!.trim().slice(0, 1000) })
      .where(eq(s.events.id, id)).returning();
    const bundle = await loadBundle(tx, [id]);
    return toDto(updated, bundle, await manageBlock(tx, updated));
  });
}

/** Only drafts, pending or rejected events with no orders can be deleted. */
export async function deleteEvent(db: AppDatabase, auth: SessionInfo | undefined, id: string): Promise<void> {
  const me = requireUser(auth);
  try {
    await asUser(db, me, async (tx) => {
      const e = await loadManageable(tx, me, id);
      const [order] = await tx.select({ id: s.orders.id }).from(s.orders).where(eq(s.orders.eventId, id)).limit(1);
      if (order) throw new ApiError(409, 'has_orders', 'This event has orders, so it can’t be deleted. Contact support to cancel it.');
      const deleted = await tx.delete(s.events).where(eq(s.events.id, e.id)).returning({ id: s.events.id });
      if (!deleted.length) throw new ApiError(403, 'forbidden', 'Only the organizer can delete a draft, pending or rejected event.');
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    friendlyDbError(err, { '23503': 'This event has tickets or votes, so it can’t be deleted.' });
  }
}

// ---------------------------------------------------------------------------
// Co-organizers
// ---------------------------------------------------------------------------
export const managerInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: text(120).optional(),
  role: z.enum(['co-admin', 'check-in']).default('co-admin'),
}).strict();

export async function addManager(db: AppDatabase, auth: SessionInfo | undefined, eventId: string, input: z.infer<typeof managerInput>) {
  const me = requireUser(auth);
  if (input.email === me.user.email) throw new ApiError(422, 'self', 'You already manage this event.');
  try {
    return await asUser(db, me, async (tx) => {
      const [row] = await tx.insert(s.eventManagers).values({ eventId, email: input.email, name: input.name || null, role: input.role, addedBy: me.user.id }).returning();
      return { id: row.id, email: row.email, name: row.name, role: row.role, addedAt: row.createdAt.getTime() };
    });
  } catch (err) {
    return friendlyDbError(err, { '42501': 'Only the event’s organizer can add co-organizers.', '23505': 'That person is already a co-organizer.' });
  }
}

export async function removeManager(db: AppDatabase, auth: SessionInfo | undefined, eventId: string, managerId: string) {
  const me = requireUser(auth);
  if (!UUID.test(managerId)) throw notFound('Co-organizer');
  const removed = await asUser(db, me, (tx) =>
    tx.delete(s.eventManagers).where(and(eq(s.eventManagers.id, managerId), eq(s.eventManagers.eventId, eventId))).returning({ id: s.eventManagers.id }));
  if (!removed.length) throw notFound('Co-organizer');
}
