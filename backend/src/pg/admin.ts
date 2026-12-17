/**
 * Admin screens on Postgres: the overview counts, people, all orders, platform fees, and the
 * contact inbox. Every call needs an ADMIN session that has passed two-factor; RLS backs that
 * up (admin is a staff role), and the users guard trigger stops anyone else changing roles.
 */
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import * as s from '../db/schema';
import type { AppDatabase } from '../db/client';
import type { SessionInfo } from '../auth/service';
import type { Mailer } from '../auth/delivery';
import { logger } from '../lib/logger';
import {
  ApiError, UUID, asSystem, asUser, decodeCursor, encodeCursor, loadFees, noticeEmail, notFound, pageSize, requireAdmin, toCedis, toPesewas,
} from './common';

const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------
export async function overview(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireAdmin(auth);
  return asUser(db, me, async (tx) => {
    const count = async (table: PgTable, where?: SQL) => {
      const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(table).where(where);
      return r.n;
    };
    const [money] = await tx.select({
      sales: sql<number>`coalesce(sum(${s.orders.totalPesewas}) filter (where ${s.orders.kind} in ('ticket', 'vote')), 0)::bigint`,
      platform: sql<number>`coalesce(sum(case when ${s.orders.kind} = 'listing' then ${s.orders.totalPesewas}
        else ${s.orders.feePesewas} + ${s.orders.subtotalPesewas} - coalesce(${s.orders.payoutPesewas}, ${s.orders.subtotalPesewas}) end), 0)::bigint`,
      orders: sql<number>`count(*)::int`,
    }).from(s.orders).where(eq(s.orders.status, 'paid'));
    return {
      pendingOrganizers: await count(s.users, and(eq(s.users.role, 'ORGANIZER'), eq(s.users.verificationStatus, 'PENDING'))),
      pendingEvents: await count(s.events, eq(s.events.status, 'pending')),
      pendingListings: await count(s.marketplaceListings, eq(s.marketplaceListings.status, 'pending_review')),
      pendingWithdrawals: await count(s.withdrawalRequests, eq(s.withdrawalRequests.status, 'pending')),
      newMessages: await count(s.contactMessages, isNull(s.contactMessages.handledAt)),
      refundsToReview: await count(s.orders, eq(s.orders.status, 'needs_refund')),
      users: await count(s.users, undefined),
      paidOrders: money.orders,
      sales: toCedis(Number(money.sales)),
      platformRevenue: toCedis(Number(money.platform)),
    };
  });
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------
const ROLES = ['ADMIN', 'ORGANIZER', 'NOMINEE', 'VOTER', 'VENDOR'] as const;

export const userFilter = z.object({
  q: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  verification: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().optional(),
});

const userView = (u: s.User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  status: u.status,
  verificationStatus: u.verificationStatus,
  emailVerified: Boolean(u.emailVerifiedAt),
  phoneVerified: Boolean(u.phoneVerifiedAt),
  twoFactorEnabled: Boolean(u.totpEnabledAt),
  organizerProfile: (u.organizerProfile as Record<string, string> | null) ?? null,
  createdAt: u.createdAt.getTime(),
});

export async function listUsers(db: AppDatabase, auth: SessionInfo | undefined, f: z.infer<typeof userFilter>) {
  const me = requireAdmin(auth);
  const limit = pageSize(f.limit, 50);
  const cursor = decodeCursor(f.cursor);
  const rows = await asUser(db, me, (tx) => tx.select().from(s.users).where(and(
    f.q ? or(ilike(s.users.name, likeOf(f.q)), ilike(s.users.email, likeOf(f.q)), ilike(s.users.phone, likeOf(f.q))) : undefined,
    f.role ? eq(s.users.role, f.role) : undefined,
    f.status ? eq(s.users.status, f.status) : undefined,
    f.verification ? eq(s.users.verificationStatus, f.verification) : undefined,
    cursor ? sql`(${s.users.createdAt}, ${s.users.id}) < (${cursor.at.toISOString()}::timestamptz, ${cursor.id}::uuid)` : undefined,
  )).orderBy(desc(s.users.createdAt), desc(s.users.id)).limit(limit + 1));
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return { users: page.map(userView), nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null };
}

