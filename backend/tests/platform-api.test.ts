/**
 * Phase 5: payouts, marketplace, admin, contact/newsletter, broadcasts and uploads, over HTTP
 * against Postgres (PGlite) with the real migrations and RLS. Paystack and email are fakes.
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import path from 'path';
import { createHash } from 'crypto';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { withRequestDb, systemContext, type AppDatabase } from '../src/db/client';
import { createAuthRouter } from '../src/auth/routes';
import { createAdmin, type AuthDeps } from '../src/auth/service';
import { totpAt } from '../src/auth/crypto';
import type { Mailer, SmsSender } from '../src/auth/delivery';
import { createDataRouter } from '../src/pg/routes';
import { ApiError } from '../src/pg/common';
import type { PaymentGateway } from '../src/pg/orders';
import { ResultsHub } from '../src/pg/voting';

jest.setTimeout(180_000);

const ORIGIN = 'http://localhost:5173';
const CLOUD = { cloudName: 'eventnic-test', apiKey: '123456789', apiSecret: 'cloudinary-test-secret' };
const PHOTO = 'https://res.cloudinary.com/eventnic-test/image/upload/v1/eventnic/listing/abc/photo.jpg';
let client: PGlite;
let db: AppDatabase;
let app: express.Express;
let hub: ResultsHub;
const mails: Array<{ to: string; subject: string; text: string; html: string }> = [];
const paid = new Map<string, { amount: number; currency: string }>();

const mailer: Mailer = { async send(m) { mails.push(m); } };
const sms: SmsSender = { available: false, async send() { /* not used */ } };
const payments: PaymentGateway = {
  async verify(reference) {
    const p = paid.get(reference);
    if (!p) throw new ApiError(402, 'payment_not_verified', 'Payment could not be verified');
    return { reference, ...p };
  },
};

const cookieOf = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('eventnic_session='))!.split(';')[0];
const linkToken = (text: string) => decodeURIComponent(/token=([^\s&]+)/.exec(text)![1]);

const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string, cookie?: string, body?: object) => {
  let r = request(app)[method](url).set('Origin', ORIGIN);
  if (cookie) r = r.set('Cookie', cookie);
  return body ? r.send(body) : r;
};

async function account(email: string, role: 'ORGANIZER' | 'VOTER' | 'VENDOR', name = 'Test Person') {
  await call('post', '/api/auth/signup', undefined, { email, password: 'correct horse battery', name, role }).expect(202);
  const mail = [...mails].reverse().find((m) => m.to === email)!;
  return cookieOf(await call('post', '/api/auth/verify-email', undefined, { token: linkToken(mail.text) }).expect(200));
}

const system = <T>(fn: Parameters<typeof withRequestDb<T>>[2]) => withRequestDb(db, systemContext, fn);
const asRole = <T>(userId: string, role: string, fn: Parameters<typeof withRequestDb<T>>[2]) => withRequestDb(db, { userId, role } as never, fn);
const userId = async (email: string) => (await system((tx) => tx.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email))))[0].id;

async function payOrder(cookie: string | undefined, body: object) {
  const { body: order } = await call('post', '/api/orders', cookie, body).expect(201);
  paid.set(order.reference, { amount: Math.round(order.total * 100), currency: 'GHS' });
  await call('post', `/api/orders/${order.reference}/complete`).expect(200);
  return order;
}

