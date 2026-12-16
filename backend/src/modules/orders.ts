import { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpError, getOptionalCaller } from './auth';
import {
  endOfDay,
  issueTicketsInTxn,
  applyVoteInTxn,
  loadPublishedEvent,
  sendError,
  MAX_TICKETS_PER_ORDER,
  MAX_VOTES_PER_ORDER,
} from './events';
import { verifyPaystackPayment, VerifiedPayment } from './paystack';
import { emailTickets } from './tickets';
import { logger } from '../lib/logger';

/**
 * Orders make payments reliable: the server prices the order and stores it as `pending` *before*
 * the customer pays, then `finalizeOrder` issues the tickets/votes once Paystack confirms the
 * charge. Both the browser callback and the Paystack webhook call `finalizeOrder`, so a customer
 * who pays and then closes the tab still gets their tickets, and a duplicate call never issues
 * twice (the order status is re-checked inside the transaction).
 *
 * Order lifecycle: pending → paid | needs_refund
 */

export type OrderStatus = 'pending' | 'paid' | 'needs_refund';

export interface OrderResult {
  type: 'ticket' | 'vote' | 'listing';
  ticketIds?: string[];
  voteId?: string;
  listingId?: string;
}

export interface OrderDoc {
  reference: string;
  type: 'ticket' | 'vote' | 'listing';
  status: OrderStatus;
  /** Empty for marketplace listing fees. */
  eventId: string;
  listingId?: string;
  tierId?: string;
  categoryId?: string;
  nomineeId?: string;
  qty: number;
  attendeeNames?: string[];
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  userId: string | null;
  voterId?: string;
  unitPrice: number;
  subtotal: number;
  fee: number;
  total: number;
  currency: 'GHS';
  createdAt: number;
  paidAt?: number;
  result?: OrderResult;
  refundReason?: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Pure pricing rule shared with the frontend: fee on top of the subtotal unless the organizer absorbs it. */
export const priceOrder = (unitPrice: number, qty: number, feePercent: number, absorbed: boolean) => {
  const subtotal = round2(Math.max(0, unitPrice) * qty);
  const fee = absorbed ? 0 : round2(subtotal * (Math.max(0, feePercent) / 100));
  return { subtotal, fee, total: round2(subtotal + fee) };
};

const pct = (value: unknown, fallback: number) => {
  const n = Number(value);
  return value !== undefined && value !== null && value !== '' && Number.isFinite(n) ? n : fallback;
};

/** Platform fees as configured by admins (platformSettings/finance), with the same defaults as the UI. */
/** One-time fee (GH₵) a vendor pays to submit a marketplace listing, until an admin changes it. */
export const DEFAULT_VENDOR_LISTING_FEE = 50;

const loadFees = async () => {
  const data = (await getFirestore().collection('platformSettings').doc('finance').get()).data() || {};
  return {
    ticketFeePercent: pct(data.deductionFeePercent, 2.5),
    voteFeePercent: pct(data.voteFeePercent ?? data.deductionFeePercent, 10),
    vendorListingFee: Math.max(0, pct(data.vendorListingFee, DEFAULT_VENDOR_LISTING_FEE)),
  };
};

const REFERENCE_PREFIX = { ticket: 'tkt', vote: 'vote', listing: 'lst' } as const;
const newReference = (type: keyof typeof REFERENCE_PREFIX) => `${REFERENCE_PREFIX[type]}-${randomBytes(12).toString('hex')}`;

/**
 * POST /api/orders — prices and stores a pending order. Free orders are completed immediately.
 * Responds 201 with the Paystack reference and the exact amount to charge.
 */
export const createOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    const caller = await getOptionalCaller(req);
    const body = req.body as {
      type: 'ticket' | 'vote';
      eventId: string;
      qty: number;
      tierId?: string;
      attendeeNames?: string[];
      categoryId?: string;
      nomineeId?: string;
      voterId?: string;
      buyerName?: string;
      buyerEmail?: string;
      buyerPhone?: string;
    };

    if ((body as { type: string }).type === 'listing') {
      await createListingOrder(req, res, caller);
      return;
    }

    const event = await loadPublishedEvent(body.eventId);
    const fees = await loadFees();
    const absorbed = event.feeBearer === 'organizer';
    let unitPrice: number;
    let feePercent: number;

    if (body.type === 'ticket') {
      if (body.qty > MAX_TICKETS_PER_ORDER) throw new HttpError(422, `You can buy at most ${MAX_TICKETS_PER_ORDER} tickets per order`);
      const eventEnd = endOfDay(event.date);
      if (eventEnd !== null && Date.now() > eventEnd) throw new HttpError(422, 'This event has already taken place');
      const tier = (event.ticketTiers || []).find((x: any) => x.id === body.tierId);
      if (!tier) throw new HttpError(404, 'Ticket type not found');
      // Early, friendly check only — the authoritative check happens again when tickets are issued.
      if ((tier.sold || 0) + body.qty > (tier.quantity || 0)) throw new HttpError(409, 'Not enough tickets remaining');
      unitPrice = Number(tier.price) || 0;
      feePercent = fees.ticketFeePercent;
    } else {
      if (body.qty > MAX_VOTES_PER_ORDER) throw new HttpError(422, 'Too many votes in one order');
      const votingEnd = endOfDay(event.votingEndDate || event.date);
      if (votingEnd !== null && Date.now() > votingEnd) throw new HttpError(422, 'Voting has ended');
      const category = (event.votingCategories || []).find((c: any) => c.id === body.categoryId);
      if (!category?.nominees?.some((n: any) => n.id === body.nomineeId)) throw new HttpError(404, 'Nominee not found');
      unitPrice = Number(event.votePrice) || 0;
      feePercent = fees.voteFeePercent;
    }

