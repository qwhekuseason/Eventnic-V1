/**
 * Organizer money: payout details, the balance (computed from paid orders, never stored), and
 * withdrawal requests that an admin pays by hand and then marks as paid.
 *
 * Money becomes withdrawable once it can no longer need refunding: ticket sales after the
 * event day, vote sales after voting closes. Requests are serialized per organizer by locking
 * their user row, so two requests at once can't both spend the same balance.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as s from '../db/schema';
import type { AppDatabase, Tx } from '../db/client';
import type { SessionInfo } from '../auth/service';
import { logger } from '../lib/logger';
import type { Mailer } from '../auth/delivery';
import { ApiError, UUID, asSystem, asUser, noticeEmail, notFound, requireAdmin, requireRole, toCedis, toPesewas } from './common';

export const MIN_WITHDRAWAL_CEDIS = 10;

const ghanaMobile = z.string().trim().transform((v) => v.replace(/[\s-]/g, '')).pipe(
  z.string().regex(/^(0|\+?233)[235]\d{8}$/, 'Enter a valid Ghana mobile number, e.g. 024 123 4567.'),
);

export const payoutInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('momo'),
    momoProvider: z.enum(['MTN', 'Telecel', 'AT'], { message: 'Pick a mobile money network.' }),
    accountNumber: ghanaMobile,
    accountName: z.string().trim().min(2, 'Enter the name on the account.').max(120),
  }).strict(),
  z.object({
    type: z.literal('bank'),
    bankName: z.string().trim().min(2, 'Pick a bank.').max(100),
    accountNumber: z.string().trim().regex(/^\d{6,20}$/, 'Enter the account number (digits only).'),
    accountName: z.string().trim().min(2, 'Enter the name on the account.').max(120),
  }).strict(),
]);
export type PayoutMethod = z.infer<typeof payoutInput> & { updatedAt?: number };

export const withdrawalInput = z.object({
  amount: z.number().positive('Enter an amount.').max(1_000_000).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'Use at most 2 decimals.'),
}).strict();

// ---------------------------------------------------------------------------
// Payout details
// ---------------------------------------------------------------------------
export async function getPayoutMethod(db: AppDatabase, auth: SessionInfo | undefined): Promise<PayoutMethod | null> {
  const me = requireRole(auth, 'ORGANIZER');
  const [row] = await asUser(db, me, (tx) => tx.select({ payout: s.users.payout }).from(s.users).where(eq(s.users.id, me.user.id)).limit(1));
  return (row?.payout as PayoutMethod | null) ?? null;
}

export async function savePayoutMethod(db: AppDatabase, auth: SessionInfo | undefined, input: z.infer<typeof payoutInput>): Promise<PayoutMethod> {
  const me = requireRole(auth, 'ORGANIZER');
  const method: PayoutMethod = { ...input, updatedAt: Date.now() };
  await asUser(db, me, (tx) => tx.update(s.users).set({ payout: method }).where(eq(s.users.id, me.user.id)));
  return method;
}

// ---------------------------------------------------------------------------
// Balance
// ---------------------------------------------------------------------------
/** When an order's money is safe to pay out. */
const releaseAt = sql`case ${s.orders.kind}
  when 'vote' then coalesce(${s.events.votingEndsAt}, date_trunc('day', ${s.events.startsAt}) + interval '1 day', ${s.orders.paidAt})
  else coalesce(date_trunc('day', ${s.events.startsAt}) + interval '1 day', ${s.orders.paidAt}) end`;

export interface Balance {
  /** Everything earned from paid sales, after Eventnic's fee. */
  earned: number;
  /** Earned but still waiting for the event (or voting) to end. */
  onHold: number;
  /** Requested and not yet paid out. */
  inProgress: number;
  /** Already paid out. */
  withdrawn: number;
  /** What can be requested now. */
  available: number;
  minWithdrawal: number;
  events: Array<{ eventId: string; title: string; earned: number; onHold: number; releasesAt: string | null }>;
}

