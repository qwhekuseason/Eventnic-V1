import { Request, Response } from 'express';
import { getFirestore, Transaction } from 'firebase-admin/firestore';
import { randomBytes } from 'crypto';
import { HttpError, getOptionalCaller, requireCaller, getCallerRole, assertCanManageEvent } from './auth';
import { verifyPaystackPayment, assertPaymentCovers } from './paystack';
import { emailTickets } from './tickets';
import { logger } from '../lib/logger';

const uid = () => randomBytes(16).toString('hex');
const slugify = (text: string) => text.toLowerCase().replace(/[\s\W-]+/g, '-').replace(/^-+|-+$/g, '');

export const createEvent = async (req: Request, res: Response): Promise<void> => {
  try {
    const caller = await requireCaller(req);
    const role = await getCallerRole(caller.uid);
    if (role !== 'ORGANIZER' && role !== 'ADMIN') {
      res.status(403).json({ error: 'Only organizers can create events' });
      return;
    }

    const { data, organizerName, votePrice } = req.body;
    if (!data || !organizerName) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }

    // Organizers always own what they create and must go through moderation; only admins may override.
    const isAdmin = role === 'ADMIN';
    const organizerEmail = isAdmin && req.body.organizerEmail ? req.body.organizerEmail : caller.email;
    const status = req.body.status === 'draft' ? 'draft' : isAdmin ? req.body.status : 'pending';
    if (!organizerEmail) {
      res.status(400).json({ error: 'Your account has no email address' });
      return;
    }

    const newId = uid();
    const db = getFirestore();
    
    const record = {
      ...data,
      id: newId,
      slug: slugify(data.title || 'untitled-event') + '-' + newId.slice(0, 4),
      organizerEmail,
      organizerName,
      votePrice,
      status,
      createdAt: Date.now(),
      votingEndDate: data.votingEndDate,
      ticketTiers: data.ticketTiers.map((t: any) => ({ ...t, sold: 0 })),
      votingCategories: data.votingCategories.map((c: any) => ({
        ...c,
        nominees: c.nominees.map((n: any) => ({ ...n, votes: 0 })),
      })),
    };

    await db.collection('events').doc(newId).set(record);
    res.status(201).json({ success: true, record });
  } catch (error) {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    logger.error('Error creating event:', error);
    res.status(500).json({ error: 'Failed to create event' });
  }
};

export const MAX_TICKETS_PER_ORDER = 50;
export const MAX_VOTES_PER_ORDER = 10000;

export const sendError = (res: Response, error: any, fallback: string) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  // Unexpected errors are logged in full but never echoed to the client.
  logger.error(fallback, error);
  res.status(500).json({ error: `${fallback}. Please try again.` });
};

/** End of a YYYY-MM-DD day in Ghana time (UTC+0, no DST), or null when unset/invalid. */
export const endOfDay = (date?: string): number | null => {
  if (!date) return null;
  const t = Date.parse(`${date}T23:59:59.999Z`);
  return Number.isNaN(t) ? null : t;
};

export const loadPublishedEvent = async (eventId: string) => {
  const snap = await getFirestore().collection('events').doc(eventId).get();
  if (!snap.exists) throw new HttpError(404, 'Event not found');
  const event = snap.data() as any;
  if (event.status !== 'published') throw new HttpError(400, 'This event is not open for sales');
  return event;
};

export interface TicketIssue {
  eventId: string;
  tierId: string;
  qty: number;
  attendeeNames?: string[];
  buyerName?: string;
  buyerEmail?: string;
  buyerPhone?: string;
  userId: string | null;
  /** Used when no buyer email was given (signed-in buyer). */
  fallbackEmail?: string;
  reference: string | null;
}

/**
 * Issues tickets inside an open transaction: re-reads the tier, refuses to oversell, bumps
 * `sold` and writes one ticket per seat. Callers must do any of their own reads *before*
 * calling this (Firestore requires all reads before writes in a transaction).
 */