    const { subtotal, fee, total } = priceOrder(unitPrice, body.qty, feePercent, absorbed);
    const buyerEmail = (body.buyerEmail || caller?.email || '').trim().toLowerCase();

    if (total > 0 && !buyerEmail) throw new HttpError(422, 'An email address is required for paid orders');
    // Free tickets are tied to an account so they can't be claimed anonymously in bulk.
    if (total === 0 && body.type === 'ticket' && !caller) throw new HttpError(401, 'Please sign in to claim free tickets');

    const reference = newReference(body.type);
    const order: OrderDoc = {
      reference,
      type: body.type,
      status: 'pending',
      eventId: body.eventId,
      ...(body.type === 'ticket'
        ? { tierId: body.tierId, attendeeNames: (body.attendeeNames || []).slice(0, 500) }
        : { categoryId: body.categoryId, nomineeId: body.nomineeId, voterId: caller?.uid || body.voterId || 'anonymous' }),
      qty: body.qty,
      buyerName: (body.buyerName || '').slice(0, 200),
      buyerEmail,
      buyerPhone: (body.buyerPhone || '').replace(/[\s-]/g, '').slice(0, 20),
      userId: caller?.uid || null,
      unitPrice,
      subtotal,
      fee,
      total,
      currency: 'GHS',
      createdAt: Date.now(),
    };
    await getFirestore().collection('orders').doc(reference).set(order);

    if (total === 0) {
      const result = await finalizeOrder(reference);
      res.status(201).location(`/api/orders/${reference}`).json({ reference, status: 'paid', subtotal, fee, total, currency: 'GHS', result });
      return;
    }

    res.status(201).location(`/api/orders/${reference}`).json({ reference, status: 'pending', subtotal, fee, total, currency: 'GHS', email: buyerEmail });
  } catch (error) {
    sendError(res, error, 'Could not create the order');
  }
};

/**
 * Issues what the order paid for, exactly once. Safe to call any number of times, from the
 * browser and the webhook concurrently. Pass `payment` when it was already verified (webhook).
 */