async function balanceOf(tx: Tx, organizerId: string): Promise<{ pesewas: { earned: number; released: number; inProgress: number; withdrawn: number }; events: Balance['events'] }> {
  const perEvent = await tx.select({
    eventId: s.events.id,
    title: s.events.title,
    earned: sql<number>`coalesce(sum(${s.orders.payoutPesewas}), 0)::int`,
    released: sql<number>`coalesce(sum(${s.orders.payoutPesewas}) filter (where ${releaseAt} <= now()), 0)::int`,
    releasesAt: sql<Date | null>`max(${releaseAt}) filter (where ${releaseAt} > now())`,
  }).from(s.orders)
    .innerJoin(s.events, eq(s.events.id, s.orders.eventId))
    .where(and(eq(s.events.organizerId, organizerId), eq(s.orders.status, 'paid'), inArray(s.orders.kind, ['ticket', 'vote'])))
    .groupBy(s.events.id, s.events.title)
    .orderBy(s.events.title);
  const [w] = await tx.select({
    inProgress: sql<number>`coalesce(sum(${s.withdrawalRequests.amountPesewas}) filter (where ${s.withdrawalRequests.status} in ('pending', 'approved')), 0)::int`,
    withdrawn: sql<number>`coalesce(sum(${s.withdrawalRequests.amountPesewas}) filter (where ${s.withdrawalRequests.status} = 'paid'), 0)::int`,
  }).from(s.withdrawalRequests).where(eq(s.withdrawalRequests.organizerId, organizerId));
  const earned = perEvent.reduce((n, e) => n + e.earned, 0);
  const released = perEvent.reduce((n, e) => n + e.released, 0);
  return {
    pesewas: { earned, released, inProgress: w.inProgress, withdrawn: w.withdrawn },
    events: perEvent.filter((e) => e.earned > 0).map((e) => ({
      eventId: e.eventId,
      title: e.title,
      earned: toCedis(e.earned),
      onHold: toCedis(e.earned - e.released),
      releasesAt: e.releasesAt ? new Date(e.releasesAt).toISOString() : null,
    })),
  };
}

const toBalance = (b: Awaited<ReturnType<typeof balanceOf>>): Balance => ({
  earned: toCedis(b.pesewas.earned),
  onHold: toCedis(b.pesewas.earned - b.pesewas.released),
  inProgress: toCedis(b.pesewas.inProgress),
  withdrawn: toCedis(b.pesewas.withdrawn),
  available: toCedis(Math.max(0, b.pesewas.released - b.pesewas.inProgress - b.pesewas.withdrawn)),
  minWithdrawal: MIN_WITHDRAWAL_CEDIS,
  events: b.events,
});

export async function getBalance(db: AppDatabase, auth: SessionInfo | undefined): Promise<Balance> {
  const me = requireRole(auth, 'ORGANIZER');
  // Orders aren't readable row-by-row by organizers, so this runs as the system, scoped to them.
  return asSystem(db, async (tx) => toBalance(await balanceOf(tx, me.user.id)));
}

// ---------------------------------------------------------------------------
// Withdrawals
// ---------------------------------------------------------------------------
export interface WithdrawalView {
  id: string;
  amount: number;
  status: s.WithdrawalRow['status'];
  destination: PayoutMethod;
  note: string | null;
  requestedAt: number;
  processedAt: number | null;
  organizer?: { id: string; name: string; email: string | null; phone: string | null };
}

const withdrawalView = (w: s.WithdrawalRow): WithdrawalView => ({
  id: w.id,
  amount: toCedis(w.amountPesewas),
  status: w.status,
  destination: w.destination as PayoutMethod,
  note: w.adminNote,
  requestedAt: w.createdAt.getTime(),
  processedAt: w.processedAt ? w.processedAt.getTime() : null,
});

