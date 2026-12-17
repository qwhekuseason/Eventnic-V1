/**
 * Tickets on Postgres: the holder's view, lookup and resend by email, door check-in,
 * attendee lists, per-event analytics and the public homepage numbers.
 */
import { and, asc, desc, eq, ilike, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import * as s from '../db/schema';
import type { AppDatabase } from '../db/client';
import type { SessionInfo } from '../auth/service';
import type { Mailer } from '../auth/delivery';
import { normalizePhone } from '../auth/service';
import { ApiError, UUID, asSystem, asUser, decodeCursor, encodeCursor, isoDate, isoTime, notFound, requireUser, toCedis } from './common';

interface TicketDeps {
  db: AppDatabase;
  mailer: Mailer;
  appUrl: string;
}

export interface PublicTicket {
  code: string;
  tierName: string;
  admits: number;
  attendeeName: string;
  checkedIn: boolean;
  checkedInAt: number | null;
  event: { id: string; slug: string; title: string; date: string; time: string; location: string; coverImage: string };
}

const CODE = /^EVN-[A-Z0-9]{5}-[A-Z0-9]{5}$/;
export const normalizeTicketCode = (raw: string) => raw.trim().toUpperCase().replace(/\s+/g, '');

const ticketSelect = {
  code: s.tickets.code,
  holderName: s.tickets.holderName,
  checkedInAt: s.tickets.checkedInAt,
  tierName: s.ticketTiers.name,
  admits: s.ticketTiers.admits,
  eventId: s.events.id,
  slug: s.events.slug,
  title: s.events.title,
  startsAt: s.events.startsAt,
  venue: s.events.venue,
  cover: s.events.coverUrl,
};
type TicketRow = { code: string; holderName: string; checkedInAt: Date | null; tierName: string; admits: number; eventId: string; slug: string; title: string; startsAt: Date | null; venue: string | null; cover: string | null };

const toPublic = (r: TicketRow): PublicTicket => ({
  code: r.code,
  tierName: r.tierName,
  admits: r.admits,
  attendeeName: r.holderName,
  checkedIn: Boolean(r.checkedInAt),
  checkedInAt: r.checkedInAt?.getTime() ?? null,
  event: { id: r.eventId, slug: r.slug, title: r.title, date: isoDate(r.startsAt), time: isoTime(r.startsAt), location: r.venue ?? '', coverImage: r.cover ?? '' },
});

/** Tickets bought by, or addressed to, the signed-in user. */
export async function myTickets(db: AppDatabase, auth: SessionInfo | undefined): Promise<PublicTicket[]> {
  const me = requireUser(auth);
  return asUser(db, me, async (tx) => {
    const rows = await tx.select(ticketSelect).from(s.tickets)
      .innerJoin(s.ticketTiers, eq(s.ticketTiers.id, s.tickets.tierId))
      .innerJoin(s.events, eq(s.events.id, s.tickets.eventId))
      // RLS also lets organizers see their events' tickets; this list is only the user's own.
      .where(or(eq(s.tickets.userId, me.user.id), me.user.email ? eq(s.tickets.holderEmail, me.user.email) : sql`false`))
      .orderBy(desc(s.tickets.createdAt)).limit(500);
    return rows.map(toPublic);
  });
}

/** Holding a ticket code is holding the ticket, so this is public. */
export async function ticketByCode(db: AppDatabase, rawCode: string): Promise<PublicTicket> {
  const code = normalizeTicketCode(rawCode);
  if (!CODE.test(code)) throw notFound('Ticket');
  const [row] = await asSystem(db, (tx) => tx.select(ticketSelect).from(s.tickets)
    .innerJoin(s.ticketTiers, eq(s.ticketTiers.id, s.tickets.tierId))
    .innerJoin(s.events, eq(s.events.id, s.tickets.eventId))
    .where(eq(s.tickets.code, code)).limit(1));
  if (!row) throw notFound('Ticket');
  return toPublic(row);
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Emails the given tickets to one address. */
export async function emailTickets(deps: TicketDeps, to: string, codes: string[]): Promise<void> {
  if (!codes.length) return;
  const rows = await asSystem(deps.db, (tx) => tx.select(ticketSelect).from(s.tickets)
    .innerJoin(s.ticketTiers, eq(s.ticketTiers.id, s.tickets.tierId))
    .innerJoin(s.events, eq(s.events.id, s.tickets.eventId))
    .where(inArray(s.tickets.code, codes)));
  const base = deps.appUrl.replace(/\/$/, '');
  const list = rows.map(toPublic);
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1c1b1f">
<h2 style="color:#5b3fd6">Here ${list.length === 1 ? 'is your ticket' : 'are your tickets'}</h2>
<p>Open a ticket to show its QR code at the entrance.</p>
<table style="width:100%;border-collapse:collapse">${list.map((t) => `<tr>
<td style="padding:12px;border-bottom:1px solid #eee"><strong>${escapeHtml(t.event.title)}</strong><br/>
<span style="color:#666;font-size:13px">${escapeHtml(`${t.event.date} ${t.event.time}`.trim())}${t.event.location ? ` · ${escapeHtml(t.event.location)}` : ''}</span><br/>
<span style="font-size:13px">${escapeHtml(t.tierName)}${t.attendeeName ? ` · ${escapeHtml(t.attendeeName)}` : ''} · <code>${t.code}</code></span></td>
<td style="padding:12px;border-bottom:1px solid #eee;text-align:right"><a href="${base}/ticket-lookup?code=${encodeURIComponent(t.code)}" style="background:#5b3fd6;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none;font-size:13px">View ticket</a></td>
</tr>`).join('')}</table>
<p style="color:#888;font-size:12px;margin-top:24px">If you didn't buy these, you can ignore this email.</p></div>`;
  const text = ['Your Eventnic tickets:', ...list.map((t) => `- ${t.event.title} (${t.tierName}) ${t.code}: ${base}/ticket-lookup?code=${t.code}`)].join('\n');
  await deps.mailer.send({ to, subject: list.length === 1 ? 'Your Eventnic ticket' : `Your ${list.length} Eventnic tickets`, html, text });
}

/**
 * Lookup by ticket code returns the ticket. Lookup by email or phone emails the matching
 * tickets to the address they were bought with and never says whether any were found.
 */
export async function lookupTickets(deps: TicketDeps, term: string): Promise<{ mode: 'code'; tickets: PublicTicket[] } | { mode: 'email'; sent: true }> {
  const value = term.trim();
  if (!value || value.length > 200) throw new ApiError(422, 'invalid_input', 'Enter an email, phone number or ticket code.');
  if (CODE.test(normalizeTicketCode(value))) {
    try {
      return { mode: 'code', tickets: [await ticketByCode(deps.db, value)] };
    } catch {
      return { mode: 'code', tickets: [] };
    }
  }
  const phone = value.includes('@') ? null : normalizePhone(value);
  if (!value.includes('@') && !phone) throw new ApiError(422, 'invalid_input', 'Enter an email, phone number or ticket code.');
  const rows = await asSystem(deps.db, (tx) => tx.select({ code: s.tickets.code, email: s.tickets.holderEmail }).from(s.tickets)
    .where(and(isNotNull(s.tickets.holderEmail), value.includes('@') ? eq(s.tickets.holderEmail, value.toLowerCase()) : eq(s.tickets.holderPhone, phone!)))
    .limit(50));
  const byEmail = new Map<string, string[]>();
  for (const r of rows) byEmail.set(r.email!, [...(byEmail.get(r.email!) ?? []), r.code]);
  for (const [email, codes] of byEmail) await emailTickets(deps, email, codes);
  return { mode: 'email', sent: true };
}

/** Re-sends one ticket to the email it was bought with; reveals only a masked address. */
export async function resendTicket(deps: TicketDeps, rawCode: string): Promise<{ sent: true; to: string }> {
  const code = normalizeTicketCode(rawCode);
  if (!CODE.test(code)) throw notFound('Ticket');
  const [row] = await asSystem(deps.db, (tx) => tx.select({ email: s.tickets.holderEmail }).from(s.tickets).where(eq(s.tickets.code, code)).limit(1));
  if (!row) throw notFound('Ticket');
  if (!row.email) throw new ApiError(422, 'no_email', 'No email address is on file for this ticket.');
  await emailTickets(deps, row.email, [code]);
  const [user, domain] = row.email.split('@');
  return { sent: true, to: `${user.slice(0, 2)}***@${domain}` };
}

// ---------------------------------------------------------------------------
// Organizer tools
// ---------------------------------------------------------------------------
export async function assertManages(db: AppDatabase, auth: SessionInfo, eventId: string) {
  if (!UUID.test(eventId)) throw notFound('Event');
  const ok = await asUser(db, auth, async (tx) => {
    const [row] = await tx.select({ ok: sql<boolean>`app.can_manage_event(${eventId}::uuid)` }).from(sql`(select 1) as one`);
    return row.ok;
  });
  if (!ok) throw new ApiError(403, 'forbidden', 'You do not manage this event.');
}

export type CheckInResult =
  | { status: 'checked_in'; ticket: PublicTicket }
  | { status: 'already_checked_in'; ticket: PublicTicket };

/** Admits a ticket at the door. A second scan reports when it was first used. */
export async function checkIn(db: AppDatabase, auth: SessionInfo | undefined, eventId: string, rawCode: string): Promise<CheckInResult> {
  const me = requireUser(auth);
  await assertManages(db, me, eventId);
  const code = normalizeTicketCode(rawCode);
  if (!CODE.test(code)) throw new ApiError(404, 'not_found', 'That is not an Eventnic ticket code.');
  return asUser(db, me, async (tx) => {
    const [ticket] = await tx.select({ id: s.tickets.id, eventId: s.tickets.eventId, checkedInAt: s.tickets.checkedInAt }).from(s.tickets)
      .where(eq(s.tickets.code, code)).for('update').limit(1);
    if (!ticket || ticket.eventId !== eventId) throw new ApiError(404, 'wrong_event', 'This ticket is not for this event.');
    if (!ticket.checkedInAt) {
      await tx.update(s.tickets).set({ checkedInAt: new Date(), checkedInBy: me.user.id }).where(eq(s.tickets.id, ticket.id));
    }
    const [row] = await tx.select(ticketSelect).from(s.tickets)
      .innerJoin(s.ticketTiers, eq(s.ticketTiers.id, s.tickets.tierId))
      .innerJoin(s.events, eq(s.events.id, s.tickets.eventId))
      .where(eq(s.tickets.id, ticket.id)).limit(1);
    return { status: ticket.checkedInAt ? 'already_checked_in' : 'checked_in', ticket: toPublic(row) };
  });
}

export interface Attendee {
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  tierName: string;
  pricePaid: number;
  orderReference: string;
  purchasedAt: number;
  checkedInAt: number | null;
}

/** Ticket holders for an event, newest first, 50 per page, with optional search. */
export async function listAttendees(db: AppDatabase, auth: SessionInfo | undefined, eventId: string, opts: { q?: string; cursor?: string; limit?: number }) {
  const me = requireUser(auth);
  await assertManages(db, me, eventId);
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  return asUser(db, me, async (tx) => {
    const where: SQL[] = [eq(s.tickets.eventId, eventId)];
    if (opts.q) {
      const term = `%${opts.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      where.push(or(ilike(s.tickets.holderName, term), ilike(s.tickets.holderEmail, term), ilike(s.tickets.code, term), ilike(s.tickets.holderPhone, term))!);
    }
    const cursor = decodeCursor(opts.cursor);
    if (cursor) where.push(sql`(${s.tickets.createdAt}, ${s.tickets.id}) < (${cursor.at.toISOString()}::timestamptz, ${cursor.id}::uuid)`);
    const rows = await tx.select({
      id: s.tickets.id, code: s.tickets.code, name: s.tickets.holderName, email: s.tickets.holderEmail, phone: s.tickets.holderPhone,
      tierName: s.ticketTiers.name, price: s.ticketTiers.pricePesewas, reference: s.orders.reference, createdAt: s.tickets.createdAt,
      checkedInAt: s.tickets.checkedInAt,
    }).from(s.tickets)
      .innerJoin(s.ticketTiers, eq(s.ticketTiers.id, s.tickets.tierId))
      .innerJoin(s.orders, eq(s.orders.id, s.tickets.orderId))
      .where(and(...where)).orderBy(desc(s.tickets.createdAt), desc(s.tickets.id)).limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      attendees: page.map((r): Attendee => ({
        code: r.code, name: r.name, email: r.email, phone: r.phone, tierName: r.tierName, pricePaid: toCedis(r.price),
        orderReference: r.reference, purchasedAt: r.createdAt.getTime(), checkedInAt: r.checkedInAt?.getTime() ?? null,
      })),
      nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  });
}

/** Sales, check-ins and votes for one event. Money in GH₵. */
export async function eventAnalytics(db: AppDatabase, auth: SessionInfo | undefined, eventId: string) {
  const me = requireUser(auth);
  await assertManages(db, me, eventId);
  return asUser(db, me, async (tx) => {
    const tiers = await tx.select().from(s.ticketTiers).where(eq(s.ticketTiers.eventId, eventId)).orderBy(asc(s.ticketTiers.sortOrder));
    const money = await tx.select({
      kind: s.orders.kind,
      orders: sql<number>`count(*)::int`,
      subtotal: sql<number>`coalesce(sum(${s.orders.subtotalPesewas}), 0)::bigint`,
      fees: sql<number>`coalesce(sum(${s.orders.feePesewas}), 0)::bigint`,
    }).from(s.orders).where(and(eq(s.orders.eventId, eventId), eq(s.orders.status, 'paid'))).groupBy(s.orders.kind);
    const [checkIns] = await tx.select({
      total: sql<number>`count(*)::int`,
      checkedIn: sql<number>`count(${s.tickets.checkedInAt})::int`,
    }).from(s.tickets).where(eq(s.tickets.eventId, eventId));
    const daily = await tx.select({
      day: sql<string>`to_char(date_trunc('day', ${s.orders.paidAt}), 'YYYY-MM-DD')`,
      kind: s.orders.kind,
      amount: sql<number>`sum(${s.orders.subtotalPesewas})::bigint`,
      count: sql<number>`count(*)::int`,
    }).from(s.orders)
      .where(and(eq(s.orders.eventId, eventId), eq(s.orders.status, 'paid'), sql`${s.orders.paidAt} > now() - interval '30 days'`))
      .groupBy(sql`1`, s.orders.kind).orderBy(sql`1`);
    const [votes] = await tx.select({ total: sql<number>`coalesce(sum(${s.votes.quantity}), 0)::int` }).from(s.votes).where(eq(s.votes.eventId, eventId));
    const refunds = await tx.select({ reference: s.orders.reference, total: s.orders.totalPesewas }).from(s.orders)
      .where(and(eq(s.orders.eventId, eventId), eq(s.orders.status, 'needs_refund')));

    const sum = (kind: 'ticket' | 'vote', field: 'subtotal' | 'fees' | 'orders') => Number(money.find((m) => m.kind === kind)?.[field] ?? 0);
    return {
      tickets: {
        sold: tiers.reduce((n, t) => n + t.sold, 0),
        capacity: tiers.reduce((n, t) => n + t.quantity, 0),
        revenue: toCedis(sum('ticket', 'subtotal')),
        orders: sum('ticket', 'orders'),
        byTier: tiers.map((t) => ({ id: t.id, name: t.name, price: toCedis(t.pricePesewas), sold: t.sold, quantity: t.quantity, revenue: toCedis(t.sold * t.pricePesewas) })),
      },
      votes: { total: votes.total, revenue: toCedis(sum('vote', 'subtotal')), orders: sum('vote', 'orders') },
      feesPaidByBuyers: toCedis(sum('ticket', 'fees') + sum('vote', 'fees')),
      checkIns: { checkedIn: checkIns.checkedIn, total: checkIns.total },
      daily: daily.map((d) => ({ day: d.day, kind: d.kind, amount: toCedis(Number(d.amount)), count: d.count })),
      needsRefund: refunds.map((r) => ({ reference: r.reference, total: toCedis(r.total) })),
    };
  });
}

/** Headline numbers for the homepage. */
export async function platformStats(db: AppDatabase) {
  return asSystem(db, async (tx) => {
    const [events] = await tx.select({
      hosted: sql<number>`count(*)::int`,
      places: sql<number>`count(distinct lower(${s.events.venue}))::int`,
    }).from(s.events).where(inArray(s.events.status, ['published', 'ended']));
    const [tickets] = await tx.select({ sold: sql<number>`count(*)::int` }).from(s.tickets);
    const [votes] = await tx.select({ cast: sql<number>`coalesce(sum(${s.votes.quantity}), 0)::int` }).from(s.votes);
    return { eventsHosted: events.hosted, ticketsSold: tickets.sold, votesCast: votes.cast, globalReach: events.places };
  });
}