export const issueTicketsInTxn = async (t: Transaction, i: TicketIssue): Promise<{ ticketIds: string[] }> => {
  const db = getFirestore();
  const eventRef = db.collection('events').doc(i.eventId);
  const snap = await t.get(eventRef);
  if (!snap.exists) throw new HttpError(404, 'Event not found');
  const eventData = snap.data() as any;

  const tierIndex = (eventData.ticketTiers || []).findIndex((x: any) => x.id === i.tierId);
  if (tierIndex === -1) throw new HttpError(404, 'Ticket tier not found');
  const liveTier = eventData.ticketTiers[tierIndex];
  if (liveTier.sold + i.qty > liveTier.quantity) throw new HttpError(409, 'Not enough tickets remaining');

  eventData.ticketTiers[tierIndex].sold = liveTier.sold + i.qty;
  t.update(eventRef, { ticketTiers: eventData.ticketTiers });

  const ticketIds: string[] = [];
  for (let n = 0; n < i.qty; n++) {
    const ticketId = uid();
    ticketIds.push(ticketId);
    t.set(db.collection('tickets').doc(ticketId), {
      id: ticketId,
      eventId: i.eventId,
      tierId: i.tierId,
      userId: i.userId,
      attendeeName: (Array.isArray(i.attendeeNames) && i.attendeeNames[n]) || '',
      customerName: i.buyerName || '',
      customerEmail: (i.buyerEmail || i.fallbackEmail || '').toLowerCase(),
      attendeePhone: (i.buyerPhone || '').replace(/[\s-]/g, ''),
      paymentReference: i.reference,
      price: Number(liveTier.price) || 0,
      status: 'valid',
      createdAt: Date.now(),
    });
  }
  return { ticketIds };
};

export const purchaseTicket = async (req: Request, res: Response): Promise<void> => {
  try {
    const caller = await getOptionalCaller(req);
    const { eventId, tierId, qty, attendeeNames, reference, buyerName, buyerEmail, buyerPhone } = req.body;

    if (qty > MAX_TICKETS_PER_ORDER) throw new HttpError(400, `You can buy at most ${MAX_TICKETS_PER_ORDER} tickets per order`);

    const event = await loadPublishedEvent(eventId);
    const tier = (event.ticketTiers || []).find((t: any) => t.id === tierId);
    if (!tier) throw new HttpError(404, 'Ticket tier not found');
    const eventEnd = endOfDay(event.date);
    if (eventEnd !== null && Date.now() > eventEnd) throw new HttpError(400, 'This event has already taken place');

    const subtotal = (Number(tier.price) || 0) * qty;
    if (subtotal > 0) {
      if (!reference) throw new HttpError(402, 'Payment reference is required');
      const payment = await verifyPaystackPayment(reference);
      assertPaymentCovers(payment, eventId, subtotal);
    } else if (!caller) {
      throw new HttpError(401, 'Please sign in to claim free tickets');
    }

    const db = getFirestore();
    const paymentRef = reference ? db.collection('payments').doc(reference) : null;
    let ticketIds: string[] = [];

    await db.runTransaction(async (t) => {
      if (paymentRef && (await t.get(paymentRef)).exists) {
        throw new HttpError(409, 'This payment has already been used');
      }
      ({ ticketIds } = await issueTicketsInTxn(t, {
        eventId, tierId, qty, attendeeNames, buyerName, buyerEmail, buyerPhone,
        userId: caller?.uid || null,
        fallbackEmail: caller?.email || '',
        reference: reference || null,
      }));
      if (paymentRef) {
        t.set(paymentRef, { reference, type: 'ticket', eventId, tierId, qty, subtotal, ticketIds, createdAt: Date.now() });
      }
    });

    // Best effort: the purchase is already recorded, so a mail failure must not fail the request.
    const recipient = (buyerEmail || caller?.email || '').toLowerCase();
    if (recipient) {
      const tickets = ticketIds.map((id) => ({ id, eventId, tierId, attendeeName: '', customerEmail: recipient }));
      emailTickets(recipient, tickets).catch((err) => logger.warn('Ticket confirmation email failed:', err?.message));
    }

    res.status(200).json({ success: true, ticketIds });
  } catch (error: any) {
    sendError(res, error, 'Failed to purchase ticket');
  }
};

interface VoteInput {
  eventId: string;
  categoryId: string;
  nomineeId: string;
  qty: number;
  voterId: string;
  reference?: string;
  subtotal: number;
  source: 'WEB' | 'USSD';
  /** Reuse an existing (e.g. pending USSD) vote document instead of creating a new one. */
  voteId?: string;
}