export const userUpdateInput = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  verificationStatus: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(),
  // Admins are made with the create-admin script, never from the browser.
  role: z.enum(['ORGANIZER', 'NOMINEE', 'VOTER', 'VENDOR']).optional(),
  note: z.string().trim().max(500).optional(),
}).strict().refine((v) => v.status || v.verificationStatus || v.role, 'Nothing to change.');

export async function updateUser(
  deps: { db: AppDatabase; mailer: Mailer; appUrl: string }, auth: SessionInfo | undefined, id: string, input: z.infer<typeof userUpdateInput>,
) {
  const me = requireAdmin(auth);
  if (!UUID.test(id)) throw notFound('User');
  if (id === me.user.id) throw new ApiError(422, 'self_change', 'You cannot change your own account here.');
  const { before, after } = await asUser(deps.db, me, async (tx) => {
    const [current] = await tx.select().from(s.users).where(eq(s.users.id, id)).for('update').limit(1);
    if (!current) throw notFound('User');
    if (current.role === 'ADMIN') throw new ApiError(422, 'admin_account', 'Admin accounts can only be changed from the server.');
    const [updated] = await tx.update(s.users).set({
      ...(input.status ? { status: input.status } : {}),
      ...(input.verificationStatus ? { verificationStatus: input.verificationStatus } : {}),
      ...(input.role ? { role: input.role } : {}),
    }).where(eq(s.users.id, id)).returning();
    return { before: current, after: updated };
  });
  // A suspended account is signed out everywhere at once.
  if (after.status === 'suspended' && before.status !== 'suspended') {
    await asSystem(deps.db, (tx) => tx.delete(s.sessions).where(eq(s.sessions.userId, id)));
  }
  if (after.email && after.role === 'ORGANIZER' && after.verificationStatus !== before.verificationStatus && after.verificationStatus !== 'PENDING') {
    const approved = after.verificationStatus === 'VERIFIED';
    const mail = noticeEmail(after.name, approved
      ? ['Your organizer account has been verified. You can now publish events on Eventnic.']
      : ['We could not verify your organizer account yet.', ...(input.note ? [`Reason: ${input.note}`] : []), 'Update your details in Account settings and contact us if you need help.'],
    { label: approved ? 'Create an event' : 'Open account settings', url: `${deps.appUrl.replace(/\/$/, '')}${approved ? '/create-event' : '/settings/account'}` });
    deps.mailer.send({ to: after.email, subject: approved ? 'Your Eventnic organizer account is verified' : 'Your Eventnic organizer account', ...mail })
      .catch((err) => logger.warn('Verification email failed', { id, error: (err as Error).message }));
  }
  return userView(after);
}

// ---------------------------------------------------------------------------
// Orders (transactions)
// ---------------------------------------------------------------------------
export const orderFilter = z.object({
  kind: z.enum(['ticket', 'vote', 'listing']).optional(),
  status: z.enum(['pending', 'paid', 'failed', 'needs_refund', 'refunded']).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().optional(),
});

