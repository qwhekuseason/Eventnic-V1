/** HTTP routes for the Eventnic data API on Postgres (events, orders, tickets, voting, platform). */
import { createHmac, timingSafeEqual } from 'crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { logger } from '../lib/logger';
import { AuthError, type AuthDeps } from '../auth/service';
import { requireSameOrigin, sessionMiddleware } from '../auth/routes';
import { ApiError, asSystem, loadFees } from './common';
import * as admin from './admin';
import * as events from './events';
import * as marketplace from './marketplace';
import * as payouts from './payouts';
import * as site from './site';
import * as orders from './orders';
import * as tickets from './tickets';
import * as voting from './voting';

export interface DataRouterOptions {
  auth: AuthDeps;
  orders: orders.OrderDeps;
  secureCookies: boolean;
  isAllowedOrigin: (origin: string) => boolean;
  /** Paystack secret, for webhook signatures. */
  paystackSecret: string | null;
  /** USSD gateway: shared secret (?key=…), and whether a missing secret blocks requests. */
  ussd?: { secret: string | null; requireSecret: boolean; siteHost: string };
  /** Signed Cloudinary uploads; null switches photo uploads off. */
  cloudinary?: site.CloudinaryConfig | null;
  /** Live results; one hub per process. */
  results?: voting.ResultsHub;
  rateLimits?: boolean;
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new ApiError(422, 'invalid_input', issues[0]?.message ?? 'Some fields are missing or invalid.', { issues });
  }
  return parsed.data;
}

const handle = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof ApiError || err instanceof AuthError) {
      res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
      return;
    }
    next(err);
  }
};

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

