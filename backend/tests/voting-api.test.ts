/**
 * Phase 4: paid voting, live results, nominations, nominee profiles and USSD, over HTTP against
 * Postgres (PGlite) with the real migrations and RLS. Paystack, email and SMS are fakes.
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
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
import type { MomoCharge, PaymentGateway } from '../src/pg/orders';
import { ResultsHub } from '../src/pg/voting';

jest.setTimeout(180_000);

const ORIGIN = 'http://localhost:5173';
const PAYSTACK_SECRET = 'sk_test_fake_secret';
const USSD_KEY = 'test-ussd-secret-123456';
let client: PGlite;
let db: AppDatabase;
let app: express.Express;
let hub: ResultsHub;
const mails: Array<{ to: string; subject: string; text: string }> = [];
const texts: Array<{ phone: string; message: string }> = [];
const paid = new Map<string, { amount: number; currency: string }>();
const momo: MomoCharge[] = [];
let momoReply: string | Error = 'pay_offline';

const mailer: Mailer = { async send(m) { mails.push(m); } };
const sms: SmsSender = { available: true, async send(phone, message) { texts.push({ phone, message }); } };
const payments: PaymentGateway = {
  async verify(reference) {
    const p = paid.get(reference);
    if (!p) throw new ApiError(402, 'payment_not_verified', 'Payment could not be verified');
    return { reference, ...p };
  },
  async chargeMomo(charge) {
    momo.push(charge);
    if (momoReply instanceof Error) throw momoReply;
    return momoReply;
  },
};

const cookieOf = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('eventnic_session='))!.split(';')[0];
const linkToken = (text: string) => decodeURIComponent(/token=([^\s&]+)/.exec(text)![1]);
const sign = (body: string) => createHmac('sha512', PAYSTACK_SECRET).update(body).digest('hex');

const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string, cookie?: string, body?: object) => {
  let r = request(app)[method](url).set('Origin', ORIGIN);
  if (cookie) r = r.set('Cookie', cookie);
  return body ? r.send(body) : r;
};

async function account(email: string, role: 'ORGANIZER' | 'VOTER', name = 'Test Person') {
  await call('post', '/api/auth/signup', undefined, { email, password: 'correct horse battery', name, role }).expect(202);
  const mail = [...mails].reverse().find((m) => m.to === email)!;
  return cookieOf(await call('post', '/api/auth/verify-email', undefined, { token: linkToken(mail.text) }).expect(200));
}

const ussd = (sessionId: string, text: string, phoneNumber = '+233241234567', key: string | null = USSD_KEY) =>
  request(app).post(`/api/ussd${key === null ? '' : `?key=${encodeURIComponent(key)}`}`)
    .type('form').send({ sessionId, phoneNumber, text, serviceCode: '*920*55#' });

const webhook = (reference: string) => {
  const body = JSON.stringify({ event: 'charge.success', data: { reference } });
  return request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', sign(body)).send(body);
};

let orgA: string;
let orgB: string;
let admin: string;
let eventId: string;
let slug: string;
let categoryId: string;
let amaId: string;
let kwesiId: string;

const draft = (over: Record<string, unknown> = {}) => ({
  title: '[TEST] Ghana Campus Awards',
  category: 'Awards',
  location: 'Accra',
  description: 'Campus awards night.',
  date: '2099-03-30',
  time: '18:00',
  votingEnabled: true,
  votingEndDate: '2099-03-29',
  votePrice: 2,
  ussdCode: 'gca24',
  status: 'draft' as const,
  ticketTiers: [],
  votingCategories: [
    { id: 'tmp-cat', name: 'Best Student Leader', nominees: [
      { id: 'tmp-n1', name: 'Ama Owusu', email: 'Nominee@Example.com', description: 'SRC president' },
      { id: 'tmp-n2', name: 'Kwesi Boateng', phone: '024 555 0101' },
    ] },
  ],
  ...over,
});

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s }) as unknown as AppDatabase;
  await migrate(drizzle(client), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
  const authDeps: AuthDeps = { db, secret: 'test-secret-that-is-at-least-32-characters-long', appUrl: 'https://eventnic.test', mailer, sms, google: null };
  hub = new ResultsHub(db, { intervalMs: 100, heartbeatMs: 60_000, maxClients: 50 });

  app = express();
  app.use(express.json({ limit: '3mb', verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  app.use(express.urlencoded({ limit: '50kb', extended: false }));
  app.use('/api/auth', createAuthRouter({ deps: authDeps, secureCookies: false, isAllowedOrigin: (o) => o === ORIGIN, rateLimits: false }));
  app.use('/api', createDataRouter({
    auth: authDeps,
    orders: { db, payments, mailer, appUrl: 'https://eventnic.test' },
    secureCookies: false,
    isAllowedOrigin: (o) => o === ORIGIN,
    paystackSecret: PAYSTACK_SECRET,
    rateLimits: false,
    results: hub,
    ussd: { secret: USSD_KEY, requireSecret: true, siteHost: 'eventnic.test' },
  }));

  await createAdmin(authDeps, 'chief@example.com', 'Admin', 'admin passphrase 123');
  admin = cookieOf(await call('post', '/api/auth/login', undefined, { email: 'chief@example.com', password: 'admin passphrase 123' }).expect(200));
  const { body } = await call('post', '/api/auth/2fa/setup', admin).expect(200);
  await call('post', '/api/auth/2fa/verify', admin, { code: totpAt(body.secret, Date.now()) }).expect(200);

  orgA = await account('orga@example.com', 'ORGANIZER', 'Org A');
  orgB = await account('orgb@example.com', 'ORGANIZER', 'Org B');
});

afterAll(async () => {
  hub?.closeAll();
  await client?.close();
});

describe('setting up a voting event', () => {
  it('needs a vote price before a voting event can go for review', async () => {
    const free = await call('post', '/api/events', orgA, draft({ votePrice: 0, ussdCode: '' })).expect(201);
    expect(free.body.status).toBe('draft');
    const submit = await call('post', `/api/events/${free.body.id}/submit`, orgA);
    expect(submit.status).toBe(422);
    expect(submit.body.code).toBe('vote_price_required');
    const direct = await call('post', '/api/events', orgA, draft({ votePrice: 0, ussdCode: '', status: 'pending' }));
    expect(direct.status).toBe(422);
    expect(direct.body.code).toBe('vote_price_required');
    await call('delete', `/api/events/${free.body.id}`, orgA).expect(204);
  });

  it('checks the USSD code’s format and keeps it unique', async () => {
    const bad = await call('post', '/api/events', orgA, draft({ ussdCode: 'a-1' }));
    expect(bad.status).toBe(422);
    expect(bad.body.error).toMatch(/USSD/);

    const res = await call('post', '/api/events', orgA, draft()).expect(201);
    expect(res.body).toMatchObject({ ussdCode: 'GCA24', votePrice: 2 });
    const [ama, kwesi] = res.body.votingCategories[0].nominees;
    expect(ama).toMatchObject({ email: 'nominee@example.com', claimed: false, socialLink: '' });
    expect(kwesi).toMatchObject({ phone: '+233245550101', code: '02' });
    eventId = res.body.id;
    slug = res.body.slug;
    categoryId = res.body.votingCategories[0].id;
    amaId = ama.id;
    kwesiId = kwesi.id;

    const taken = await call('post', '/api/events', orgB, draft({ title: '[TEST] Copycat', ussdCode: 'GCA24' }));
    expect(taken.status).toBe(409);
  });

  it('publishes after review and keeps nominee contacts private', async () => {
    await call('post', `/api/events/${eventId}/submit`, orgA).expect(200);
    await call('post', `/api/admin/events/${eventId}/approve`, admin).expect(200);
    const pub = await call('get', `/api/events/${slug}`).expect(200);
    const nominee = pub.body.votingCategories[0].nominees[0];
    expect(nominee.email).toBeUndefined();
    expect(nominee.phone).toBeUndefined();
    expect(nominee.claimed).toBeUndefined();
  });

  it('won’t let a published voting event drop its price to zero', async () => {
    const res = await call('patch', `/api/events/${eventId}`, orgA, { votePrice: 0 });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('vote_price_required');
  });
});

describe('paid web votes and live results', () => {
  it('counts votes only after the payment is verified', async () => {
    const { body } = await call('post', '/api/orders', undefined, { type: 'vote', eventId, categoryId, nomineeId: amaId, qty: 5, buyerEmail: 'fan@example.com' }).expect(201);
    expect(body).toMatchObject({ subtotal: 10, fee: 1, total: 11 });
    expect((await call('post', `/api/orders/${body.reference}/complete`)).status).toBe(402);
    expect((await call('get', `/api/events/${slug}/results`)).body.totalVotes).toBe(0);

    paid.set(body.reference, { amount: 1100, currency: 'GHS' });
    await call('post', `/api/orders/${body.reference}/complete`).expect(200);
    const results = await call('get', `/api/events/${slug}/results`).expect(200);
    expect(results.headers['cache-control']).toBe('no-store');
    expect(results.body.totalVotes).toBe(5);
    expect(results.body.categories[0].nominees[0]).toEqual({ id: amaId, name: 'Ama Owusu', votes: 5 });
  });

  it('refuses a payment that doesn’t match the total', async () => {
    const { body } = await call('post', '/api/orders', undefined, { type: 'vote', eventId, categoryId, nomineeId: amaId, qty: 3, buyerEmail: 'fan@example.com' }).expect(201);
    paid.set(body.reference, { amount: 100, currency: 'GHS' });
    expect((await call('post', `/api/orders/${body.reference}/complete`)).status).not.toBe(200);
    expect((await call('get', `/api/events/${slug}/results`)).body.totalVotes).toBe(5);
  });

  it('only shows results for public events', async () => {
    const hidden = await call('post', '/api/events', orgA, draft({ title: '[TEST] Hidden', ussdCode: '' })).expect(201);
    expect((await call('get', `/api/events/${hidden.body.id}/results`)).status).toBe(404);
    expect((await call('get', `/api/events/${hidden.body.id}/results/stream`)).status).toBe(404);
    expect((await call('get', '/api/events/no-such-event/results')).status).toBe(404);
  });

  it('streams results and pushes changes as votes come in', async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    try {
      const chunks: string[] = [];
      let res!: http.IncomingMessage;
      const req = http.get({ port, path: `/api/events/${slug}/results/stream`, headers: { Origin: ORIGIN } }, (r) => {
        res = r;
        r.setEncoding('utf8');
        r.on('data', (c: string) => chunks.push(c));
      });
      const waitFor = async (pred: () => boolean) => {
        for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 50));
        expect(pred()).toBe(true);
      };
      await waitFor(() => chunks.join('').includes('event: results'));
      expect(res.headers['content-type']).toMatch(/text\/event-stream/);
      expect(chunks.join('')).toContain('"totalVotes":5');
      expect(hub.size).toBe(1);

      const { body } = await call('post', '/api/orders', undefined, { type: 'vote', eventId, categoryId, nomineeId: kwesiId, qty: 2, buyerEmail: 'fan@example.com' }).expect(201);
      paid.set(body.reference, { amount: 440, currency: 'GHS' });
      await call('post', `/api/orders/${body.reference}/complete`).expect(200);
      await waitFor(() => chunks.join('').includes('"totalVotes":7'));

      req.destroy();
      await waitFor(() => hub.size === 0);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe('nominations', () => {
  let nominationId: string;

  it('refuses nominations while they are closed', async () => {
    const res = await call('post', `/api/events/${eventId}/nominations`, undefined, { categoryId, nomineeName: 'Yaa Asantewaa' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('nominations_closed');
  });

  it('takes public nominations once the organizer opens them', async () => {
    await call('patch', `/api/events/${eventId}`, orgA, { nominationsOpen: true }).expect(200);
    const res = await call('post', `/api/events/${eventId}/nominations`, undefined, {
      categoryId, nomineeName: 'Yaa Asantewaa', nomineePhone: '0201234567', reason: 'Led the clean-up drive', submittedByName: 'A fan',
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('pending');
    nominationId = res.body.id;

    const wrongCat = await call('post', `/api/events/${eventId}/nominations`, undefined, { categoryId: eventId, nomineeName: 'Someone' });
    expect(wrongCat.status).toBe(404);
    const badPhone = await call('post', `/api/events/${eventId}/nominations`, undefined, { categoryId, nomineeName: 'Someone', nomineePhone: '12' });
    expect(badPhone.status).toBe(422);
    const extra = await call('post', `/api/events/${eventId}/nominations`, undefined, { categoryId, nomineeName: 'Someone', status: 'accepted' });
    expect(extra.status).toBe(422);
  });

  it('shows nominations only to the event’s managers', async () => {
    expect((await call('get', `/api/events/${eventId}/nominations`)).status).toBe(401);
    expect((await call('get', `/api/events/${eventId}/nominations`, orgB)).status).toBe(403);
    expect((await call('post', `/api/events/${eventId}/nominations/${nominationId}/accept`, orgB)).status).toBe(403);
    const { body } = await call('get', `/api/events/${eventId}/nominations?status=pending`, orgA).expect(200);
    expect(body.nominations).toHaveLength(1);
    expect(body.nominations[0]).toMatchObject({ nomineeName: 'Yaa Asantewaa', nomineePhone: '+233201234567', categoryName: 'Best Student Leader' });
  });

  it('puts an accepted nominee on the ballot with the next code', async () => {
    const res = await call('post', `/api/events/${eventId}/nominations/${nominationId}/accept`, orgA).expect(200);
    expect(res.body.status).toBe('accepted');
    const pub = await call('get', `/api/events/${slug}`).expect(200);
    const yaa = pub.body.votingCategories[0].nominees.find((n: { id: string }) => n.id === res.body.nomineeId);
    expect(yaa).toMatchObject({ name: 'Yaa Asantewaa', code: '03', votes: 0 });
    expect((await call('post', `/api/events/${eventId}/nominations/${nominationId}/reject`, orgA)).status).toBe(409);
    expect((await call('post', `/api/events/${eventId}/nominations/${nominationId}/maybe`, orgA)).status).toBe(404);
  });

  it('can reject a nomination', async () => {
    const { body } = await call('post', `/api/events/${eventId}/nominations`, undefined, { categoryId, nomineeName: 'Spam Entry' }).expect(201);
    const res = await call('post', `/api/events/${eventId}/nominations/${body.id}/reject`, orgA).expect(200);
    expect(res.body).toMatchObject({ status: 'rejected', nomineeId: null });
  });
});

describe('nominee profiles', () => {
  let nominee: string;

  it('links a nominee profile when they sign up with the same email', async () => {
    nominee = await account('nominee@example.com', 'VOTER', 'Ama Owusu');
    const me = await call('get', '/api/auth/me', nominee).expect(200);
    expect(me.body.user.role).toBe('NOMINEE');
    const { body } = await call('get', '/api/me/nominees', nominee).expect(200);
    expect(body.nominees).toHaveLength(1);
    expect(body.nominees[0]).toMatchObject({ nomineeId: amaId, code: '01', ussdCode: 'GCA24', votes: 5, rank: 1, totalNominees: 3, leaderVotes: 5, votePrice: 2 });
    const manage = await call('get', `/api/events/${eventId}`, orgA).expect(200);
    expect(manage.body.votingCategories[0].nominees.find((n: { id: string }) => n.id === amaId).claimed).toBe(true);
  });

  it('links by verified phone too', async () => {
    await call('post', '/api/auth/phone/start', undefined, { phone: '0245550101' }).expect(202);
    const code = /(\d{6})/.exec([...texts].reverse().find((t) => t.phone === '+233245550101')!.message)![1];
    const res = await call('post', '/api/auth/phone/verify', undefined, { phone: '0245550101', code, name: 'Kwesi Boateng', role: 'VOTER' }).expect(200);
    const kwesi = cookieOf(res);
    const { body } = await call('get', '/api/me/nominees', kwesi).expect(200);
    expect(body.nominees.map((n: { nomineeId: string }) => n.nomineeId)).toEqual([kwesiId]);
  });

  it('lets a nominee edit only their campaign card', async () => {
    const ok = await call('patch', `/api/me/nominees/${amaId}`, nominee, { description: 'Vote for progress', socialLink: 'https://instagram.com/ama' }).expect(200);
    expect(ok.body.id).toBe(amaId);
    const pub = await call('get', `/api/events/${slug}`).expect(200);
    expect(pub.body.votingCategories[0].nominees.find((n: { id: string }) => n.id === amaId))
      .toMatchObject({ description: 'Vote for progress', socialLink: 'https://instagram.com/ama', name: 'Ama Owusu' });

    expect((await call('patch', `/api/me/nominees/${amaId}`, nominee, { name: 'Queen Ama' })).status).toBe(422);
    expect((await call('patch', `/api/me/nominees/${amaId}`, nominee, { votes: 9999 })).status).toBe(422);
    expect((await call('patch', `/api/me/nominees/${amaId}`, nominee, { socialLink: 'javascript:alert(1)' })).status).toBe(422);
    expect((await call('patch', `/api/me/nominees/${kwesiId}`, nominee, { description: 'hijack' })).status).toBe(404);
    expect((await call('patch', `/api/me/nominees/${amaId}`, orgB, { description: 'hijack' })).status).toBe(404);
  });

  it('unlinks the profile if the organizer changes the nominee’s contact', async () => {
    const manage = await call('get', `/api/events/${eventId}`, orgA).expect(200);
    const cats = manage.body.votingCategories.map((c: { nominees: Array<Record<string, unknown>> }) => ({
      ...c,
      nominees: c.nominees.map((n) => (n.id === amaId ? { ...n, email: 'someone-else@example.com' } : n)),
    }));
    await call('put', `/api/events/${eventId}/structure`, orgA, { votingCategories: cats }).expect(200);
    expect((await call('get', '/api/me/nominees', nominee).expect(200)).body.nominees).toHaveLength(0);
  });

  it('blocks a nominee row from being re-linked by a database write that isn’t a sign-in', async () => {
    const idOf = async (email: string) => (await withRequestDb(db, systemContext, (tx) =>
      tx.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email))))[0].id;
    // Another organizer can't even see the row.
    const outsider = await idOf('orgb@example.com');
    const hidden = await withRequestDb(db, { userId: outsider, role: 'ORGANIZER' }, (tx) =>
      tx.update(s.nominees).set({ userId: outsider }).where(eq(s.nominees.id, kwesiId)).returning({ id: s.nominees.id }));
    expect(hidden).toHaveLength(0);
    // The event's own organizer can edit the nominee, but not link it to an account.
    const owner = await idOf('orga@example.com');
    await expect(withRequestDb(db, { userId: owner, role: 'ORGANIZER' }, (tx) =>
      tx.update(s.nominees).set({ userId: owner }).where(eq(s.nominees.id, amaId)))).rejects.toThrow();
  });
});

describe('USSD voting', () => {
  const ref = () => momo[momo.length - 1].reference;

  it('rejects gateway calls without the shared key', async () => {
    expect((await ussd('s-0', '', '+233241234567', null)).status).toBe(403);
    expect((await ussd('s-0', '', '+233241234567', 'wrong-key-wrong-key')).text).toMatch(/^END/);
  });

  it('walks through event, nominee, quantity and confirm', async () => {
    const steps = ['', 'gca24', 'GCA24*1', 'GCA24*1*4'];
    const replies = [];
    for (const text of steps) {
      const res = await ussd('s-1', text).expect(200);
      expect(res.headers['content-type']).toMatch(/text\/plain/);
      replies.push(res.text);
    }
    expect(replies[0]).toMatch(/^CON .*event code/s);
    expect(replies[1]).toMatch(/^CON \[TEST\] Ghana Campus.*nominee code/s);
    expect(replies[2]).toMatch(/^CON Ama Owusu.*GHS 2\.00 per vote/s);
    expect(replies[3]).toMatch(/^CON 4 votes for Ama Owusu\nTotal: GHS 8\.80\n1\. Pay with MoMo\n2\. Cancel$/);

    const confirm = await ussd('s-1', 'GCA24*1*4*1').expect(200);
    expect(confirm.text).toMatch(/^END Approve the GHS 8\.80 MoMo prompt/);
    expect(momo).toHaveLength(1);
    expect(momo[0]).toMatchObject({ phone: '0241234567', provider: 'mtn', amount: 880 });
    const [order] = await withRequestDb(db, systemContext, (tx) => tx.select().from(s.orders).where(eq(s.orders.reference, ref())));
    expect(order).toMatchObject({ status: 'pending', channel: 'ussd', kind: 'vote', totalPesewas: 880, buyerPhone: '+233241234567' });
  });

  it('doesn’t charge twice when the gateway repeats a request', async () => {
    const again = await ussd('s-1', 'GCA24*1*4*1').expect(200);
    expect(again.text).toMatch(/payment is in progress/);
    expect(momo).toHaveLength(1);
  });

  it('counts the votes once Paystack confirms the MoMo payment', async () => {
    const before = (await call('get', `/api/events/${slug}/results`)).body.totalVotes;
    paid.set(ref(), { amount: 880, currency: 'GHS' });
    await webhook(ref()).expect(200);
    await webhook(ref()).expect(200); // replays are harmless
    const after = await call('get', `/api/events/${slug}/results`).expect(200);
    expect(after.body.totalVotes).toBe(before + 4);
    expect((await ussd('s-1', 'GCA24*1*4*1')).text).toMatch(/already counted/);
    expect(momo).toHaveLength(1);
  });

  it('cancels without creating an order', async () => {
    const res = await ussd('s-2', 'GCA24*01*3*2').expect(200);
    expect(res.text).toMatch(/^END Cancelled/);
    expect(momo).toHaveLength(1);
  });

  it('ends the session on bad input', async () => {
    expect((await ussd('s-3', 'NOPE1')).text).toMatch(/^END No event/);
    expect((await ussd('s-3', 'x!')).text).toMatch(/^END That event code is not valid/);
    expect((await ussd('s-3', 'GCA24*99')).text).toMatch(/^END No nominee/);
    expect((await ussd('s-3', 'GCA24*1*0')).text).toMatch(/^END Enter a number/);
    expect((await ussd('s-3', 'GCA24*1*abc')).text).toMatch(/^END Enter a number/);
    expect((await ussd('s-3', 'GCA24*1*1*1*1')).text).toMatch(/^END Invalid input/);
    expect((await ussd('s-3', 'GCA24*1*1*1', '+447911123456')).text).toMatch(/network isn't supported/);
    expect((await request(app).post(`/api/ussd?key=${USSD_KEY}`).type('form').send({ text: '' })).text).toMatch(/^END Something went wrong/);
  });

  it('marks the order failed when the MoMo prompt can’t be sent', async () => {
    momoReply = 'send_otp';
    const otp = await ussd('s-4', 'GCA24*2*1*1', '+233205550000').expect(200);
    expect(otp.text).toMatch(/needs an extra step/);
    expect(momo[momo.length - 1]).toMatchObject({ provider: 'vod', phone: '0205550000' });
    const [o1] = await withRequestDb(db, systemContext, (tx) => tx.select().from(s.orders).where(eq(s.orders.reference, ref())));
    expect(o1.status).toBe('failed');

    momoReply = new Error('Paystack down');
    const down = await ussd('s-5', 'GCA24*2*1*1').expect(200);
    expect(down.text).toMatch(/couldn't start the payment/);
    const [o2] = await withRequestDb(db, systemContext, (tx) => tx.select().from(s.orders).where(eq(s.orders.reference, ref())));
    expect(o2.status).toBe('failed');
    momoReply = 'pay_offline';
  });

  it('stops taking votes when voting is switched off', async () => {
    await call('patch', `/api/events/${eventId}`, orgA, { votingEnabled: false }).expect(200);
    expect((await ussd('s-6', 'GCA24')).text).toMatch(/^END No event is voting/);
    const web = await call('post', '/api/orders', undefined, { type: 'vote', eventId, categoryId, nomineeId: amaId, qty: 1, buyerEmail: 'fan@example.com' });
    expect(web.status).toBe(422);
  });
});