export async function requestWithdrawal(db: AppDatabase, auth: SessionInfo | undefined, input: z.infer<typeof withdrawalInput>) {
  const me = requireRole(auth, 'ORGANIZER');
  const amount = toPesewas(input.amount);
  if (amount < toPesewas(MIN_WITHDRAWAL_CEDIS)) throw new ApiError(422, 'below_minimum', `The smallest withdrawal is GH₵ ${MIN_WITHDRAWAL_CEDIS}.`);
  return asSystem(db, async (tx) => {
    const [user] = await tx.select({ payout: s.users.payout, status: s.users.status }).from(s.users)
      .where(eq(s.users.id, me.user.id)).for('update').limit(1);
    if (!user || user.status !== 'active') throw new ApiError(403, 'forbidden', 'This account cannot request payouts.');
    const destination = user.payout as PayoutMethod | null;
    if (!destination?.accountNumber) throw new ApiError(422, 'payout_method_required', 'Add where we should send your money first.');
    const balance = toBalance(await balanceOf(tx, me.user.id));
    if (amount > toPesewas(balance.available)) {
      throw new ApiError(422, 'insufficient_balance', balance.available > 0
        ? `You can withdraw up to GH₵ ${balance.available.toFixed(2)} right now.`
        : 'Nothing is available to withdraw yet. Sales unlock after each event (or its voting) ends.', { available: balance.available });
    }
    const [row] = await tx.insert(s.withdrawalRequests).values({ organizerId: me.user.id, amountPesewas: amount, destination }).returning();
    return { withdrawal: withdrawalView(row), balance: toBalance(await balanceOf(tx, me.user.id)) };
  });
}

export async function myWithdrawals(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireRole(auth, 'ORGANIZER');
  const rows = await asUser(db, me, (tx) => tx.select().from(s.withdrawalRequests)
    .where(eq(s.withdrawalRequests.organizerId, me.user.id)).orderBy(desc(s.withdrawalRequests.createdAt)).limit(200));
  return rows.map(withdrawalView);
}

export async function listWithdrawals(db: AppDatabase, auth: SessionInfo | undefined, status?: s.WithdrawalRow['status']) {
  const me = requireAdmin(auth);
  const rows = await asUser(db, me, (tx) => tx.select({ w: s.withdrawalRequests, name: s.users.name, email: s.users.email, phone: s.users.phone })
    .from(s.withdrawalRequests)
    .innerJoin(s.users, eq(s.users.id, s.withdrawalRequests.organizerId))
    .where(status ? eq(s.withdrawalRequests.status, status) : undefined)
    .orderBy(status === 'pending' ? s.withdrawalRequests.createdAt : desc(s.withdrawalRequests.createdAt)).limit(200));
  return rows.map((r) => ({ ...withdrawalView(r.w), organizer: { id: r.w.organizerId, name: r.name, email: r.email, phone: r.phone } }));
}

export const decisionInput = z.object({ note: z.string().trim().max(500).optional() }).strict();

const NEXT: Record<'approve' | 'reject' | 'paid', { from: Array<s.WithdrawalRow['status']>; to: s.WithdrawalRow['status'] }> = {
  approve: { from: ['pending'], to: 'approved' },
  reject: { from: ['pending', 'approved'], to: 'rejected' },
  paid: { from: ['pending', 'approved'], to: 'paid' },
};

/**
 * approve → the admin is about to send it; paid → sent (note: the MoMo or bank transaction ID);
 * reject → not sending (note: why). Rejected money goes back into the available balance.
 */