export function createDataRouter(opts: DataRouterOptions): Router {
  const router = Router();
  const db = opts.auth.db;
  const limitsOn = opts.rateLimits !== false;
  const limiter = (windowMs: number, limit: number) =>
    limitsOn
      ? rateLimit({
          windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
          keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
          handler: (_req, res) => { res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.', code: 'rate_limited' }); },
        })
      : (_req: Request, _res: Response, next: NextFunction) => next();
  const lookupLimit = limiter(15 * 60_000, 10);
  const orderLimit = limiter(15 * 60_000, 30);
  const nominateLimit = limiter(60 * 60_000, 20);
  const streamLimit = limiter(60_000, 30);
  const ussdLimit = limiter(60_000, 120);
  const enquiryLimit = limiter(15 * 60_000, 5);
  const contactLimit = limiter(15 * 60_000, 5);
  const newsletterLimit = limiter(15 * 60_000, 10);
  const broadcastLimit = limiter(60 * 60_000, 10);
  const uploadLimit = limiter(60 * 60_000, 60);
  const moneyLimit = limiter(15 * 60_000, 10);
  const results = opts.results ?? new voting.ResultsHub(db);

  // USSD gateway callback (Africa's Talking): form-encoded, plain-text reply, no cookies.
  router.post('/ussd', ussdLimit, async (req, res) => {
    res.type('text/plain');
    const ussd = opts.ussd ?? { secret: null, requireSecret: false, siteHost: 'eventnic' };
    if ((ussd.requireSecret && !ussd.secret) || !voting.checkUssdKey(ussd.secret, req.query.key)) {
      res.status(403).send('END Not allowed.');
      return;
    }
    try {
      res.send(await voting.handleUssd({ ...opts.orders, secret: ussd.secret, siteHost: ussd.siteHost }, req.body ?? {}));
    } catch (err) {
      logger.error('USSD request failed', err as Error);
      res.send(err instanceof ApiError && err.status < 500 ? `END ${err.message}` : 'END Something went wrong. Please try again.');
    }
  });

  // The webhook comes from Paystack's servers: no cookies, no Origin, signed body instead.
  router.post('/webhooks/paystack', handle(async (req, res) => {
    if (!opts.paystackSecret) {
      logger.error('Paystack webhook received but PAYSTACK_SECRET_KEY is not set');
      res.status(500).json({ error: 'Not configured' });
      return;
    }
    const raw: Buffer = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const expected = createHmac('sha512', opts.paystackSecret).update(raw).digest('hex');
    const given = String(req.get('x-paystack-signature') ?? '');
    if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
      res.status(401).json({ error: 'Invalid signature' });
      return;
    }
    const event = req.body as { event?: string; data?: { reference?: string } };
    const reference = String(event.data?.reference ?? '');
    if (event.event === 'charge.success' && orders.isOrderReference(reference)) {
      try {
        // Re-verify with Paystack rather than trusting the webhook body's amount.
        await orders.finalizeOrder(opts.orders, reference);
      } catch (err) {
        if (err instanceof ApiError && err.status < 500 && err.status !== 503) {
          logger.warn('Webhook order not completed', { reference, reason: err.message }); // permanent: acknowledge
        } else {
          logger.error('Webhook order failed; asking Paystack to retry', err as Error, { reference });
          res.sendStatus(500);
          return;
        }
      }
    }
    res.sendStatus(200);
  }));

  // Only the paths this router owns; anything else (USSD, enquiries…) falls through untouched
  // to the routes that still live on Firestore until their phase moves them.
  const owned = ['/events', '/admin', '/orders', '/me', '/tickets', '/stats', '/fees', '/marketplace', '/contact', '/newsletter', '/uploads'];
  router.use(owned, requireSameOrigin(opts.isAllowedOrigin));
  router.use(owned, sessionMiddleware(opts.auth, opts.secureCookies));

  // Events -----------------------------------------------------------------
  router.get('/events', handle(async (req, res) => {
    res.json(await events.listPublicEvents(db, req.auth, {
      q: str(req.query.q)?.slice(0, 100),
      category: str(req.query.category)?.slice(0, 60),
      upcoming: req.query.upcoming === '1' || req.query.upcoming === 'true',
      cursor: str(req.query.cursor),
      limit: Number(req.query.limit) || undefined,
    }));
  }));

  router.get('/events/mine', handle(async (req, res) => {
    res.json({ events: await events.listMyEvents(db, req.auth) });
  }));

  router.get('/admin/events', handle(async (req, res) => {
    const status = z.enum(['draft', 'pending', 'published', 'rejected', 'ended']).optional().safeParse(str(req.query.status));
    if (!status.success) throw new ApiError(422, 'invalid_input', 'Unknown event status.');
    res.json({ events: await events.listEventsForAdmin(db, req.auth, status.data) });
  }));

  router.get('/events/:idOrSlug', handle(async (req, res) => {
    res.json(await events.getEvent(db, req.auth, String(req.params.idOrSlug).slice(0, 120)));
  }));

  router.post('/events', handle(async (req, res) => {
    const created = await events.createEvent(db, req.auth, parse(events.createEventInput, req.body));
    res.status(201).location(`/api/events/${created.id}`).json(created);
  }));

  router.patch('/events/:id', handle(async (req, res) => {
    res.json(await events.updateEvent(db, req.auth, String(req.params.id), parse(events.updateEventInput, req.body)));
  }));

  router.put('/events/:id/structure', handle(async (req, res) => {
    res.json(await events.saveStructure(db, req.auth, String(req.params.id), parse(events.structureInput, req.body)));
  }));

  router.post('/events/:id/submit', handle(async (req, res) => {
    res.json(await events.submitEvent(db, req.auth, String(req.params.id)));
  }));

  router.delete('/events/:id', handle(async (req, res) => {
    await events.deleteEvent(db, req.auth, String(req.params.id));
    res.status(204).end();
  }));

  router.post('/admin/events/:id/approve', handle(async (req, res) => {
    res.json(await events.moderateEvent(db, req.auth, String(req.params.id), 'approve'));
  }));

  router.post('/admin/events/:id/reject', handle(async (req, res) => {
    const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'Tell the organizer why.').max(1000) }), req.body);
    res.json(await events.moderateEvent(db, req.auth, String(req.params.id), 'reject', reason));
  }));

  router.post('/events/:id/managers', handle(async (req, res) => {
    res.status(201).json(await events.addManager(db, req.auth, String(req.params.id), parse(events.managerInput, req.body)));
  }));

  router.delete('/events/:id/managers/:managerId', handle(async (req, res) => {
    await events.removeManager(db, req.auth, String(req.params.id), String(req.params.managerId));
    res.status(204).end();
  }));

  // Organizer tools ----------------------------------------------------------
  router.post('/events/:id/check-in', handle(async (req, res) => {
    const { code } = parse(z.object({ code: z.string().trim().min(1).max(40) }), req.body);
    res.json(await tickets.checkIn(db, req.auth, String(req.params.id), code));
  }));

  router.get('/events/:id/attendees', handle(async (req, res) => {
    res.json(await tickets.listAttendees(db, req.auth, String(req.params.id), {
      q: str(req.query.q)?.slice(0, 100), cursor: str(req.query.cursor), limit: Number(req.query.limit) || undefined,
    }));
  }));

  router.get('/events/:id/analytics', handle(async (req, res) => {
    res.json(await tickets.eventAnalytics(db, req.auth, String(req.params.id)));
  }));

  // Voting and nominations ------------------------------------------------
  router.get('/events/:idOrSlug/results', handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await voting.eventResults(db, String(req.params.idOrSlug).slice(0, 120)));
  }));

  router.get('/events/:idOrSlug/results/stream', streamLimit, handle(async (req, res) => {
    await results.subscribe(String(req.params.idOrSlug).slice(0, 120), res);
  }));

  router.post('/events/:id/nominations', nominateLimit, handle(async (req, res) => {
    res.status(201).json(await voting.submitNomination(db, req.auth, String(req.params.id), parse(voting.nominationInput, req.body)));
  }));

  router.get('/events/:id/nominations', handle(async (req, res) => {
    const status = z.enum(['pending', 'accepted', 'rejected']).optional().safeParse(str(req.query.status));
    if (!status.success) throw new ApiError(422, 'invalid_input', 'Unknown nomination status.');
    res.json({ nominations: await voting.listNominations(db, req.auth, String(req.params.id), status.data) });
  }));

  router.post('/events/:id/nominations/:nominationId/:decision', handle(async (req, res) => {
    const decision = String(req.params.decision);
    if (decision !== 'accept' && decision !== 'reject') throw new ApiError(404, 'not_found', 'Not found.');
    res.json(await voting.decideNomination(db, req.auth, String(req.params.id), String(req.params.nominationId), decision));
  }));

  router.get('/me/nominees', handle(async (req, res) => {
    res.json({ nominees: await voting.myNominees(db, req.auth) });
  }));

  router.get('/me/votes', handle(async (req, res) => {
    res.json({ votes: await voting.myVotes(db, req.auth) });
  }));

  router.post('/me/nominees/claim', handle(async (req, res) => {
    res.json({ nominees: await voting.claimMyNominees(db, req.auth) });
  }));

  router.patch('/me/nominees/:id', handle(async (req, res) => {
    res.json(await voting.updateMyNominee(db, req.auth, String(req.params.id), parse(voting.nomineeProfileInput, req.body)));
  }));

  // Orders -----------------------------------------------------------------
  router.post('/orders', orderLimit, handle(async (req, res) => {
    const order = await orders.createOrder(opts.orders, req.auth, parse(orders.createOrderInput, req.body));
    res.status(201).location(`/api/orders/${order.reference}`).json(order);
  }));

  router.get('/orders/:reference', handle(async (req, res) => {
    res.json(await orders.getOrder(opts.orders, String(req.params.reference)));
  }));

  router.post('/orders/:reference/complete', handle(async (req, res) => {
    const reference = String(req.params.reference);
    const result = await orders.finalizeOrder(opts.orders, reference);
    res.json({ reference, status: 'paid', result });
  }));

  // Tickets ------------------------------------------------------------------
  router.get('/me/tickets', handle(async (req, res) => {
    res.json({ tickets: await tickets.myTickets(db, req.auth) });
  }));

  router.get('/tickets/:code', lookupLimit, handle(async (req, res) => {
    res.json(await tickets.ticketByCode(db, String(req.params.code)));
  }));

  router.post('/tickets/lookup', lookupLimit, handle(async (req, res) => {
    const { term } = parse(z.object({ term: z.string().max(200) }), req.body);
    res.json(await tickets.lookupTickets(opts.orders, term));
  }));

  router.post('/tickets/resend', lookupLimit, handle(async (req, res) => {
    const { code } = parse(z.object({ code: z.string().max(40) }), req.body);
    res.json(await tickets.resendTicket(opts.orders, code));
  }));

  // Public: the checkout and vote boxes show the same fee the server will charge.
  router.get('/fees', handle(async (_req, res) => {
    const fees = await asSystem(db, (tx) => loadFees(tx));
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ ticketFeePercent: fees.ticketFeePercent, voteFeePercent: fees.voteFeePercent, vendorListingFee: fees.vendorListingFeePesewas / 100 });
  }));

  router.get('/stats', handle(async (_req, res) => {
    res.json(await tickets.platformStats(db));
  }));

  // Account --------------------------------------------------------------------
  router.get('/me/profile', handle(async (req, res) => {
    res.json(await site.getProfile(db, req.auth));
  }));

  router.patch('/me/profile', handle(async (req, res) => {
    res.json(await site.updateProfile(db, req.auth, parse(site.profileInput, req.body)));
  }));

  router.post('/uploads/sign', uploadLimit, handle(async (req, res) => {
    const { purpose } = parse(site.uploadPurpose, req.body);
    res.set('Cache-Control', 'no-store');
    res.json(site.signUpload(opts.cloudinary ?? null, req.auth, purpose));
  }));

  // Organizer money ------------------------------------------------------------
  router.get('/me/payout', handle(async (req, res) => {
    res.json({ payout: await payouts.getPayoutMethod(db, req.auth) });
  }));

  router.put('/me/payout', moneyLimit, handle(async (req, res) => {
    res.json({ payout: await payouts.savePayoutMethod(db, req.auth, parse(payouts.payoutInput, req.body)) });
  }));

  router.get('/me/balance', handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await payouts.getBalance(db, req.auth));
  }));

  router.get('/me/withdrawals', handle(async (req, res) => {
    res.json({ withdrawals: await payouts.myWithdrawals(db, req.auth) });
  }));

  router.post('/me/withdrawals', moneyLimit, handle(async (req, res) => {
    res.status(201).json(await payouts.requestWithdrawal(db, req.auth, parse(payouts.withdrawalInput, req.body)));
  }));

  router.get('/me/revenue', handle(async (req, res) => {
    res.json(await payouts.revenueByDay(db, req.auth, { days: Number(req.query.days) || 7, eventId: str(req.query.eventId) }));
  }));

  router.get('/events/:id/broadcasts', handle(async (req, res) => {
    res.json({ broadcasts: await site.listBroadcasts(db, req.auth, String(req.params.id)) });
  }));

  router.post('/events/:id/broadcasts', broadcastLimit, handle(async (req, res) => {
    res.status(202).json(await site.sendBroadcast(opts.orders, req.auth, String(req.params.id), parse(site.broadcastInput, req.body)));
  }));

  // Marketplace ------------------------------------------------------------------
  router.get('/marketplace', handle(async (req, res) => {
    res.json(await marketplace.listApproved(db, {
      category: str(req.query.category)?.slice(0, 40), q: str(req.query.q)?.slice(0, 100), cursor: str(req.query.cursor), limit: Number(req.query.limit) || undefined,
    }));
  }));

  router.get('/marketplace/:id', handle(async (req, res) => {
    res.json(await marketplace.getListing(db, req.auth, String(req.params.id)));
  }));

  router.post('/marketplace/:id/enquiries', enquiryLimit, handle(async (req, res) => {
    res.status(201).json(await marketplace.sendEnquiry(opts.orders, String(req.params.id), parse(marketplace.enquiryInput, req.body)));
  }));

  router.get('/me/listings', handle(async (req, res) => {
    res.json({ listings: await marketplace.myListings(db, req.auth) });
  }));

  router.post('/me/listings', handle(async (req, res) => {
    const listing = await marketplace.createListing(db, req.auth, parse(marketplace.listingInput, req.body));
    res.status(201).location(`/api/marketplace/${listing.id}`).json(listing);
  }));

  router.patch('/me/listings/:id', handle(async (req, res) => {
    res.json(await marketplace.updateListing(db, req.auth, String(req.params.id), parse(marketplace.listingInput, req.body)));
  }));

  router.delete('/me/listings/:id', handle(async (req, res) => {
    await marketplace.deleteListing(db, req.auth, String(req.params.id));
    res.status(204).end();
  }));

  router.post('/me/listings/:id/submit', orderLimit, handle(async (req, res) => {
    res.json(await marketplace.submitListing(opts.orders, req.auth, String(req.params.id)));
  }));

  router.get('/me/enquiries', handle(async (req, res) => {
    res.json({ enquiries: await marketplace.myEnquiries(db, req.auth) });
  }));

  router.patch('/me/enquiries/:id', handle(async (req, res) => {
    const { status } = parse(z.object({ status: z.enum(['new', 'read', 'replied']) }).strict(), req.body);
    res.json(await marketplace.setEnquiryStatus(db, req.auth, String(req.params.id), status));
  }));

  // Contact and newsletter -------------------------------------------------------
  router.post('/contact', contactLimit, handle(async (req, res) => {
    res.status(201).json(await site.submitContact(db, parse(site.contactInput, req.body)));
  }));

  router.post('/newsletter', newsletterLimit, handle(async (req, res) => {
    const { email } = parse(site.newsletterInput, req.body);
    res.json(await site.subscribe(db, email));
  }));

  // Admin --------------------------------------------------------------------------
  router.get('/admin/overview', handle(async (req, res) => {
    res.json(await admin.overview(db, req.auth));
  }));

  router.get('/admin/users', handle(async (req, res) => {
    res.json(await admin.listUsers(db, req.auth, parse(admin.userFilter, req.query)));
  }));

  router.patch('/admin/users/:id', handle(async (req, res) => {
    res.json(await admin.updateUser(opts.orders, req.auth, String(req.params.id), parse(admin.userUpdateInput, req.body)));
  }));

  router.get('/admin/orders', handle(async (req, res) => {
    res.json(await admin.listOrders(db, req.auth, parse(admin.orderFilter, req.query)));
  }));

  router.get('/admin/settings/finance', handle(async (req, res) => {
    res.json(await admin.getFinance(db, req.auth));
  }));

  router.put('/admin/settings/finance', handle(async (req, res) => {
    res.json(await admin.saveFinance(db, req.auth, parse(admin.financeInput, req.body)));
  }));

  router.get('/admin/withdrawals', handle(async (req, res) => {
    const status = z.enum(['pending', 'approved', 'paid', 'rejected']).optional().safeParse(str(req.query.status));
    if (!status.success) throw new ApiError(422, 'invalid_input', 'Unknown withdrawal status.');
    res.json({ withdrawals: await payouts.listWithdrawals(db, req.auth, status.data) });
  }));

  router.post('/admin/withdrawals/:id/:action', handle(async (req, res) => {
    const action = String(req.params.action);
    if (action !== 'approve' && action !== 'reject' && action !== 'paid') throw new ApiError(404, 'not_found', 'Not found.');
    const { note } = parse(payouts.decisionInput, req.body);
    res.json(await payouts.decideWithdrawal(opts.orders, req.auth, String(req.params.id), action, note));
  }));

  router.get('/admin/listings', handle(async (req, res) => {
    const status = z.enum(['draft', 'pending_review', 'approved', 'rejected', 'archived']).safeParse(str(req.query.status) ?? 'pending_review');
    if (!status.success) throw new ApiError(422, 'invalid_input', 'Unknown listing status.');
    res.json({ listings: await marketplace.listForReview(db, req.auth, status.data) });
  }));

  router.post('/admin/listings/:id/:decision', handle(async (req, res) => {
    const decision = String(req.params.decision);
    if (decision !== 'approve' && decision !== 'reject') throw new ApiError(404, 'not_found', 'Not found.');
    const { reason } = parse(z.object({ reason: z.string().trim().max(1000).optional() }).strict(), req.body);
    if (decision === 'reject' && !reason) throw new ApiError(422, 'invalid_input', 'Tell the vendor what to change.');
    res.json(await marketplace.reviewListing(opts.orders, req.auth, String(req.params.id), decision, reason));
  }));

  router.get('/admin/messages', handle(async (req, res) => {
    res.json({ messages: await admin.listMessages(db, req.auth) });
  }));

  router.post('/admin/messages/read', handle(async (req, res) => {
    const { ids } = parse(z.object({ ids: z.array(z.string()).min(1).max(200) }).strict(), req.body);
    res.json(await admin.markMessagesRead(db, req.auth, ids));
  }));

  router.get('/admin/subscribers', handle(async (req, res) => {
    res.json({ subscribers: await admin.listSubscribers(db, req.auth) });
  }));

  return router;
}

/** Lets the JSON body parser accept image-carrying event payloads. */
export const eventBodyParser = express.json({ limit: '3mb' });
