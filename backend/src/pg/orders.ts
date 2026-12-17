/**
 * Orders on Postgres. Same lifecycle as before, now with real transactions and row locks:
 *
 *   createOrder  → prices on the server, stores a `pending` order (free orders finish at once)
 *   finalizeOrder → verifies with Paystack (outside any transaction), then in ONE transaction
 *                   locks the order, issues tickets / counts votes, and marks it `paid`.
 *
 * Safe to call finalizeOrder any number of times, concurrently, from the browser callback and
 * the webhook: the order row is locked and re-checked, so nothing is ever issued twice. A
 * payment that can't be fulfilled (sold out, voting closed) is flagged `needs_refund`.
 */
import { createHash, randomBytes } from 'crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as s from '../db/schema';
import type { AppDatabase, Tx } from '../db/client';
import type { SessionInfo } from '../auth/service';
import type { Mailer } from '../auth/delivery';
import { logger } from '../lib/logger';
import { ApiError, UUID, asSystem, endOfDay, isoDate, loadFees, notFound, priceOrder, toCedis } from './common';
import { emailTickets } from './tickets';

export const MAX_TICKETS_PER_ORDER = 50;
export const MAX_VOTES_PER_ORDER = 10_000;

export interface VerifiedPayment {
  reference: string;
  /** Pesewas. */
  amount: number;
  currency: string;
}

export interface MomoCharge {
  /** Local Ghana number, e.g. 0241234567. */
  phone: string;
  provider: 'mtn' | 'vod' | 'atl';
  /** Pesewas. */
  amount: number;
  reference: string;
  email: string;
  metadata: Record<string, unknown>;
}

export interface PaymentGateway {
  /** Throws ApiError(402) when the payment isn't successful, ApiError(503) when unreachable. */
  verify(reference: string): Promise<VerifiedPayment>;
  /** Starts a MoMo prompt on the payer's phone (USSD votes). Returns Paystack's charge status. */
  chargeMomo?(charge: MomoCharge): Promise<string>;
}

export interface OrderDeps {
  db: AppDatabase;
  payments: PaymentGateway;
  mailer: Mailer;
  appUrl: string;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const buyer = {
  buyerName: z.string().trim().max(200).optional(),
  buyerEmail: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254).optional(),
  buyerPhone: z.string().trim().max(30).optional(),
};
const uuid = z.string().regex(UUID, 'Not a valid id.');

export const createOrderInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ticket'),
    eventId: uuid,
    tierId: uuid,
    qty: z.number().int().min(1).max(MAX_TICKETS_PER_ORDER, `You can buy at most ${MAX_TICKETS_PER_ORDER} tickets per order.`),
    attendeeNames: z.array(z.string().trim().max(200)).max(MAX_TICKETS_PER_ORDER).optional(),
    ...buyer,
  }).strict(),
  z.object({
    type: z.literal('vote'),
    eventId: uuid,
    categoryId: uuid,
    nomineeId: uuid,
    qty: z.number().int().min(1).max(MAX_VOTES_PER_ORDER, 'Too many votes in one order.'),
    ...buyer,
  }).strict(),
]);
export type CreateOrderInput = z.infer<typeof createOrderInput>;

type TicketItems = { tierId: string; qty: number; attendeeNames: string[] };
type VoteItems = { categoryId: string; nomineeId: string; qty: number };

export interface OrderResult {
  type: 'ticket' | 'vote' | 'listing';
  tickets?: Array<{ code: string; tierName: string; attendeeName: string }>;
  votes?: number;
  /** Listing fees: the listing that went to review. */
  listingId?: string;
}

export interface OrderSummary {
  reference: string;
  status: s.OrderRow['status'];
  subtotal: number;
  fee: number;
  total: number;
  currency: 'GHS';
  email: string | null;
  result?: OrderResult;
}

const PREFIX = { ticket: 'tkt', vote: 'vote', listing: 'lst' } as const;
export const newReference = (kind: keyof typeof PREFIX) => `${PREFIX[kind]}-${randomBytes(12).toString('hex')}`;
export const isOrderReference = (ref: string) => /^(tkt|vote|lst)-[a-f0-9]{24}$/.test(ref);