let admin: string;
let orgA: string;
let orgB: string;
let vendor: string;
let vendor2: string;
let voter: string;
let eventId: string;
let tierId: string;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s }) as unknown as AppDatabase;
  await migrate(drizzle(client), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
  const authDeps: AuthDeps = { db, secret: 'test-secret-that-is-at-least-32-characters-long', appUrl: 'https://eventnic.test', mailer, sms, google: null };
  hub = new ResultsHub(db, { intervalMs: 1000, heartbeatMs: 60_000, maxClients: 5 });

  app = express();
  app.use(express.json({ limit: '3mb' }));
  app.use('/api/auth', createAuthRouter({ deps: authDeps, secureCookies: false, isAllowedOrigin: (o) => o === ORIGIN, rateLimits: false }));
  app.use('/api', createDataRouter({
    auth: authDeps,
    orders: { db, payments, mailer, appUrl: 'https://eventnic.test' },
    secureCookies: false,
    isAllowedOrigin: (o) => o === ORIGIN,
    paystackSecret: 'sk_test_fake',
    rateLimits: false,
    results: hub,
    cloudinary: CLOUD,
  }));

  await createAdmin(authDeps, 'chief@example.com', 'Admin', 'admin passphrase 123');
  admin = cookieOf(await call('post', '/api/auth/login', undefined, { email: 'chief@example.com', password: 'admin passphrase 123' }).expect(200));
  const { body } = await call('post', '/api/auth/2fa/setup', admin).expect(200);
  await call('post', '/api/auth/2fa/verify', admin, { code: totpAt(body.secret, Date.now()) }).expect(200);

  orgA = await account('orga@example.com', 'ORGANIZER', 'Org A');
  orgB = await account('orgb@example.com', 'ORGANIZER', 'Org B');
  vendor = await account('vendor@example.com', 'VENDOR', 'Vendor One');
  vendor2 = await account('vendor2@example.com', 'VENDOR', 'Vendor Two');
  voter = await account('voter@example.com', 'VOTER', 'Voter');

  // A published event with a GH₵ 100 ticket; Org A absorbs nothing (customer pays the fee).
  const created = await call('post', '/api/events', orgA, {
    title: '[TEST] Payout Concert', category: 'Music', location: 'Accra', description: 'Concert.', date: '2099-05-01', time: '19:00',
    status: 'pending', votingEnabled: false, ticketTiers: [{ id: 'tmp', name: 'Regular', price: 100, quantity: 50 }], votingCategories: [],
  }).expect(201);
  eventId = created.body.id;
  tierId = created.body.ticketTiers[0].id;
  await call('post', `/api/admin/events/${eventId}/approve`, admin).expect(200);
});

afterAll(async () => {
  hub?.closeAll();
  await client?.close();
});

// ---------------------------------------------------------------------------
describe('payout details', () => {
  it('is for organizers only and checks the number', async () => {
    expect((await call('put', '/api/me/payout', voter, { type: 'momo', momoProvider: 'MTN', accountNumber: '0241234567', accountName: 'Voter V' })).status).toBe(403);
    const bad = await call('put', '/api/me/payout', orgA, { type: 'momo', momoProvider: 'MTN', accountNumber: '12345', accountName: 'Org A' });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toMatch(/Ghana mobile/);
    const extra = await call('put', '/api/me/payout', orgA, { type: 'momo', momoProvider: 'MTN', accountNumber: '0241234567', accountName: 'Org A', balance: 1e6 });
    expect(extra.status).toBe(422);
  });

  it('saves and reads back', async () => {
    await call('put', '/api/me/payout', orgA, { type: 'momo', momoProvider: 'MTN', accountNumber: '024 123 4567', accountName: 'Org A Ltd' }).expect(200);
    const { body } = await call('get', '/api/me/payout', orgA).expect(200);
    expect(body.payout).toMatchObject({ type: 'momo', momoProvider: 'MTN', accountNumber: '0241234567', accountName: 'Org A Ltd' });
    expect((await call('get', '/api/me/payout', orgB).expect(200)).body.payout).toBeNull();
  });
});

