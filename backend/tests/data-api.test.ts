/**
 * Events, orders and tickets over HTTP against Postgres (PGlite) with the real migrations and
 * RLS. Paystack and email are fakes.
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import path from 'path';
import { createHmac } from 'crypto';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { withRequestDb, systemContext, type AppDatabase } from '../src/db/client';
import { createAuthRouter } from '../src/auth/routes';
import { createAdmin, type AuthDeps } from '../src/auth/service';
import { totpAt } from '../src/auth/crypto';
import type { Mailer, SmsSender } from '../src/auth/delivery';
import { createDataRouter } from '../src/pg/routes';
import { ApiError } from '../src/pg/common';
import type { PaymentGateway } from '../src/pg/orders';

jest.setTimeout(180_000);

const ORIGIN = 'http://localhost:5173';
const PAYSTACK_SECRET = 'sk_test_fake_secret';
let client: PGlite;
let db: AppDatabase;
let app: express.Express;
const mails: Array<{ to: string; subject: string; text: string }> = [];
const paid = new Map<string, { amount: number; currency: string }>();

const mailer: Mailer = { async send(m) { mails.push(m); } };
const sms: SmsSender = { available: false, async send() { /* unused */ } };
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

let admin: string;
let orgA: string;
let orgB: string;
let buyer: string;
let eventId: string;
let slug: string;
let freeTier: string;
let paidTier: string;
let categoryId: string;
let nomineeId: string;
let ticketCode: string;