/** Unambiguous characters only (no 0/O, 1/I/L), so codes can be read out at the door. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newTicketCode = () => {
  const bytes = randomBytes(10);
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `EVN-${out.slice(0, 5)}-${out.slice(5)}`;
};

export const summary = (o: s.OrderRow, result?: OrderResult): OrderSummary => ({
  reference: o.reference,
  status: o.status,
  subtotal: toCedis(o.subtotalPesewas),
  fee: toCedis(o.feePesewas),
  total: toCedis(o.totalPesewas),
  currency: 'GHS',
  email: o.buyerEmail,
  ...(result ? { result } : {}),
});

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------
export async function createOrder(deps: OrderDeps, auth: SessionInfo | undefined, input: CreateOrderInput): Promise<OrderSummary> {
  const caller = auth && !auth.mfaRequired ? auth.user : null;
  const order = await asSystem(deps.db, async (tx) => {
    const [event] = await tx.select().from(s.events).where(eq(s.events.id, input.eventId)).limit(1);
    if (!event) throw notFound('Event');
    if (event.status !== 'published') throw new ApiError(422, 'not_on_sale', 'This event is not open for sales.');
    const fees = await loadFees(tx);
    const now = new Date();
    let unit: number;
    let feePercent: number;
    let items: TicketItems | VoteItems;

    if (input.type === 'ticket') {
      const eventEnd = endOfDay(isoDate(event.startsAt));
      if (eventEnd && now > eventEnd) throw new ApiError(422, 'event_over', 'This event has already taken place.');
      const [tier] = await tx.select().from(s.ticketTiers).where(and(eq(s.ticketTiers.id, input.tierId), eq(s.ticketTiers.eventId, event.id))).limit(1);
      if (!tier) throw notFound('Ticket type');
      // A friendly early check; the real one happens when tickets are issued.
      if (tier.sold + input.qty > tier.quantity) {
        throw new ApiError(409, 'sold_out', tier.sold >= tier.quantity ? `"${tier.name}" is sold out.` : `Only ${tier.quantity - tier.sold} "${tier.name}" tickets are left.`);
      }
      unit = tier.pricePesewas;
      feePercent = fees.ticketFeePercent;
      items = { tierId: tier.id, qty: input.qty, attendeeNames: (input.attendeeNames ?? []).slice(0, input.qty) };
    } else {
      assertVotingOpen(event, now);
      // Votes are always paid; an unpriced event (only possible in old data) takes no votes.
      if (event.votePricePesewas <= 0) throw new ApiError(422, 'voting_not_priced', 'Voting for this event has no price set yet.');
      const [nominee] = await tx.select({ id: s.nominees.id }).from(s.nominees)
        .where(and(eq(s.nominees.id, input.nomineeId), eq(s.nominees.categoryId, input.categoryId), eq(s.nominees.eventId, event.id))).limit(1);
      if (!nominee) throw notFound('Nominee');
      unit = event.votePricePesewas;
      feePercent = fees.voteFeePercent;
      items = { categoryId: input.categoryId, nomineeId: input.nomineeId, qty: input.qty };
    }

    const price = priceOrder(unit, input.qty, feePercent, event.feeMode === 'organizer');
    const buyerEmail = input.buyerEmail ?? caller?.email ?? null;
    if (price.total > 0 && !buyerEmail) throw new ApiError(422, 'email_required', 'An email address is needed for paid orders.');
    // Free tickets are tied to an account so they can't be claimed anonymously in bulk.
    if (price.total === 0 && input.type === 'ticket' && !caller) {
      throw new ApiError(401, 'not_signed_in', 'Please sign in to claim free tickets.');
    }

    const [row] = await tx.insert(s.orders).values({
      reference: newReference(input.type),
      kind: input.type,
      userId: caller?.id ?? null,
      eventId: event.id,
      buyerName: input.buyerName || caller?.name || null,
      buyerEmail,
      buyerPhone: input.buyerPhone?.replace(/[\s-]/g, '') || caller?.phone || null,
      items,
      subtotalPesewas: price.subtotal,
      feePesewas: price.fee,
      totalPesewas: price.total,
      payoutPesewas: price.payout,
    }).returning();
    return row;
  });

  if (order.totalPesewas === 0) {
    const result = await finalizeOrder(deps, order.reference);
    return { ...summary(order, result), status: 'paid' };
  }
  return summary(order);
}

/**
 * A USSD vote: same pricing and checks as the web, keyed to the USSD session so a gateway retry
 * of the last step finds the same order instead of charging twice. Returns `created: false`
 * for a repeat.
 */