export async function listOrders(db: AppDatabase, auth: SessionInfo | undefined, f: z.infer<typeof orderFilter>) {
  const me = requireAdmin(auth);
  const limit = pageSize(f.limit, 50);
  const cursor = decodeCursor(f.cursor);
  const rows = await asUser(db, me, (tx) => tx.select({ o: s.orders, eventTitle: s.events.title })
    .from(s.orders).leftJoin(s.events, eq(s.events.id, s.orders.eventId))
    .where(and(
      f.kind ? eq(s.orders.kind, f.kind) : undefined,
      f.status ? eq(s.orders.status, f.status) : undefined,
      f.q ? or(ilike(s.orders.reference, likeOf(f.q)), ilike(s.orders.buyerEmail, likeOf(f.q)), ilike(s.orders.buyerName, likeOf(f.q)), ilike(s.orders.buyerPhone, likeOf(f.q))) : undefined,
      cursor ? sql`(${s.orders.createdAt}, ${s.orders.id}) < (${cursor.at.toISOString()}::timestamptz, ${cursor.id}::uuid)` : undefined,
    )).orderBy(desc(s.orders.createdAt), desc(s.orders.id)).limit(limit + 1));
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    orders: page.map(({ o, eventTitle }) => ({
      reference: o.reference,
      kind: o.kind,
      status: o.status,
      channel: o.channel,
      eventTitle: eventTitle ?? (o.kind === 'listing' ? 'Marketplace listing fee' : null),
      buyerName: o.buyerName,
      buyerEmail: o.buyerEmail,
      buyerPhone: o.buyerPhone,
      quantity: Number((o.items as { qty?: number }).qty ?? 1),
      subtotal: toCedis(o.subtotalPesewas),
      fee: toCedis(o.feePesewas),
      total: toCedis(o.totalPesewas),
      createdAt: o.createdAt.getTime(),
      paidAt: o.paidAt ? o.paidAt.getTime() : null,
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.o.createdAt, last.o.id) : null,
  };
}

// ---------------------------------------------------------------------------
// Platform fees
// ---------------------------------------------------------------------------
export const financeInput = z.object({
  ticketFeePercent: z.number().min(0).max(50),
  voteFeePercent: z.number().min(0).max(50),
  vendorListingFee: z.number().min(0).max(100_000),
}).strict();

export async function getFinance(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireAdmin(auth);
  const fees = await asUser(db, me, (tx) => loadFees(tx));
  return { ticketFeePercent: fees.ticketFeePercent, voteFeePercent: fees.voteFeePercent, vendorListingFee: toCedis(fees.vendorListingFeePesewas) };
}

export async function saveFinance(db: AppDatabase, auth: SessionInfo | undefined, input: z.infer<typeof financeInput>) {
  const me = requireAdmin(auth);
  const value = {
    deductionFeePercent: Math.round(input.ticketFeePercent * 100) / 100,
    voteFeePercent: Math.round(input.voteFeePercent * 100) / 100,
    vendorListingFee: toCedis(toPesewas(input.vendorListingFee)),
    updatedBy: me.user.id,
  };
  await asUser(db, me, (tx) => tx.insert(s.platformSettings).values({ key: 'finance', value })
    .onConflictDoUpdate({ target: s.platformSettings.key, set: { value } }));
  return getFinance(db, auth);
}

// ---------------------------------------------------------------------------
// Contact inbox and newsletter
// ---------------------------------------------------------------------------
export async function listMessages(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireAdmin(auth);
  const rows = await asUser(db, me, (tx) => tx.select().from(s.contactMessages).orderBy(desc(s.contactMessages.createdAt)).limit(200));
  return rows.map((m) => ({
    id: m.id, name: m.name, email: m.email, subject: m.subject ?? '', message: m.message,
    status: m.handledAt ? 'read' as const : 'new' as const, createdAt: m.createdAt.getTime(),
  }));
}

export async function markMessagesRead(db: AppDatabase, auth: SessionInfo | undefined, ids: string[]) {
  const me = requireAdmin(auth);
  const valid = ids.filter((i) => UUID.test(i));
  if (!valid.length) return { updated: 0 };
  const rows = await asUser(db, me, (tx) => tx.update(s.contactMessages).set({ handledAt: new Date() })
    .where(and(inArray(s.contactMessages.id, valid), isNull(s.contactMessages.handledAt))).returning({ id: s.contactMessages.id }));
  return { updated: rows.length };
}

export async function listSubscribers(db: AppDatabase, auth: SessionInfo | undefined) {
  const me = requireAdmin(auth);
  const rows = await asUser(db, me, (tx) => tx.select().from(s.newsletterSubscribers).orderBy(desc(s.newsletterSubscribers.createdAt)).limit(5000));
  return rows.map((r) => ({ email: r.email, createdAt: r.createdAt.getTime() }));
}