describe('balance and withdrawals', () => {
  it('holds ticket money until the event is over', async () => {
    await payOrder(undefined, { type: 'ticket', eventId, tierId, qty: 2, buyerEmail: 'fan@example.com' });
    const { body } = await call('get', '/api/me/balance', orgA).expect(200);
    expect(body).toMatchObject({ earned: 200, onHold: 200, available: 0, inProgress: 0, withdrawn: 0 });
    expect(body.events).toEqual([expect.objectContaining({ eventId, earned: 200, onHold: 200 })]);
    expect(body.events[0].releasesAt).toBe('2099-05-02T00:00:00.000Z');
    const early = await call('post', '/api/me/withdrawals', orgA, { amount: 50 });
    expect(early.status).toBe(422);
    expect(early.body.code).toBe('insufficient_balance');
    expect((await call('get', '/api/me/balance', orgB).expect(200)).body.earned).toBe(0);
  });

  it('takes the fee out of the payout when the organizer absorbs it', async () => {
    const ev = await call('post', '/api/events', orgB, {
      title: '[TEST] Absorbed', category: 'Music', location: 'Accra', description: 'x', date: '2099-05-01', time: '19:00',
      status: 'pending', votingEnabled: false, feeBearer: 'organizer', ticketTiers: [{ id: 'tmp', name: 'Regular', price: 100, quantity: 5 }], votingCategories: [],
    }).expect(201);
    await call('post', `/api/admin/events/${ev.body.id}/approve`, admin).expect(200);
    const order = await payOrder(undefined, { type: 'ticket', eventId: ev.body.id, tierId: ev.body.ticketTiers[0].id, qty: 1, buyerEmail: 'fan2@example.com' });
    expect(order.total).toBe(100);
    expect((await call('get', '/api/me/balance', orgB).expect(200)).body.earned).toBe(97.5);
  });

  it('unlocks after the event and keeps requests within the balance', async () => {
    await system((tx) => tx.update(s.events).set({ startsAt: new Date('2020-01-01T19:00:00Z') }).where(eq(s.events.id, eventId)));
    expect((await call('get', '/api/me/balance', orgA).expect(200)).body).toMatchObject({ earned: 200, onHold: 0, available: 200 });

    expect((await call('post', '/api/me/withdrawals', orgA, { amount: 5 })).body.code).toBe('below_minimum');
    expect((await call('post', '/api/me/withdrawals', orgA, { amount: 200.01 })).body.code).toBe('insufficient_balance');
    expect((await call('post', '/api/me/withdrawals', orgA, { amount: 10.001 })).status).toBe(422);
    expect((await call('post', '/api/me/withdrawals', voter, { amount: 20 })).status).toBe(403);

    const first = await call('post', '/api/me/withdrawals', orgA, { amount: 120 }).expect(201);
    expect(first.body.withdrawal).toMatchObject({ amount: 120, status: 'pending', destination: { accountNumber: '0241234567' } });
    expect(first.body.balance).toMatchObject({ available: 80, inProgress: 120 });
  });

  it('never lets two requests at once spend the same money', async () => {
    const [a, b] = await Promise.all([
      call('post', '/api/me/withdrawals', orgA, { amount: 60 }),
      call('post', '/api/me/withdrawals', orgA, { amount: 60 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    expect((await call('get', '/api/me/balance', orgA)).body).toMatchObject({ available: 20, inProgress: 180 });
  });

  it('needs payout details first', async () => {
    await system((tx) => tx.update(s.events).set({ startsAt: new Date('2020-01-01T19:00:00Z') }).where(eq(s.events.organizerId, sql`(select id from users where email = 'orgb@example.com')`)));
    const res = await call('post', '/api/me/withdrawals', orgB, { amount: 20 });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('payout_method_required');
  });

  it('keeps requests private and lets only admins process them', async () => {
    expect((await call('get', '/api/me/withdrawals', orgB).expect(200)).body.withdrawals).toEqual([]);
    expect((await call('get', '/api/admin/withdrawals', orgA)).status).toBe(403);
    const { body } = await call('get', '/api/admin/withdrawals?status=pending', admin).expect(200);
    expect(body.withdrawals).toHaveLength(2);
    expect(body.withdrawals[0].organizer).toMatchObject({ name: 'Org A', email: 'orga@example.com' });
    const [w1, w2] = body.withdrawals;
    expect((await call('post', `/api/admin/withdrawals/${w1.id}/paid`, orgA, { note: 'MP123' })).status).toBe(403);

    await call('post', `/api/admin/withdrawals/${w1.id}/approve`, admin, {}).expect(200);
    expect((await call('post', `/api/admin/withdrawals/${w1.id}/paid`, admin, {})).status).toBe(422);
    const done = await call('post', `/api/admin/withdrawals/${w1.id}/paid`, admin, { note: 'MP240101.1234' }).expect(200);
    expect(done.body).toMatchObject({ status: 'paid', note: 'MP240101.1234' });
    expect(mails.some((m) => m.to === 'orga@example.com' && /on its way/.test(m.subject) && m.text.includes('MP240101.1234'))).toBe(true);
    expect((await call('post', `/api/admin/withdrawals/${w1.id}/reject`, admin, { note: 'oops' })).status).toBe(409);

    expect((await call('post', `/api/admin/withdrawals/${w2.id}/reject`, admin, {})).status).toBe(422);
    await call('post', `/api/admin/withdrawals/${w2.id}/reject`, admin, { note: 'Account name does not match' }).expect(200);
    expect((await call('get', '/api/me/balance', orgA)).body).toMatchObject({ withdrawn: 120, inProgress: 0, available: 80 });
  });

  it('can’t reopen a finished withdrawal, even from the database', async () => {
    const [w] = await system((tx) => tx.select().from(s.withdrawalRequests).where(eq(s.withdrawalRequests.status, 'paid')));
    await expect(system((tx) => tx.update(s.withdrawalRequests).set({ status: 'pending' }).where(eq(s.withdrawalRequests.id, w.id)))).rejects.toThrow();
    await expect(system((tx) => tx.update(s.withdrawalRequests).set({ amountPesewas: 1 }).where(eq(s.withdrawalRequests.id, w.id)))).rejects.toThrow();
    const orgAId = await userId('orga@example.com');
    await expect(asRole(orgAId, 'ORGANIZER', (tx) => tx.insert(s.withdrawalRequests).values({ organizerId: orgAId, amountPesewas: 100, destination: {}, status: 'paid' }))).rejects.toThrow();
  });

  it('reports revenue by day', async () => {
    const { body } = await call('get', `/api/me/revenue?days=7&eventId=${eventId}`, orgA).expect(200);
    expect(body.days).toHaveLength(7);
    expect(body.days[6]).toMatchObject({ date: new Date().toISOString().slice(0, 10), ticketRevenue: 200, ticketCount: 2 });
    expect((await call('get', `/api/me/revenue?days=7&eventId=${eventId}`, orgB).expect(200)).body.days[6].ticketRevenue).toBe(0);
  });
});

// ---------------------------------------------------------------------------
const listing = (over: Record<string, unknown> = {}) => ({
  businessName: 'Kente Lens Studio',
  title: 'Event photography in Accra',
  category: 'photography',
  description: 'Weddings, launches and award nights, edited within a week.',
  priceFrom: 1500,
  location: 'Accra',
  email: 'Studio@Example.com',
  whatsapp: '024 111 2222',
  phone: '',
  images: [PHOTO],
  ...over,
});

describe('marketplace', () => {
  let listingId: string;

  it('lets vendors create drafts with uploaded photos only', async () => {
    expect((await call('post', '/api/me/listings', voter, listing())).status).toBe(403);
    const ext = await call('post', '/api/me/listings', vendor, listing({ images: ['https://evil.example.com/x.jpg'] }));
    expect(ext.status).toBe(422);
    expect((await call('post', '/api/me/listings', vendor, listing({ images: ['data:image/png;base64,AAAA'] }))).status).toBe(422);
    expect((await call('post', '/api/me/listings', vendor, listing({ whatsapp: '', phone: '' }))).status).toBe(422);
    const { body } = await call('post', '/api/me/listings', vendor, listing()).expect(201);
    expect(body).toMatchObject({ status: 'draft', paid: false, email: 'studio@example.com', whatsapp: '0241112222', priceFrom: 1500 });
    listingId = body.id;
  });

  it('hides drafts from everyone but the owner and admins', async () => {
    expect((await call('get', '/api/marketplace')).body.listings).toEqual([]);
    expect((await call('get', `/api/marketplace/${listingId}`)).status).toBe(404);
    expect((await call('get', `/api/marketplace/${listingId}`, vendor2)).status).toBe(404);
    expect((await call('get', `/api/marketplace/${listingId}`, vendor).expect(200)).body.status).toBe('draft');
    expect((await call('patch', `/api/me/listings/${listingId}`, vendor2, listing({ title: 'Hijacked' }))).status).toBe(404);
    expect((await call('post', `/api/marketplace/${listingId}/enquiries`, undefined, { name: 'Kofi', email: 'k@example.com', message: 'Are you free in May?' })).status).toBe(404);
  });

  it('won’t let a vendor skip the fee or approve themselves', async () => {
    const vendorId = await userId('vendor@example.com');
    await expect(asRole(vendorId, 'VENDOR', (tx) => tx.update(s.marketplaceListings).set({ status: 'pending_review' }).where(eq(s.marketplaceListings.id, listingId)))).rejects.toThrow();
    await expect(asRole(vendorId, 'VENDOR', (tx) => tx.update(s.marketplaceListings).set({ paid: true }).where(eq(s.marketplaceListings.id, listingId)))).rejects.toThrow();
    await expect(asRole(vendorId, 'VENDOR', (tx) => tx.update(s.marketplaceListings).set({ status: 'approved' }).where(eq(s.marketplaceListings.id, listingId)))).rejects.toThrow();
    await expect(asRole(vendorId, 'VENDOR', (tx) => tx.insert(s.marketplaceListings).values({
      ownerId: vendorId, businessName: 'x', title: 'x', category: 'other', description: 'x', location: 'x', email: 'x@x.com', phone: '1', status: 'pending_review',
    }))).rejects.toThrow();
  });

  it('charges the listing fee once, then sends the listing for review', async () => {
    const { body } = await call('post', `/api/me/listings/${listingId}/submit`, vendor).expect(200);
    expect(body.listing.status).toBe('draft');
    expect(body.payment).toMatchObject({ total: 50, status: 'pending' });
    expect(body.payment.reference).toMatch(/^lst-/);
    expect((await call('post', `/api/orders/${body.payment.reference}/complete`)).status).toBe(402);

    paid.set(body.payment.reference, { amount: 5000, currency: 'GHS' });
    const done = await call('post', `/api/orders/${body.payment.reference}/complete`).expect(200);
    expect(done.body.result).toEqual({ type: 'listing', listingId });
    await call('post', `/api/orders/${body.payment.reference}/complete`).expect(200); // idempotent
    const mine = (await call('get', '/api/me/listings', vendor).expect(200)).body.listings[0];
    expect(mine).toMatchObject({ status: 'pending_review', paid: true });
    expect((await call('post', `/api/me/listings/${listingId}/submit`, vendor).expect(200)).body.payment).toBeUndefined();
  });

  it('refunds a second payment for an already-paid listing', async () => {
    const [order] = await system((tx) => tx.insert(s.orders).values({
      reference: 'lst-aaaaaaaaaaaaaaaaaaaaaaaa', kind: 'listing', userId: sql`(select id from users where email = 'vendor@example.com')`, listingId,
      buyerEmail: 'vendor@example.com', items: {}, subtotalPesewas: 5000, totalPesewas: 5000,
    }).returning());
    paid.set(order.reference, { amount: 5000, currency: 'GHS' });
    const res = await call('post', `/api/orders/${order.reference}/complete`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('needs_refund');
  });

  it('lets admins approve or send back listings', async () => {
    expect((await call('get', '/api/admin/listings', vendor)).status).toBe(403);
    const queue = (await call('get', '/api/admin/listings?status=pending_review', admin).expect(200)).body.listings;
    expect(queue.map((l: { id: string }) => l.id)).toEqual([listingId]);
    expect((await call('post', `/api/admin/listings/${listingId}/reject`, admin, {})).status).toBe(422);
    await call('post', `/api/admin/listings/${listingId}/approve`, admin, {}).expect(200);
    expect(mails.some((m) => m.to === 'studio@example.com' && /live/.test(m.subject))).toBe(true);

    const pub = (await call('get', '/api/marketplace').expect(200)).body.listings;
    expect(pub).toHaveLength(1);
    expect(pub[0].status).toBeUndefined();
    expect(pub[0].paid).toBeUndefined();
    expect(pub[0].ownerId).toBeUndefined();
    expect((await call('get', '/api/marketplace?category=catering').expect(200)).body.listings).toEqual([]);
    expect((await call('get', '/api/marketplace?q=lens').expect(200)).body.listings).toHaveLength(1);
  });

  it('delivers enquiries to the vendor only', async () => {
    expect((await call('post', `/api/marketplace/${listingId}/enquiries`, undefined, { name: 'Kofi', email: 'k@example.com', message: 'short' })).status).toBe(422);
    await call('post', `/api/marketplace/${listingId}/enquiries`, undefined, { name: 'Kofi <b>', email: 'k@example.com', phone: '0201234567', eventDate: '2099-06-01', message: 'Are you free for a launch in June?' }).expect(201);
    const mail = mails.find((m) => m.to === 'studio@example.com' && /enquiry/i.test(m.subject))!;
    expect(mail.text).toContain('Are you free for a launch in June?');
    expect(mail.html).not.toContain('<b>');

    const { body } = await call('get', '/api/me/enquiries', vendor).expect(200);
    expect(body.enquiries).toEqual([expect.objectContaining({ listingTitle: 'Event photography in Accra', status: 'new', phone: '0201234567' })]);
    expect((await call('get', '/api/me/enquiries', vendor2).expect(200)).body.enquiries).toEqual([]);
    const id = body.enquiries[0].id;
    expect((await call('patch', `/api/me/enquiries/${id}`, vendor2, { status: 'read' })).status).toBe(404);
    await call('patch', `/api/me/enquiries/${id}`, vendor, { status: 'replied' }).expect(200);
    const vendorId = await userId('vendor@example.com');
    await expect(asRole(vendorId, 'VENDOR', (tx) => tx.update(s.enquiries).set({ message: 'edited' }).where(eq(s.enquiries.id, id)))).rejects.toThrow();
  });

  it('sends an edited live listing back for review without a new fee', async () => {
    const { body } = await call('patch', `/api/me/listings/${listingId}`, vendor, listing({ title: 'Event photo & video in Accra' })).expect(200);
    expect(body).toMatchObject({ resubmitted: true, listing: { status: 'pending_review', paid: true } });
    expect((await call('get', '/api/marketplace')).body.listings).toEqual([]);
    await call('post', `/api/admin/listings/${listingId}/reject`, admin, { reason: 'Add a price range.' }).expect(200);
    const again = await call('post', `/api/me/listings/${listingId}/submit`, vendor).expect(200);
    expect(again.body).toMatchObject({ listing: { status: 'pending_review' } });
    expect(again.body.payment).toBeUndefined();
  });

  it('skips payment when the admin sets the fee to zero', async () => {
    await call('put', '/api/admin/settings/finance', admin, { ticketFeePercent: 2.5, voteFeePercent: 10, vendorListingFee: 0 }).expect(200);
    const created = await call('post', '/api/me/listings', vendor2, listing({ businessName: 'Jollof Kings', category: 'catering', email: 'jk@example.com' })).expect(201);
    const { body } = await call('post', `/api/me/listings/${created.body.id}/submit`, vendor2).expect(200);
    expect(body.payment).toBeUndefined();
    expect(body.listing).toMatchObject({ status: 'pending_review', paid: true });
    await call('put', '/api/admin/settings/finance', admin, { ticketFeePercent: 2.5, voteFeePercent: 10, vendorListingFee: 50 }).expect(200);
    await call('delete', `/api/me/listings/${created.body.id}`, vendor2).expect(204);
    expect((await call('delete', `/api/me/listings/${listingId}`, vendor2)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('admin', () => {
  it('keeps every admin endpoint behind an admin session', async () => {
    for (const url of ['/api/admin/overview', '/api/admin/users', '/api/admin/orders', '/api/admin/settings/finance', '/api/admin/messages', '/api/admin/subscribers']) {
      expect((await call('get', url)).status).toBe(401);
      expect((await call('get', url, orgA)).status).toBe(403);
    }
  });

  it('sets platform fees, which the public fee endpoint reports', async () => {
    expect((await call('put', '/api/admin/settings/finance', admin, { ticketFeePercent: 80, voteFeePercent: 10, vendorListingFee: 50 })).status).toBe(422);
    await call('put', '/api/admin/settings/finance', admin, { ticketFeePercent: 5, voteFeePercent: 12, vendorListingFee: 75 }).expect(200);
    expect((await call('get', '/api/fees').expect(200)).body).toEqual({ ticketFeePercent: 5, voteFeePercent: 12, vendorListingFee: 75 });
    expect((await call('get', '/api/admin/settings/finance', admin).expect(200)).body).toEqual({ ticketFeePercent: 5, voteFeePercent: 12, vendorListingFee: 75 });
    await call('put', '/api/admin/settings/finance', admin, { ticketFeePercent: 2.5, voteFeePercent: 10, vendorListingFee: 50 }).expect(200);
  });

  it('verifies organizers, suspends accounts and protects admins', async () => {
    const list = (await call('get', '/api/admin/users?role=ORGANIZER&verification=PENDING', admin).expect(200)).body.users;
    expect(list.map((u: { email: string }) => u.email).sort()).toEqual(['orga@example.com', 'orgb@example.com']);
    const orgAId = list.find((u: { email: string }) => u.email === 'orga@example.com').id;
    await call('patch', `/api/admin/users/${orgAId}`, admin, { verificationStatus: 'VERIFIED' }).expect(200);
    expect(mails.some((m) => m.to === 'orga@example.com' && /verified/.test(m.subject))).toBe(true);
    expect((await call('get', '/api/auth/me', orgA).expect(200)).body.user.verificationStatus).toBe('VERIFIED');

    const voterId = await userId('voter@example.com');
    await call('patch', `/api/admin/users/${voterId}`, admin, { status: 'suspended' }).expect(200);
    expect((await call('get', '/api/auth/me', voter)).status).toBe(401);
    const back = await call('post', '/api/auth/login', undefined, { email: 'voter@example.com', password: 'correct horse battery' });
    expect(back.status).toBe(403);

    const adminId = await userId('chief@example.com');
    expect((await call('patch', `/api/admin/users/${adminId}`, admin, { status: 'suspended' })).status).toBe(422);
    expect((await call('patch', `/api/admin/users/${voterId}`, admin, { role: 'ADMIN' })).status).toBe(422);
    expect((await call('patch', `/api/admin/users/${voterId}`, orgA, { status: 'active' })).status).toBe(403);
    await expect(asRole(orgAId, 'ORGANIZER', (tx) => tx.update(s.users).set({ verificationStatus: 'REJECTED' }).where(eq(s.users.id, orgAId)))).rejects.toThrow();
    await call('patch', `/api/admin/users/${voterId}`, admin, { status: 'active' }).expect(200);
    voter = cookieOf(await call('post', '/api/auth/login', undefined, { email: 'voter@example.com', password: 'correct horse battery' }).expect(200));
  });

  it('lists all orders with filters', async () => {
    const { body } = await call('get', '/api/admin/orders?kind=listing&status=paid', admin).expect(200);
    expect(body.orders).toEqual([expect.objectContaining({ kind: 'listing', total: 50, eventTitle: 'Marketplace listing fee' })]);
    const page = await call('get', '/api/admin/orders?limit=1', admin).expect(200);
    expect(page.body.orders).toHaveLength(1);
    const next = await call('get', `/api/admin/orders?limit=1&cursor=${page.body.nextCursor}`, admin).expect(200);
    expect(next.body.orders[0].reference).not.toBe(page.body.orders[0].reference);
  });
});

describe('contact, newsletter and the overview', () => {
  it('takes contact messages from anyone and shows them only to admins', async () => {
    expect((await call('post', '/api/contact', undefined, { name: 'Ama', email: 'bad', message: 'Hello there team' })).status).toBe(422);
    await call('post', '/api/contact', undefined, { name: 'Ama', email: 'ama@example.com', subject: 'Partnership', message: 'We would like to partner on an event.' }).expect(201);
    const { body } = await call('get', '/api/admin/messages', admin).expect(200);
    expect(body.messages).toEqual([expect.objectContaining({ name: 'Ama', status: 'new', subject: 'Partnership' })]);
    expect((await call('get', '/api/admin/overview', admin).expect(200)).body.newMessages).toBe(1);
    await call('post', '/api/admin/messages/read', admin, { ids: [body.messages[0].id] }).expect(200);
    expect((await call('get', '/api/admin/overview', admin)).body.newMessages).toBe(0);
  });

  it('subscribes to the newsletter the same way every time', async () => {
    const a = await call('post', '/api/newsletter', undefined, { email: 'News@Example.com' }).expect(200);
    const b = await call('post', '/api/newsletter', undefined, { email: 'news@example.com' }).expect(200);
    expect(a.body).toEqual(b.body);
    expect((await call('get', '/api/admin/subscribers', admin).expect(200)).body.subscribers).toEqual([expect.objectContaining({ email: 'news@example.com' })]);
  });

  it('summarises what needs attention', async () => {
    const { body } = await call('get', '/api/admin/overview', admin).expect(200);
    expect(body).toMatchObject({ pendingOrganizers: 1, pendingListings: 1, pendingWithdrawals: 0, refundsToReview: 1 });
    expect(body.sales).toBeGreaterThan(0);
    expect(body.platformRevenue).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
describe('broadcasts', () => {
  it('emails each ticket holder separately and keeps a history', async () => {
    expect((await call('post', `/api/events/${eventId}/broadcasts`, orgB, { subject: 'Hello', message: 'Doors open at 6pm sharp.' })).status).toBe(403);
    const before = mails.length;
    const { body } = await call('post', `/api/events/${eventId}/broadcasts`, orgA, { subject: 'Doors open at 6', message: 'Doors open at 6pm.\n<script>x</script>' }).expect(202);
    expect(body.recipientCount).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    const sent = mails.slice(before);
    expect(sent).toEqual([expect.objectContaining({ to: 'fan@example.com', subject: 'Doors open at 6' })]);
    expect(sent[0].html).not.toContain('<script>');
    const history = (await call('get', `/api/events/${eventId}/broadcasts`, orgA).expect(200)).body.broadcasts;
    expect(history).toEqual([expect.objectContaining({ subject: 'Doors open at 6', recipientCount: 1, sentBy: 'Org A' })]);
    expect((await call('get', `/api/events/${eventId}/broadcasts`, orgB)).status).toBe(403);
  });

  it('says so when there is nobody to message, and limits sends per day', async () => {
    expect((await call('post', `/api/events/${eventId}/broadcasts`, orgA, { subject: 'Vote!', message: 'Thanks for voting everyone.', audience: 'voters' })).body.code).toBe('no_recipients');
    for (let i = 0; i < 4; i++) await call('post', `/api/events/${eventId}/broadcasts`, orgA, { subject: `Update ${i}`, message: 'Another update for you.' }).expect(202);
    const sixth = await call('post', `/api/events/${eventId}/broadcasts`, orgA, { subject: 'One more', message: 'Another update for you.' });
    expect(sixth.status).toBe(429);
  });
});

describe('profile and uploads', () => {
  it('saves organizer business details with a valid Ghana Card number', async () => {
    expect((await call('patch', '/api/me/profile', orgA, { organizer: { ghanaCardNumber: '12345' } })).status).toBe(422);
    const { body } = await call('patch', '/api/me/profile', orgA, { name: 'Org A Events', organizer: { companyName: 'Org A Ltd', ghanaCardNumber: 'gha-123456789-0' } }).expect(200);
    expect(body).toMatchObject({ name: 'Org A Events', organizer: { companyName: 'Org A Ltd', ghanaCardNumber: 'GHA-123456789-0' } });
    expect((await call('patch', '/api/me/profile', voter, { organizer: { companyName: 'x' } })).status).toBe(403);
    expect((await call('patch', '/api/me/profile', voter, { avatarUrl: 'https://evil.example.com/a.png' })).status).toBe(422);
    expect((await call('patch', '/api/me/profile', voter, { role: 'ADMIN' })).status).toBe(422);
  });

  it('signs uploads into the caller’s own folder', async () => {
    expect((await call('post', '/api/uploads/sign', undefined, { purpose: 'listing' })).status).toBe(401);
    expect((await call('post', '/api/uploads/sign', voter, { purpose: 'listing' })).status).toBe(403);
    const { body } = await call('post', '/api/uploads/sign', vendor, { purpose: 'listing' }).expect(200);
    const vendorId = await userId('vendor@example.com');
    expect(body.uploadUrl).toBe('https://api.cloudinary.com/v1_1/eventnic-test/image/upload');
    expect(body.fields).toMatchObject({ folder: `eventnic/listing/${vendorId}`, api_key: '123456789', allowed_formats: 'jpg,jpeg,png,webp' });
    const { signature, api_key: _k, ...signed } = body.fields;
    const toSign = Object.keys(signed).sort().map((k) => `${k}=${signed[k]}`).join('&');
    expect(signature).toBe(createHash('sha1').update(toSign + CLOUD.apiSecret).digest('hex'));
    expect(JSON.stringify(body)).not.toContain(CLOUD.apiSecret);
  });
});