export async function decideWithdrawal(
  deps: { db: AppDatabase; mailer: Mailer; appUrl: string }, auth: SessionInfo | undefined, id: string, action: 'approve' | 'reject' | 'paid', note?: string,
) {
  const me = requireAdmin(auth);
  if (!UUID.test(id)) throw notFound('Withdrawal');
  if (action === 'reject' && !note) throw new ApiError(422, 'invalid_input', 'Tell the organizer why.');
  if (action === 'paid' && (!note || note.length < 3)) throw new ApiError(422, 'invalid_input', 'Enter the MoMo or bank transaction ID.');
  const step = NEXT[action];
  const result = await asUser(deps.db, me, async (tx) => {
    const [current] = await tx.select().from(s.withdrawalRequests).where(eq(s.withdrawalRequests.id, id)).for('update').limit(1);
    if (!current) throw notFound('Withdrawal');
    if (!step.from.includes(current.status)) throw new ApiError(409, 'invalid_state', `This request is already ${current.status}.`);
    const [row] = await tx.update(s.withdrawalRequests).set({
      status: step.to,
      adminNote: note ?? current.adminNote,
      processedBy: me.user.id,
      processedAt: new Date(),
    }).where(eq(s.withdrawalRequests.id, id)).returning();
    const [org] = await tx.select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, row.organizerId)).limit(1);
    return { row, org };
  });

  const { row, org } = result;
  if (org?.email && action !== 'approve') {
    const amount = `GH₵ ${toCedis(row.amountPesewas).toFixed(2)}`;
    const mail = action === 'paid'
      ? noticeEmail(org.name, [`We've sent your withdrawal of ${amount}.`, `Transaction reference: ${row.adminNote}`])
      : noticeEmail(org.name, [`Your withdrawal of ${amount} wasn't sent.`, `Reason: ${row.adminNote}`, 'The amount is back in your available balance.'],
        { label: 'Open payouts', url: `${deps.appUrl.replace(/\/$/, '')}/payout-settings` });
    deps.mailer.send({ to: org.email, subject: action === 'paid' ? 'Your Eventnic payout is on its way' : 'Your Eventnic withdrawal was declined', ...mail })
      .catch((err) => logger.warn('Withdrawal email failed', { id, error: (err as Error).message }));
  }
  return withdrawalView(row);
}

// ---------------------------------------------------------------------------
// Revenue by day (organizer dashboard)
// ---------------------------------------------------------------------------
export async function revenueByDay(db: AppDatabase, auth: SessionInfo | undefined, opts: { days: number; eventId?: string }) {
  const me = requireRole(auth, 'ORGANIZER');
  const days = [7, 14, 30, 90].includes(opts.days) ? opts.days : 7;
  if (opts.eventId && !UUID.test(opts.eventId)) throw notFound('Event');
  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  since.setUTCHours(0, 0, 0, 0);
  const day = sql<string>`to_char(date_trunc('day', ${s.orders.paidAt}), 'YYYY-MM-DD')`;
  const rows = await asSystem(db, (tx) => tx.select({
    date: day,
    ticketRevenue: sql<number>`coalesce(sum(${s.orders.subtotalPesewas}) filter (where ${s.orders.kind} = 'ticket'), 0)::int`,
    votingRevenue: sql<number>`coalesce(sum(${s.orders.subtotalPesewas}) filter (where ${s.orders.kind} = 'vote'), 0)::int`,
    ticketCount: sql<number>`coalesce(sum((${s.orders.items}->>'qty')::int) filter (where ${s.orders.kind} = 'ticket'), 0)::int`,
    voteCount: sql<number>`coalesce(sum((${s.orders.items}->>'qty')::int) filter (where ${s.orders.kind} = 'vote'), 0)::int`,
  }).from(s.orders)
    .innerJoin(s.events, eq(s.events.id, s.orders.eventId))
    .where(and(
      eq(s.events.organizerId, me.user.id),
      eq(s.orders.status, 'paid'),
      sql`${s.orders.paidAt} >= ${since.toISOString()}::timestamptz`,
      opts.eventId ? eq(s.events.id, opts.eventId) : undefined,
    ))
    .groupBy(day));
  const byDate = new Map(rows.map((r) => [r.date, r]));
  return {
    days: Array.from({ length: days }, (_, i) => {
      const d = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      const r = byDate.get(d);
      return {
        date: d,
        ticketRevenue: toCedis(r?.ticketRevenue ?? 0),
        votingRevenue: toCedis(r?.votingRevenue ?? 0),
        ticketCount: r?.ticketCount ?? 0,
        voteCount: r?.voteCount ?? 0,
      };
    }),
  };
}