export const finalizeOrder = async (reference: string, payment?: VerifiedPayment): Promise<OrderResult> => {
  const db = getFirestore();
  const orderRef = db.collection('orders').doc(reference);

  const snap = await orderRef.get();
  if (!snap.exists) throw new HttpError(404, 'Order not found');
  const order = snap.data() as OrderDoc;
  if (order.status === 'paid' && order.result) return order.result;
  if (order.status === 'needs_refund') {
    throw new HttpError(409, 'This payment could not be turned into an order and has been flagged for a refund. Please contact support.');
  }

  // Verify with Paystack *before* opening the transaction — no network calls inside a transaction.
  if (order.total > 0) {
    const verified = payment ?? (await verifyPaystackPayment(reference));
    if (verified.currency !== 'GHS') throw new HttpError(422, 'Unexpected payment currency');
    if (verified.amount < Math.round(order.total * 100)) {
      await orderRef.update({ status: 'needs_refund', refundReason: `Underpaid: received ${verified.amount} pesewas` });
      throw new HttpError(422, 'The amount paid does not match the order total. Please contact support.');
    }
  }

  let issuedNow = false;
  let result: OrderResult;
  try {
    result = await db.runTransaction(async (t) => {
      const fresh = (await t.get(orderRef)).data() as OrderDoc;
      if (fresh.status === 'paid' && fresh.result) return fresh.result; // the other caller won the race
      const paymentRef = db.collection('payments').doc(reference);
      if (order.total > 0 && (await t.get(paymentRef)).exists) {
        throw new HttpError(409, 'This payment has already been used');
      }

      let issued: OrderResult;
      if (fresh.type === 'listing') {
        const listingRef = db.collection('marketplace').doc(fresh.listingId!);
        const listingSnap = await t.get(listingRef);
        if (!listingSnap.exists) throw new HttpError(404, 'This listing no longer exists');
        // Paid once, forever: submitted for review; later rejections can be fixed and resubmitted free.
        t.update(listingRef, {
          paid: true,
          paymentReference: fresh.total > 0 ? reference : null,
          paidAt: Date.now(),
          status: 'pending_review',
          submittedAt: Date.now(),
          rejectionReason: null,
        });
        issued = { type: 'listing', listingId: fresh.listingId };
      } else if (fresh.type === 'ticket') {
        const { ticketIds } = await issueTicketsInTxn(t, {
          eventId: fresh.eventId,
          tierId: fresh.tierId!,
          qty: fresh.qty,
          attendeeNames: fresh.attendeeNames,
          buyerName: fresh.buyerName,
          buyerEmail: fresh.buyerEmail,
          buyerPhone: fresh.buyerPhone,
          userId: fresh.userId,
          reference: fresh.total > 0 ? reference : null,
        });
        issued = { type: 'ticket', ticketIds };
      } else {
        const { voteId } = await applyVoteInTxn(t, {
          eventId: fresh.eventId,
          categoryId: fresh.categoryId!,
          nomineeId: fresh.nomineeId!,
          qty: fresh.qty,
          voterId: fresh.voterId || 'anonymous',
          reference: fresh.total > 0 ? reference : undefined,
          subtotal: fresh.subtotal,
          source: 'WEB',
        });
        issued = { type: 'vote', voteId };
      }

      t.update(orderRef, { status: 'paid', paidAt: Date.now(), result: issued });
      if (fresh.total > 0) {
        t.set(paymentRef, { reference, type: fresh.type, orderReference: reference, eventId: fresh.eventId, total: fresh.total, createdAt: Date.now() });
      }
      issuedNow = true;
      return issued;
    });
  } catch (error) {
    // Paid, but the event sold out / voting closed between paying and issuing: flag for a refund
    // so the money is never silently kept without an order.
    if (order.total > 0 && error instanceof HttpError && (error.status === 409 || error.status === 400 || error.status === 404)
        && error.message !== 'This payment has already been used') {
      await orderRef.update({ status: 'needs_refund', refundReason: error.message });
      logger.error(`Order ${reference} paid but not issued (${error.message}); flagged for refund`);
      throw new HttpError(409, `${error.message}. Your payment has been flagged for a refund — please contact support with reference ${reference}.`);
    }
    throw error;
  }

  // Best effort, after the commit, and only by the caller that actually issued the tickets.
  if (issuedNow && result.type === 'ticket' && order.buyerEmail && result.ticketIds?.length) {
    const tickets = result.ticketIds.map((id) => ({ id, eventId: order.eventId, tierId: order.tierId, customerEmail: order.buyerEmail }));
    emailTickets(order.buyerEmail, tickets).catch((err) => logger.warn(`Ticket email for order ${reference} failed:`, err?.message));
  }
  return result;
};

/** POST /api/orders/:reference/complete — called by the browser after Paystack's success callback. */
export const completeOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    const reference = String(req.params.reference || '');
    if (!isOrderReference(reference)) throw new HttpError(404, 'Order not found');
    const result = await finalizeOrder(reference);
    res.status(200).json({ reference, status: 'paid', result });
  } catch (error) {
    sendError(res, error, 'Could not complete the order');
  }
};

/** True for references created by createOrder (used by the webhook to route events). */
export const isOrderReference = (reference: string) => /^(tkt|vote|lst)-[a-f0-9]{24}$/.test(reference);

/**
 * Listing fee orders: only the listing's owner can pay, only once per listing. A zero fee
 * (set by an admin) submits the listing for review straight away.
 */
const createListingOrder = async (req: Request, res: Response, caller: Awaited<ReturnType<typeof getOptionalCaller>>) => {
  if (!caller) throw new HttpError(401, 'Please sign in to submit a listing');
  const { listingId } = req.body as { listingId: string };

  const snap = await getFirestore().collection('marketplace').doc(listingId).get();
  if (!snap.exists) throw new HttpError(404, 'Listing not found');
  const listing = snap.data() as { ownerId?: string; paid?: boolean; status?: string; email?: string; businessName?: string };
  if (listing.ownerId !== caller.uid) throw new HttpError(403, 'You can only pay for your own listings');
  if (listing.paid) throw new HttpError(409, 'This listing is already paid for — just submit it for review');

  const { vendorListingFee } = await loadFees();
  const total = round2(vendorListingFee);
  const buyerEmail = (listing.email || caller.email || '').toLowerCase();
  if (total > 0 && !buyerEmail) throw new HttpError(422, 'Add a contact email to your listing first');

  const reference = newReference('listing');
  const order: OrderDoc = {
    reference,
    type: 'listing',
    status: 'pending',
    eventId: '',
    listingId,
    qty: 1,
    buyerName: listing.businessName || '',
    buyerEmail,
    buyerPhone: '',
    userId: caller.uid,
    unitPrice: total,
    subtotal: total,
    fee: 0,
    total,
    currency: 'GHS',
    createdAt: Date.now(),
  };
  await getFirestore().collection('orders').doc(reference).set(order);

  if (total === 0) {
    const result = await finalizeOrder(reference);
    res.status(201).location(`/api/orders/${reference}`).json({ reference, status: 'paid', subtotal: 0, fee: 0, total: 0, currency: 'GHS', result });
    return;
  }
  res.status(201).location(`/api/orders/${reference}`).json({ reference, status: 'pending', subtotal: total, fee: 0, total, currency: 'GHS', email: buyerEmail });
};