export async function createUssdVoteOrder(deps: OrderDeps, input: { eventId: string; nomineeId: string; qty: number; phone: string; sessionId: string }) {
  if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > MAX_VOTES_PER_ORDER) throw new ApiError(422, 'invalid_qty', 'Enter a number of votes between 1 and 10000.');
  const reference = `vote-${createHash('sha256').update(`ussd:${input.sessionId}`).digest('hex').slice(0, 24)}`;
  return asSystem(deps.db, async (tx) => {
    const [existing] = await tx.select().from(s.orders).where(eq(s.orders.reference, reference)).limit(1);
    if (existing) return { order: summary(existing), created: false };
    const [event] = await tx.select().from(s.events).where(eq(s.events.id, input.eventId)).limit(1);
    if (!event || event.status !== 'published') throw new ApiError(422, 'not_on_sale', 'This event is not open for voting.');
    assertVotingOpen(event, new Date());
    if (event.votePricePesewas <= 0) throw new ApiError(422, 'voting_not_priced', 'Voting for this event has no price set yet.');
    const [nominee] = await tx.select({ id: s.nominees.id, categoryId: s.nominees.categoryId }).from(s.nominees)
      .where(and(eq(s.nominees.id, input.nomineeId), eq(s.nominees.eventId, event.id))).limit(1);
    if (!nominee) throw notFound('Nominee');
    const fees = await loadFees(tx);
    const price = priceOrder(event.votePricePesewas, input.qty, fees.voteFeePercent, event.feeMode === 'organizer');
    const [row] = await tx.insert(s.orders).values({
      reference,
      kind: 'vote',
      eventId: event.id,
      buyerPhone: input.phone,
      items: { categoryId: nominee.categoryId, nomineeId: nominee.id, qty: input.qty } satisfies VoteItems,
      subtotalPesewas: price.subtotal,
      feePesewas: price.fee,
      totalPesewas: price.total,
      payoutPesewas: price.payout,
      channel: 'ussd',
    }).returning();
    return { order: summary(row), created: true };
  });
}

/** Marks an order that never got paid (e.g. the MoMo prompt couldn't be sent). */
export async function failPendingOrder(deps: OrderDeps, reference: string, reason: string) {
  await asSystem(deps.db, (tx) => tx.update(s.orders)
    .set({ status: 'failed', providerData: { failReason: reason } })
    .where(and(eq(s.orders.reference, reference), eq(s.orders.status, 'pending'))));
}

function assertVotingOpen(event: s.EventRow, now: Date) {
  if (!event.votingEnabled) throw new ApiError(422, 'voting_closed', 'Voting is not open for this event.');
  const end = event.votingEndsAt ?? endOfDay(isoDate(event.startsAt));
  if (end && now > end) throw new ApiError(422, 'voting_closed', 'Voting has ended.');
}

// ---------------------------------------------------------------------------
// Finalize
// ---------------------------------------------------------------------------
async function resultOf(tx: Tx, order: s.OrderRow): Promise<OrderResult> {
  if (order.kind === 'listing') return { type: 'listing', listingId: order.listingId ?? undefined };
  if (order.kind === 'vote') return { type: 'vote', votes: (order.items as VoteItems).qty };
  const rows = await tx.select({ code: s.tickets.code, holderName: s.tickets.holderName, tierName: s.ticketTiers.name })
    .from(s.tickets).innerJoin(s.ticketTiers, eq(s.ticketTiers.id, s.tickets.tierId))
    .where(eq(s.tickets.orderId, order.id)).orderBy(s.tickets.createdAt, s.tickets.code);
  return { type: 'ticket', tickets: rows.map((r) => ({ code: r.code, tierName: r.tierName, attendeeName: r.holderName })) };
}

async function issue(tx: Tx, order: s.OrderRow): Promise<void> {
  if (order.kind === 'ticket') {
    const items = order.items as TicketItems;
    const [tier] = await tx.update(s.ticketTiers)
      .set({ sold: sql`${s.ticketTiers.sold} + ${items.qty}` })
      .where(and(eq(s.ticketTiers.id, items.tierId), eq(s.ticketTiers.eventId, order.eventId!), sql`${s.ticketTiers.sold} + ${items.qty} <= ${s.ticketTiers.quantity}`))
      .returning();
    if (!tier) throw new ApiError(409, 'sold_out', 'These tickets sold out while you were paying');
    await tx.insert(s.tickets).values(Array.from({ length: items.qty }, (_, i) => ({
      code: newTicketCode(),
      orderId: order.id,
      eventId: order.eventId!,
      tierId: tier.id,
      userId: order.userId,
      holderName: items.attendeeNames[i] || order.buyerName || 'Guest',
      holderEmail: order.buyerEmail,
      holderPhone: order.buyerPhone,
    })));
    return;
  }
  if (order.kind === 'vote') {
    const items = order.items as VoteItems;
    const [event] = await tx.select().from(s.events).where(eq(s.events.id, order.eventId!)).limit(1);
    if (!event) throw notFound('Event');
    assertVotingOpen(event, new Date());
    const [nominee] = await tx.update(s.nominees)
      .set({ voteCount: sql`${s.nominees.voteCount} + ${items.qty}` })
      .where(and(eq(s.nominees.id, items.nomineeId), eq(s.nominees.eventId, event.id)))
      .returning({ id: s.nominees.id });
    if (!nominee) throw notFound('Nominee');
    await tx.insert(s.votes).values({
      orderId: order.id, eventId: event.id, nomineeId: nominee.id, userId: order.userId, quantity: items.qty, channel: order.channel,
      voterPhone: order.buyerPhone,
    });
    return;
  }
  if (order.kind === 'listing') {
    // The listing fee is paid once; a second paid order for the same listing gets refunded.
    const [listing] = await tx.select({ id: s.marketplaceListings.id, paid: s.marketplaceListings.paid })
      .from(s.marketplaceListings)
      .where(and(eq(s.marketplaceListings.id, order.listingId!), eq(s.marketplaceListings.ownerId, order.userId!)))
      .for('update').limit(1);
    if (!listing) throw notFound('Listing');
    if (listing.paid) throw new ApiError(409, 'already_paid', 'The fee for this listing was already paid');
    await tx.update(s.marketplaceListings)
      .set({ paid: true, status: 'pending_review', submittedAt: new Date(), rejectionReason: null })
      .where(eq(s.marketplaceListings.id, listing.id));
    return;
  }
  throw new ApiError(422, 'unsupported', 'This kind of order is not supported yet.');
}