/**
 * Records an already-paid (or free) vote: checks the deadline, bumps the nominee's count, writes
 * the vote, and marks the payment reference as used so it can never be counted twice.
 */
/**
 * Counts a vote inside an open transaction: checks the deadline, bumps the nominee's count and
 * writes the vote document. Callers do their own reads first (see issueTicketsInTxn).
 */
export const applyVoteInTxn = async (t: Transaction, v: VoteInput): Promise<{ voteId: string }> => {
  const db = getFirestore();
  const eventRef = db.collection('events').doc(v.eventId);
  const snap = await t.get(eventRef);
  if (!snap.exists) throw new HttpError(404, 'Event not found');
  const eventData = snap.data() as any;

  // Voting closes at the end of votingEndDate, or at the end of the event day if none is set.
  const votingEnd = endOfDay(eventData.votingEndDate || eventData.date);
  if (votingEnd !== null && Date.now() > votingEnd) throw new HttpError(400, 'Voting has ended');

  const catIndex = (eventData.votingCategories || []).findIndex((c: any) => c.id === v.categoryId);
  if (catIndex === -1) throw new HttpError(404, 'Category not found');
  const nomIndex = eventData.votingCategories[catIndex].nominees.findIndex((n: any) => n.id === v.nomineeId);
  if (nomIndex === -1) throw new HttpError(404, 'Nominee not found');

  eventData.votingCategories[catIndex].nominees[nomIndex].votes += v.qty;
  t.update(eventRef, { votingCategories: eventData.votingCategories });

  const voteId = v.voteId || uid();
  t.set(db.collection('votes').doc(voteId), {
    id: voteId,
    eventId: v.eventId,
    categoryId: v.categoryId,
    nomineeId: v.nomineeId,
    voterId: v.voterId,
    quantity: v.qty,
    amount: v.subtotal,
    paymentReference: v.reference || null,
    source: v.source,
    status: 'paid',
    createdAt: Date.now(),
  });
  return { voteId };
};

/**
 * Records an already-paid (or free) vote in its own transaction and marks the payment reference
 * as used so it can never be counted twice. Used by the legacy vote endpoint and USSD webhook.
 */
export const applyVote = async (v: VoteInput): Promise<void> => {
  const db = getFirestore();
  const paymentRef = v.reference ? db.collection('payments').doc(v.reference) : null;

  await db.runTransaction(async (t) => {
    if (paymentRef && (await t.get(paymentRef)).exists) {
      throw new HttpError(409, 'This payment has already been used');
    }
    const { voteId } = await applyVoteInTxn(t, v);
    if (paymentRef) {
      t.set(paymentRef, {
        reference: v.reference, type: 'vote', eventId: v.eventId, categoryId: v.categoryId,
        nomineeId: v.nomineeId, qty: v.qty, subtotal: v.subtotal, voteId, createdAt: Date.now(),
      });
    }
  });
};

export const castVote = async (req: Request, res: Response): Promise<void> => {
  try {
    const { eventId, categoryId, nomineeId, qty, voterId, reference } = req.body;

    if (qty > MAX_VOTES_PER_ORDER) throw new HttpError(400, 'Too many votes in one order');

    const event = await loadPublishedEvent(eventId);
    const subtotal = (Number(event.votePrice) || 0) * qty;
    if (subtotal > 0) {
      if (!reference) throw new HttpError(402, 'Payment reference is required');
      const payment = await verifyPaystackPayment(reference);
      assertPaymentCovers(payment, eventId, subtotal);
    }

    await applyVote({ eventId, categoryId, nomineeId, qty, voterId, reference, subtotal, source: 'WEB' });

    res.status(200).json({ success: true });
  } catch (error: any) {
    sendError(res, error, 'Failed to cast vote');
  }
};

/**
 * Lets an event's managers edit ticket tiers and voting categories without being able to touch
 * the counters: `sold` and `votes` always come from the server's copy, never from the request.
 */