const draft = () => ({
  title: '[TEST] Kumasi Music Awards',
  category: 'Awards',
  location: 'Kumasi Cultural Centre',
  description: 'An evening of music.',
  date: '2099-01-30',
  time: '18:00',
  votingEnabled: true,
  votingEndDate: '2099-01-29',
  votePrice: 1.5,
  status: 'pending' as const,
  ticketTiers: [
    { id: 'tmp-free', name: 'Free entry', price: 0, quantity: 100 },
    { id: 'tmp-reg', name: 'Regular', price: 50, quantity: 2 },
  ],
  votingCategories: [
    { id: 'tmp-cat', name: 'Artiste of the Year', nominees: [
      { id: 'tmp-n1', name: 'Ama Kofi', email: 'Ama@Example.com', description: 'Singer' },
      { id: 'tmp-n2', name: 'Kwesi Mensah' },
    ] },
  ],
});

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s }) as unknown as AppDatabase;
  await migrate(drizzle(client), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
  const authDeps: AuthDeps = { db, secret: 'test-secret-that-is-at-least-32-characters-long', appUrl: 'https://eventnic.test', mailer, sms, google: null };

  app = express();
  app.use(express.json({ limit: '3mb', verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  app.use('/api/auth', createAuthRouter({ deps: authDeps, secureCookies: false, isAllowedOrigin: (o) => o === ORIGIN, rateLimits: false }));
  app.use('/api', createDataRouter({
    auth: authDeps,
    orders: { db, payments, mailer, appUrl: 'https://eventnic.test' },
    secureCookies: false,
    isAllowedOrigin: (o) => o === ORIGIN,
    paystackSecret: PAYSTACK_SECRET,
    rateLimits: false,
  }));

  await createAdmin(authDeps, 'chief@example.com', 'Admin', 'admin passphrase 123');
  admin = cookieOf(await call('post', '/api/auth/login', undefined, { email: 'chief@example.com', password: 'admin passphrase 123' }).expect(200));
  const { body } = await call('post', '/api/auth/2fa/setup', admin).expect(200);
  await call('post', '/api/auth/2fa/verify', admin, { code: totpAt(body.secret, Date.now()) }).expect(200);

  orgA = await account('orga@example.com', 'ORGANIZER', 'Org A');
  orgB = await account('orgb@example.com', 'ORGANIZER', 'Org B');
  buyer = await account('buyer@example.com', 'VOTER', 'Buyer');
});

afterAll(async () => {
  await client?.close();
});

describe('creating and moderating events', () => {
  it('lets an organizer create an event that waits for review', async () => {
    const res = await call('post', '/api/events', orgA, draft());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'pending', organizerName: 'Org A', votePrice: 1.5, date: '2099-01-30', time: '18:00', votingEndDate: '2099-01-29' });
    expect(res.body.ticketTiers.map((t: { name: string; price: number }) => [t.name, t.price])).toEqual([['Free entry', 0], ['Regular', 50]]);
    const nominees = res.body.votingCategories[0].nominees;
    expect(nominees[0]).toMatchObject({ name: 'Ama Kofi', email: 'ama@example.com', votes: 0, code: '01' });
    expect(nominees[1].code).toBe('02');
    expect(res.body.manage.organizerEmail).toBe('orga@example.com');
    eventId = res.body.id;
    slug = res.body.slug;
    freeTier = res.body.ticketTiers[0].id;
    paidTier = res.body.ticketTiers[1].id;
    categoryId = res.body.votingCategories[0].id;
    nomineeId = nominees[0].id;
    expect(freeTier).not.toBe('tmp-free');
  });

  it('rejects bad input with a clear message', async () => {
    const badDate = await call('post', '/api/events', orgA, { ...draft(), date: '30/01/2099' });
    expect(badDate.status).toBe(422);
    expect(badDate.body.error).toMatch(/date/);
    const badPrice = await call('post', '/api/events', orgA, { ...draft(), votePrice: 1.234 });
    expect(badPrice.status).toBe(422);
    const sneaky = await call('post', '/api/events', orgA, { ...draft(), status: 'published' });
    expect(sneaky.status).toBe(422);
  });

  it('only lets organizers create events', async () => {
    expect((await call('post', '/api/events', buyer, draft())).status).toBe(403);
    expect((await call('post', '/api/events', undefined, draft())).status).toBe(401);
  });

  it('hides events under review from everyone but their organizer and admins', async () => {
    expect((await call('get', '/api/events')).body.events).toHaveLength(0);
    expect((await call('get', `/api/events/${slug}`)).status).toBe(404);
    expect((await call('get', `/api/events/${slug}`, orgB)).status).toBe(404);
    expect((await call('get', `/api/events/${slug}`, orgA)).status).toBe(200);
    const queue = await call('get', '/api/admin/events?status=pending', admin).expect(200);
    expect(queue.body.events.map((e: { id: string }) => e.id)).toContain(eventId);
    expect((await call('get', '/api/admin/events', orgA)).status).toBe(403);
  });

  it('stops other organizers editing it and organizers approving it', async () => {
    // Still under review, so to another organizer it doesn't exist.
    expect((await call('patch', `/api/events/${eventId}`, orgB, { title: 'Mine now' })).status).toBe(404);
    expect((await call('post', `/api/admin/events/${eventId}/approve`, orgA)).status).toBe(403);
  });

  it('needs a reason to reject, and lets the organizer fix and resubmit', async () => {
    expect((await call('post', `/api/admin/events/${eventId}/reject`, admin, {})).status).toBe(422);
    const rejected = await call('post', `/api/admin/events/${eventId}/reject`, admin, { reason: 'Add a cover photo' }).expect(200);
    expect(rejected.body).toMatchObject({ status: 'rejected', manage: { rejectionReason: 'Add a cover photo' } });
    const resubmitted = await call('post', `/api/events/${eventId}/submit`, orgA).expect(200);
    expect(resubmitted.body.status).toBe('pending');
  });

  it('publishes on approval, and hides private fields from the public', async () => {
    await call('post', `/api/admin/events/${eventId}/approve`, admin).expect(200);
    const list = await call('get', '/api/events').expect(200);
    expect(list.body.events.map((e: { id: string }) => e.id)).toEqual([eventId]);
    const pub = await call('get', `/api/events/${slug}`).expect(200);
    expect(pub.body.manage).toBeUndefined();
    // Now visible to everyone, but still not theirs to edit.
    expect((await call('patch', `/api/events/${eventId}`, orgB, { title: 'Mine now' })).status).toBe(403);
    expect(pub.body.votingCategories[0].nominees[0].email).toBeUndefined();
    const search = await call('get', '/api/events?q=kumasi').expect(200);
    expect(search.body.events).toHaveLength(1);
    expect((await call('get', '/api/events?q=accra')).body.events).toHaveLength(0);
  });
});