export async function finalizeOrder(deps: OrderDeps, reference: string, verified?: VerifiedPayment): Promise<OrderResult> {
  if (!isOrderReference(reference)) throw notFound('Order');
  const [order] = await asSystem(deps.db, (tx) => tx.select().from(s.orders).where(eq(s.orders.reference, reference)).limit(1));
  if (!order) throw notFound('Order');
  if (order.status === 'paid') return asSystem(deps.db, (tx) => resultOf(tx, order));
  if (order.status === 'needs_refund') {
    throw new ApiError(409, 'needs_refund', `This payment couldn't be turned into an order and has been flagged for a refund. Contact support with reference ${reference}.`);
  }

  // Never call Paystack inside a transaction.
  let payment: VerifiedPayment | null = null;
  if (order.totalPesewas > 0) {
    payment = verified ?? (await deps.payments.verify(reference));
    if (payment.reference !== reference) throw new ApiError(402, 'payment_mismatch', 'That payment belongs to a different order.');
    if (payment.currency !== 'GHS' || payment.amount < order.totalPesewas) {
      await flagForRefund(deps, order.id, `Paid ${payment.amount} ${payment.currency}, expected ${order.totalPesewas} GHS`);
      throw new ApiError(422, 'underpaid', 'The amount paid does not match the order total. Please contact support.');
    }
  }

  let issuedNow = false;
  let result: OrderResult;
  try {
    result = await asSystem(deps.db, async (tx) => {
      const [locked] = await tx.select().from(s.orders).where(eq(s.orders.id, order.id)).for('update').limit(1);
      if (locked.status === 'paid') return resultOf(tx, locked); // the other caller won the race
      if (locked.status !== 'pending') throw new ApiError(409, 'invalid_state', 'This order can no longer be completed.');
      await issue(tx, locked);
      await tx.update(s.orders).set({
        status: 'paid',
        paidAt: new Date(),
        providerData: payment ? { amount: payment.amount, currency: payment.currency } : null,
      }).where(eq(s.orders.id, locked.id));
      issuedNow = true;
      return resultOf(tx, locked);
    });
  } catch (err) {
    if (order.totalPesewas > 0 && err instanceof ApiError && [404, 409, 422].includes(err.status) && err.code !== 'invalid_state') {
      await flagForRefund(deps, order.id, err.message);
      logger.error('Order paid but not fulfilled; flagged for refund', { reference, reason: err.message });
      throw new ApiError(409, 'needs_refund', `${err.message}. Your payment has been flagged for a refund — contact support with reference ${reference}.`);
    }
    throw err;
  }

  if (issuedNow && order.kind === 'ticket' && order.buyerEmail) {
    emailTickets(deps, order.buyerEmail, (result.tickets ?? []).map((t) => t.code))
      .catch((err) => logger.warn('Ticket email failed', { reference, error: (err as Error).message }));
  }
  return result;
}

async function flagForRefund(deps: OrderDeps, orderId: string, reason: string) {
  await asSystem(deps.db, (tx) => tx.update(s.orders)
    .set({ status: 'needs_refund', providerData: sql`coalesce(${s.orders.providerData}, '{}'::jsonb) || ${JSON.stringify({ refundReason: reason })}::jsonb` })
    .where(and(eq(s.orders.id, orderId), eq(s.orders.status, 'pending'))));
}

/** Order status by reference (the reference is unguessable, so holding it is enough). */
export async function getOrder(deps: OrderDeps, reference: string): Promise<OrderSummary> {
  if (!isOrderReference(reference)) throw notFound('Order');
  return asSystem(deps.db, async (tx) => {
    const [order] = await tx.select().from(s.orders).where(eq(s.orders.reference, reference)).limit(1);
    if (!order) throw notFound('Order');
    return summary(order, order.status === 'paid' ? await resultOf(tx, order) : undefined);
  });
}