export const updateEventStructure = async (req: Request, res: Response): Promise<void> => {
  try {
    const caller = await requireCaller(req);
    const eventId = String(req.params.id);
    await assertCanManageEvent(caller, eventId);

    const { ticketTiers, votingCategories } = req.body;
    const db = getFirestore();
    const eventRef = db.collection('events').doc(eventId);

    await db.runTransaction(async (t) => {
      const snap = await t.get(eventRef);
      if (!snap.exists) throw new HttpError(404, 'Event not found');
      const current = snap.data() as any;
      const patch: Record<string, unknown> = {};

      if (Array.isArray(ticketTiers)) {
        const soldById = new Map<string, number>((current.ticketTiers || []).map((tier: any) => [tier.id, tier.sold || 0]));
        patch.ticketTiers = ticketTiers.map((tier: any) => {
          const sold = soldById.get(tier.id) || 0;
          if (Number(tier.quantity) < sold) throw new HttpError(400, `"${tier.name}" cannot have fewer tickets than already sold (${sold})`);
          return { ...tier, sold };
        });
      }

      if (Array.isArray(votingCategories)) {
        const votesById = new Map<string, number>();
        for (const cat of current.votingCategories || []) {
          for (const nominee of cat.nominees || []) votesById.set(nominee.id, nominee.votes || 0);
        }
        patch.votingCategories = votingCategories.map((cat: any) => ({
          ...cat,
          nominees: (cat.nominees || []).map((n: any) => ({ ...n, votes: votesById.get(n.id) || 0 })),
        }));
      }

      if (Object.keys(patch).length) t.update(eventRef, patch);
    });

    res.status(200).json({ success: true });
  } catch (error: any) {
    sendError(res, error, 'Failed to update event');
  }
};

const MAX_NOMINEE_IMAGE_CHARS = 400_000; // ~300 KB image as a data URL

/**
 * POST /api/nominees/profile — a nominee updates their own public card (bio, photo, link)
 * on their event's voting page. Only the entry matching the nominee's name/email is touched.
 */
export const updateNomineeProfile = async (req: Request, res: Response): Promise<void> => {
  try {
    const caller = await requireCaller(req);
    const db = getFirestore();
    const userRef = db.collection('users').doc(caller.uid);
    const userSnap = await userRef.get();
    const profile = userSnap.data() as any;
    if (!userSnap.exists || profile?.role !== 'NOMINEE' || !profile.eventId) {
      throw new HttpError(403, 'Only nominees can edit a campaign profile');
    }

    const bio = typeof req.body.bio === 'string' ? req.body.bio.trim().slice(0, 1000) : undefined;
    const socialLink = typeof req.body.socialLink === 'string' ? req.body.socialLink.trim().slice(0, 300) : undefined;
    const imageUrl = typeof req.body.imageUrl === 'string' ? req.body.imageUrl : undefined;
    if (socialLink && !/^https?:\/\//i.test(socialLink)) throw new HttpError(400, 'Social link must start with http:// or https://');
    if (imageUrl && (!/^(data:image\/|https:\/\/)/.test(imageUrl) || imageUrl.length > MAX_NOMINEE_IMAGE_CHARS)) {
      throw new HttpError(400, 'Photo must be an image under 300 KB');
    }

    const patch: Record<string, string> = {};
    if (bio !== undefined) patch.description = bio;
    if (socialLink !== undefined) patch.socialLink = socialLink;
    if (imageUrl !== undefined) patch.imageUrl = imageUrl;

    const name = String(profile.name || '').trim().toLowerCase();
    const email = String(profile.email || caller.email || '').toLowerCase();
    const eventRef = db.collection('events').doc(profile.eventId);
    let matched = 0;

    await db.runTransaction(async (t) => {
      const snap = await t.get(eventRef);
      if (!snap.exists) throw new HttpError(404, 'Your event could not be found');
      const categories = ((snap.data() as any).votingCategories || []).map((cat: any) => ({
        ...cat,
        nominees: (cat.nominees || []).map((n: any) => {
          const isMe = (n.email && n.email.toLowerCase() === email) || String(n.name || '').trim().toLowerCase() === name;
          if (!isMe) return n;
          matched++;
          return { ...n, ...patch };
        }),
      }));
      if (matched) t.update(eventRef, { votingCategories: categories });
      t.update(userRef, { ...(bio !== undefined && { bio }), ...(socialLink !== undefined && { socialLink }), ...(imageUrl !== undefined && { imageUrl }) });
    });

    res.json({ success: true, updatedEntries: matched });
  } catch (error: any) {
    sendError(res, error, 'Failed to update profile');
  }
};