describe('buying tickets', () => {
  const sign = (body: string) => createHmac('sha512', PAYSTACK_SECRET).update(body).digest('hex');

  it('prices on the server, verifies with Paystack and issues once', async () => {
    const created = await call('post', '/api/orders', buyer, { type: 'ticket', eventId, tierId: paidTier, qty: 1, attendeeNames: ['Efua'] });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'pending', subtotal: 50, fee: 1.25, total: 51.25, email: 'buyer@example.com' });
    const ref = created.body.reference;

    const unpaid = await call('post', `/api/orders/${ref}/complete`);
    expect(unpaid.status).toBe(402);

    paid.set(ref, { amount: 5125, currency: 'GHS' });
    const done = await call('post', `/api/orders/${ref}/complete`).expect(200);
    expect(done.body.result.tickets).toHaveLength(1);
    expect(done.body.result.tickets[0]).toMatchObject({ tierName: 'Regular', attendeeName: 'Efua' });
    ticketCode = done.body.result.tickets[0].code;
    expect(ticketCode).toMatch(/^EVN-[A-Z0-9]{5}-[A-Z0-9]{5}$/);

    const again = await call('post', `/api/orders/${ref}/complete`).expect(200);
    expect(again.body.result.tickets[0].code).toBe(ticketCode);

    const body = JSON.stringify({ event: 'charge.success', data: { reference: ref } });
    await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', sign(body)).send(body).expect(200);
    const tickets = await withRequestDb(db, systemContext, (tx) => tx.select().from(s.tickets).where(eq(s.tickets.tierId, paidTier)));
    expect(tickets).toHaveLength(1);
    expect(mails.some((m) => m.to === 'buyer@example.com' && m.text.includes(ticketCode))).toBe(true);
  });

  it('rejects webhooks without a valid Paystack signature', async () => {
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'tkt-000000000000000000000000' } });
    const res = await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', 'forged').send(body);
    expect(res.status).toBe(401);
  });

  it('flags an underpaid order for a refund instead of issuing', async () => {
    const { body } = await call('post', '/api/orders', undefined, { type: 'ticket', eventId, tierId: paidTier, qty: 1, buyerEmail: 'guest@example.com' }).expect(201);
    paid.set(body.reference, { amount: 100, currency: 'GHS' });
    const res = await call('post', `/api/orders/${body.reference}/complete`);
    expect(res.status).toBe(422);
    expect((await call('get', `/api/orders/${body.reference}`)).body.status).toBe('needs_refund');
  });

  it('never oversells: the second payer for the last seat is flagged for a refund', async () => {
    const tooMany = await call('post', '/api/orders', buyer, { type: 'ticket', eventId, tierId: paidTier, qty: 2 });
    expect(tooMany.status).toBe(409);
    const first = (await call('post', '/api/orders', undefined, { type: 'ticket', eventId, tierId: paidTier, qty: 1, buyerEmail: 'one@example.com' }).expect(201)).body.reference;
    const second = (await call('post', '/api/orders', undefined, { type: 'ticket', eventId, tierId: paidTier, qty: 1, buyerEmail: 'two@example.com' }).expect(201)).body.reference;
    paid.set(first, { amount: 5125, currency: 'GHS' });
    paid.set(second, { amount: 5125, currency: 'GHS' });
    const results = await Promise.all([call('post', `/api/orders/${first}/complete`), call('post', `/api/orders/${second}/complete`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const [tier] = await withRequestDb(db, systemContext, (tx) => tx.select().from(s.ticketTiers).where(eq(s.ticketTiers.id, paidTier)));
    expect(tier.sold).toBe(2);
    expect((await call('post', '/api/orders', undefined, { type: 'ticket', eventId, tierId: paidTier, qty: 1, buyerEmail: 'x@example.com' })).body.code).toBe('sold_out');
  });

  it('gives free tickets to signed-in people only', async () => {
    expect((await call('post', '/api/orders', undefined, { type: 'ticket', eventId, tierId: freeTier, qty: 1, buyerEmail: 'a@example.com' })).status).toBe(401);
    const res = await call('post', '/api/orders', buyer, { type: 'ticket', eventId, tierId: freeTier, qty: 2 }).expect(201);
    expect(res.body).toMatchObject({ status: 'paid', total: 0 });
    expect(res.body.result.tickets).toHaveLength(2);
  });

  it('shows people only their own tickets', async () => {
    const mine = await call('get', '/api/me/tickets', buyer).expect(200);
    expect(mine.body.tickets).toHaveLength(3);
    expect(mine.body.tickets[0].event.title).toBe('[TEST] Kumasi Music Awards');
    // The organizer can see these tickets in the attendee list, but they aren't *their* tickets.
    expect((await call('get', '/api/me/tickets', orgA)).body.tickets).toHaveLength(0);
  });

  it('finds tickets by code publicly, and by email only through the inbox', async () => {
    const byCode = await call('get', `/api/tickets/${ticketCode.toLowerCase()}`).expect(200);
    expect(byCode.body).toMatchObject({ code: ticketCode, tierName: 'Regular', attendeeName: 'Efua', checkedIn: false });
    const before = mails.length;
    const known = await call('post', '/api/tickets/lookup', undefined, { term: 'buyer@example.com' }).expect(200);
    const unknown = await call('post', '/api/tickets/lookup', undefined, { term: 'nobody@example.com' }).expect(200);
    expect(known.body).toEqual(unknown.body);
    expect(mails.length).toBe(before + 1);
    const resent = await call('post', '/api/tickets/resend', undefined, { code: ticketCode }).expect(200);
    expect(resent.body.to).toBe('bu***@example.com');
  });
});

describe('voting', () => {
  it('charges the event’s vote price and counts votes once paid', async () => {
    const { body } = await call('post', '/api/orders', undefined, { type: 'vote', eventId, categoryId, nomineeId, qty: 10, buyerEmail: 'fan@example.com', buyerPhone: '0241234567' }).expect(201);
    expect(body).toMatchObject({ subtotal: 15, fee: 1.5, total: 16.5 });
    paid.set(body.reference, { amount: 1650, currency: 'GHS' });
    const done = await call('post', `/api/orders/${body.reference}/complete`).expect(200);
    expect(done.body.result).toEqual({ type: 'vote', votes: 10 });
    const pub = await call('get', `/api/events/${eventId}`).expect(200);
    expect(pub.body.votingCategories[0].nominees[0].votes).toBe(10);
  });

  it('rejects votes for a nominee in another category or after voting ends', async () => {
    const other = await call('post', '/api/orders', undefined, { type: 'vote', eventId, categoryId: eventId, nomineeId, qty: 1, buyerEmail: 'fan@example.com' });
    expect(other.status).toBe(404);
    await call('patch', `/api/events/${eventId}`, orgA, { votingEndDate: '2020-01-01' }).expect(200);
    const late = await call('post', '/api/orders', undefined, { type: 'vote', eventId, categoryId, nomineeId, qty: 1, buyerEmail: 'fan@example.com' });
    expect(late.body.code).toBe('voting_closed');
    await call('patch', `/api/events/${eventId}`, orgA, { votingEndDate: '2099-01-29' }).expect(200);
  });
});

describe('at the door and in the dashboard', () => {
  it('checks a ticket in once and reports a second scan', async () => {
    const first = await call('post', `/api/events/${eventId}/check-in`, orgA, { code: ticketCode }).expect(200);
    expect(first.body.status).toBe('checked_in');
    const second = await call('post', `/api/events/${eventId}/check-in`, orgA, { code: ticketCode }).expect(200);
    expect(second.body.status).toBe('already_checked_in');
    expect((await call('post', `/api/events/${eventId}/check-in`, orgB, { code: ticketCode })).status).toBe(403);
    expect((await call('post', `/api/events/${eventId}/check-in`, orgA, { code: 'EVN-AAAAA-AAAAA' })).status).toBe(404);
  });

  it('lets the owner add and remove co-organizers', async () => {
    const added = await call('post', `/api/events/${eventId}/managers`, orgA, { email: 'OrgB@example.com', name: 'Org B' }).expect(201);
    await call('patch', `/api/events/${eventId}`, orgB, { description: 'Updated by co-organizer' }).expect(200);
    expect((await call('post', `/api/events/${eventId}/managers`, orgB, { email: 'buyer@example.com' })).status).toBe(403);
    const mine = await call('get', '/api/events/mine', orgB).expect(200);
    expect(mine.body.events.map((e: { id: string }) => e.id)).toContain(eventId);
    await call('delete', `/api/events/${eventId}/managers/${added.body.id}`, orgA).expect(204);
    expect((await call('patch', `/api/events/${eventId}`, orgB, { description: 'x' })).status).toBe(403);
  });

  it('lists attendees for managers only, a page at a time', async () => {
    expect((await call('get', `/api/events/${eventId}/attendees`, orgB)).status).toBe(403);
    const page1 = await call('get', `/api/events/${eventId}/attendees?limit=2`, orgA).expect(200);
    expect(page1.body.attendees).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await call('get', `/api/events/${eventId}/attendees?limit=2&cursor=${page1.body.nextCursor}`, orgA).expect(200);
    const codes = [...page1.body.attendees, ...page2.body.attendees].map((a: { code: string }) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    const found = await call('get', `/api/events/${eventId}/attendees?q=efua`, orgA).expect(200);
    expect(found.body.attendees).toHaveLength(1);
    expect(found.body.attendees[0]).toMatchObject({ email: 'buyer@example.com', tierName: 'Regular' });
  });

  it('reports sales, votes and check-ins', async () => {
    const { body } = await call('get', `/api/events/${eventId}/analytics`, orgA).expect(200);
    expect(body.tickets).toMatchObject({ sold: 4, revenue: 100 });
    expect(body.votes).toMatchObject({ total: 10, revenue: 15 });
    expect(body.checkIns).toEqual({ checkedIn: 1, total: 4 });
    expect(body.needsRefund.length).toBe(2);
  });
});

describe('editing an event with sales', () => {
  it('protects ticket types and nominees that have sales or votes', async () => {
    const current = (await call('get', `/api/events/${eventId}`, orgA)).body;
    const tiers = current.ticketTiers.map((t: { id: string; name: string; price: number; quantity: number }) => ({ id: t.id, name: t.name, price: t.price, quantity: t.quantity }));

    const dropped = await call('put', `/api/events/${eventId}/structure`, orgA, { ticketTiers: tiers.filter((t: { id: string }) => t.id !== paidTier) });
    expect(dropped.body.code).toBe('has_sales');
    const lowered = await call('put', `/api/events/${eventId}/structure`, orgA, { ticketTiers: tiers.map((t: { id: string }) => (t.id === paidTier ? { ...t, quantity: 1 } : t)) });
    expect(lowered.body.code).toBe('below_sold');
    const repriced = await call('put', `/api/events/${eventId}/structure`, orgA, { ticketTiers: tiers.map((t: { id: string }) => (t.id === paidTier ? { ...t, price: 10 } : t)) });
    expect(repriced.body.code).toBe('price_locked');

    const added = await call('put', `/api/events/${eventId}/structure`, orgA, { ticketTiers: [...tiers, { name: 'VIP', price: 200, quantity: 10 }] }).expect(200);
    expect(added.body.ticketTiers.map((t: { name: string }) => t.name)).toEqual(['Free entry', 'Regular', 'VIP']);
    expect(added.body.ticketTiers.find((t: { id: string }) => t.id === paidTier).sold).toBe(2);

    const cats = current.votingCategories.map((c: { id: string; name: string; nominees: Array<{ id: string; name: string }> }) => ({
      id: c.id, name: c.name, nominees: c.nominees.filter((n) => n.id !== nomineeId).map((n) => ({ id: n.id, name: n.name })),
    }));
    expect((await call('put', `/api/events/${eventId}/structure`, orgA, { votingCategories: cats })).body.code).toBe('has_votes');
  });

  it('cannot delete an event with orders, but can delete a draft', async () => {
    expect((await call('delete', `/api/events/${eventId}`, orgA)).body.code).toBe('has_orders');
    const d = await call('post', '/api/events', orgA, { ...draft(), title: '[TEST] Draft only', status: 'draft' }).expect(201);
    await call('delete', `/api/events/${d.body.id}`, orgA).expect(204);
  });

  it('shows platform totals', async () => {
    const { body } = await call('get', '/api/stats').expect(200);
    expect(body).toEqual({ eventsHosted: 1, ticketsSold: 4, votesCast: 10, globalReach: 1 });
  });
});
