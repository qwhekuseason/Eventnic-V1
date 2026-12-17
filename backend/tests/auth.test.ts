/**
 * Sign-in end to end over HTTP, against a real Postgres (PGlite) with the production
 * migrations and RLS. Email, SMS and Google are fakes that record what was sent.
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { withRequestDb, systemContext, type AppDatabase } from '../src/db/client';
import { createAuthRouter } from '../src/auth/routes';
import { createAdmin, normalizePhone, type AuthDeps } from '../src/auth/service';
import type { GoogleClient, GoogleProfile, Mailer, SmsSender } from '../src/auth/delivery';
import { base32Encode, seal, signPayload, totpAt, unseal, verifyPayload } from '../src/auth/crypto';

jest.setTimeout(120_000);

const ORIGIN = 'http://localhost:5173';
const APP_URL = 'https://eventnic.test';
const COOKIE = 'eventnic_session';

let client: PGlite;
let db: AppDatabase;
let clock = Date.now();
const mails: Array<{ to: string; subject: string; text: string }> = [];
const texts: Array<{ phone: string; message: string }> = [];
let nextGoogleProfile: GoogleProfile;

const mailer: Mailer = { async send(m) { mails.push(m); } };
const sms: SmsSender = { available: true, async send(phone, message) { texts.push({ phone, message }); } };
const google: GoogleClient = {
  authorizationUrl: (state) => `https://accounts.google.test/auth?state=${state}`,
  async exchange(code) {
    if (code !== 'good-code') throw new Error('bad code');
    return nextGoogleProfile;
  },
};

let deps: AuthDeps;
let app: express.Express;

const post = (url: string, body: object, cookie?: string) => {
  const r = request(app).post(url).set('Origin', ORIGIN).send(body);
  return cookie ? r.set('Cookie', cookie) : r;
};
const me = (cookie?: string) => {
  const r = request(app).get('/api/auth/me');
  return cookie ? r.set('Cookie', cookie) : r;
};
/** "eventnic_session=…" from a response, for the next request's Cookie header. */
const sessionCookie = (res: request.Response) => {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) throw new Error('no session cookie');
  return raw.split(';')[0];
};
const linkToken = (text: string) => decodeURIComponent(/token=([^\s&]+)/.exec(text)![1]);
const lastMailTo = (to: string) => [...mails].reverse().find((m) => m.to === to)!;
const lastCode = (phone: string) => /(\d{6})/.exec([...texts].reverse().find((t) => t.phone === phone)!.message)![1];

async function verifiedUser(email: string, password = 'correct horse battery') {
  await post('/api/auth/signup', { email, password, name: 'Test Person', role: 'ORGANIZER' }).expect(202);
  const res = await post('/api/auth/verify-email', { token: linkToken(lastMailTo(email).text) }).expect(200);
  return sessionCookie(res);
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s }) as unknown as AppDatabase;
  await migrate(drizzle(client), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
  deps = { db, secret: 'test-secret-that-is-at-least-32-characters-long', appUrl: APP_URL, mailer, sms, google, now: () => new Date(clock) };
  app = express();
  app.use('/api/auth', createAuthRouter({ deps, secureCookies: false, isAllowedOrigin: (o) => o === ORIGIN, rateLimits: false }));
});

afterAll(async () => {
  await client?.close();
});

describe('email and password', () => {
  it('signs up, requires email confirmation, then signs in with an HttpOnly cookie', async () => {
    const res = await post('/api/auth/signup', { email: 'Ama@Example.com', password: 'correct horse battery', name: 'Ama Mensah', role: 'ORGANIZER' });
    expect(res.status).toBe(202);
    const mail = lastMailTo('ama@example.com');
    expect(mail.subject).toMatch(/Confirm your email/);
    expect(mail.text).toContain(`${APP_URL}/verify-email?token=`);

    const early = await post('/api/auth/login', { email: 'ama@example.com', password: 'correct horse battery' });
    expect(early.status).toBe(403);
    expect(early.body.code).toBe('email_not_verified');

    const verified = await post('/api/auth/verify-email', { token: linkToken(mail.text) });
    expect(verified.status).toBe(200);
    expect(verified.body.user).toMatchObject({ email: 'ama@example.com', role: 'ORGANIZER', verificationStatus: 'PENDING', emailVerified: true });
    const setCookie = String(verified.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    const login = await post('/api/auth/login', { email: 'AMA@example.com ', password: 'correct horse battery' });
    expect(login.status).toBe(200);
    const meRes = await me(sessionCookie(login)).expect(200);
    expect(meRes.body.user.name).toBe('Ama Mensah');
    expect(meRes.headers['cache-control']).toBe('no-store');
  });

  it('cannot reuse an email confirmation link', async () => {
    await post('/api/auth/signup', { email: 'once@example.com', password: 'correct horse battery', name: 'Once', role: 'VENDOR' }).expect(202);
    const token = linkToken(lastMailTo('once@example.com').text);
    await post('/api/auth/verify-email', { token }).expect(200);
    const again = await post('/api/auth/verify-email', { token });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('invalid_link');
  });

  it('does not reveal whether an email is already registered', async () => {
    await verifiedUser('taken@example.com');
    const before = mails.length;
    const res = await post('/api/auth/signup', { email: 'taken@example.com', password: 'another long password', name: 'Intruder', role: 'VOTER' });
    expect(res.status).toBe(202);
    expect(mails.length).toBe(before + 1);
    expect(lastMailTo('taken@example.com').subject).toMatch(/already have an Eventnic account/);
    const rows = await withRequestDb(db, systemContext, (tx) => tx.select().from(s.users).where(eq(s.users.email, 'taken@example.com')));
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Test Person');
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await verifiedUser('known@example.com');
    const wrong = await post('/api/auth/login', { email: 'known@example.com', password: 'not the password' });
    const unknown = await post('/api/auth/login', { email: 'nobody@example.com', password: 'not the password' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
    expect(wrong.body.code).toBe('invalid_credentials');
  });

  it('locks the account for 15 minutes after 10 wrong passwords', async () => {
    await verifiedUser('locked@example.com');
    for (let i = 0; i < 10; i++) await post('/api/auth/login', { email: 'locked@example.com', password: `wrong password ${i}` }).expect(401);
    const res = await post('/api/auth/login', { email: 'locked@example.com', password: 'correct horse battery' });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('account_locked');
    clock += 16 * 60_000;
    await post('/api/auth/login', { email: 'locked@example.com', password: 'correct horse battery' }).expect(200);
  });

  it('rejects weak passwords and bad input with clear messages', async () => {
    const short = await post('/api/auth/signup', { email: 'weak@example.com', password: 'short', name: 'Weak', role: 'VOTER' });
    expect(short.status).toBe(422);
    expect(short.body.code).toBe('weak_password');
    const admin = await post('/api/auth/signup', { email: 'sneaky@example.com', password: 'correct horse battery', name: 'Sneaky', role: 'ADMIN' });
    expect(admin.status).toBe(422);
    const extra = await post('/api/auth/signup', { email: 'x@example.com', password: 'correct horse battery', name: 'X', role: 'VOTER', verificationStatus: 'VERIFIED' });
    expect(extra.status).toBe(422);
  });

  it('resets a forgotten password and signs out every device', async () => {
    const oldSession = await verifiedUser('forgot@example.com');
    const before = mails.length;
    await post('/api/auth/forgot-password', { email: 'ghost@example.com' }).expect(202);
    expect(mails.length).toBe(before);

    await post('/api/auth/forgot-password', { email: 'forgot@example.com' }).expect(202);
    const token = linkToken(lastMailTo('forgot@example.com').text);
    await post('/api/auth/reset-password', { token, password: 'a brand new passphrase' }).expect(200);

    await me(oldSession).expect(401);
    await post('/api/auth/login', { email: 'forgot@example.com', password: 'correct horse battery' }).expect(401);
    await post('/api/auth/login', { email: 'forgot@example.com', password: 'a brand new passphrase' }).expect(200);
    const reuse = await post('/api/auth/reset-password', { token, password: 'yet another passphrase' });
    expect(reuse.body.code).toBe('invalid_link');
  });

  it('expires reset links after an hour', async () => {
    await verifiedUser('slow@example.com');
    await post('/api/auth/forgot-password', { email: 'slow@example.com' }).expect(202);
    const token = linkToken(lastMailTo('slow@example.com').text);
    clock += 61 * 60_000;
    const res = await post('/api/auth/reset-password', { token, password: 'a brand new passphrase' });
    expect(res.status).toBe(400);
  });

  it('changes the password, keeping this device and signing out the others', async () => {
    const here = await verifiedUser('change@example.com');
    const elsewhere = sessionCookie(await post('/api/auth/login', { email: 'change@example.com', password: 'correct horse battery' }).expect(200));
    const wrong = await post('/api/auth/change-password', { currentPassword: 'nope nope nope', newPassword: 'a whole new passphrase' }, here);
    expect(wrong.status).toBe(403);
    await post('/api/auth/change-password', { currentPassword: 'correct horse battery', newPassword: 'a whole new passphrase' }, here).expect(200);
    await me(here).expect(200);
    await me(elsewhere).expect(401);
  });
});

describe('sessions', () => {
  it('signs out this device, or every device', async () => {
    const a = await verifiedUser('sessions@example.com');
    const b = sessionCookie(await post('/api/auth/login', { email: 'sessions@example.com', password: 'correct horse battery' }));
    const out = await post('/api/auth/logout', {}, a);
    expect(out.status).toBe(204);
    expect(String(out.headers['set-cookie'])).toMatch(/eventnic_session=;/);
    await me(a).expect(401);
    await me(b).expect(200);
    await post('/api/auth/logout-all', {}, b).expect(204);
    await me(b).expect(401);
  });

  it('ignores forged, expired and suspended sessions', async () => {
    await me(`${COOKIE}=forged-token-value`).expect(401);
    const cookie = await verifiedUser('expire@example.com');
    clock += 31 * 24 * 3600_000;
    await me(cookie).expect(401);

    const live = await verifiedUser('suspend@example.com');
    await withRequestDb(db, systemContext, (tx) => tx.update(s.users).set({ status: 'suspended' }).where(eq(s.users.email, 'suspend@example.com')));
    await me(live).expect(401);
    const login = await post('/api/auth/login', { email: 'suspend@example.com', password: 'correct horse battery' });
    expect(login.body.code).toBe('account_suspended');
  });

  it('stores only a hash of the session token', async () => {
    const cookie = await verifiedUser('hash@example.com');
    const token = cookie.split('=')[1];
    const rows = await withRequestDb(db, systemContext, (tx) => tx.select({ tokenHash: s.sessions.tokenHash }).from(s.sessions));
    expect(rows.some((r) => r.tokenHash === token)).toBe(false);
  });
});

describe('cross-site protection', () => {
  it('rejects state-changing requests from other sites or with no Origin', async () => {
    const evil = await request(app).post('/api/auth/login').set('Origin', 'https://evil.example').send({ email: 'a@b.co', password: 'x' });
    expect(evil.status).toBe(403);
    expect(evil.body.code).toBe('bad_origin');
    const none = await request(app).post('/api/auth/logout').send({});
    expect(none.status).toBe(403);
  });

  it('rate-limits repeated sign-in attempts per email', async () => {
    const limited = express();
    limited.use('/api/auth', createAuthRouter({ deps, secureCookies: false, isAllowedOrigin: (o) => o === ORIGIN }));
    let last = 0;
    for (let i = 0; i < 6; i++) {
      last = (await request(limited).post('/api/auth/login').set('Origin', ORIGIN).send({ email: 'rl@example.com', password: 'wrong wrong wrong' })).status;
    }
    expect(last).toBe(429);
  });
});

describe('phone codes', () => {
  it('normalizes Ghanaian and international numbers', () => {
    expect(normalizePhone('024 123 4567')).toBe('+233241234567');
    expect(normalizePhone('233241234567')).toBe('+233241234567');
    expect(normalizePhone('+233 24-123-4567')).toBe('+233241234567');
    expect(normalizePhone('+447911123456')).toBe('+447911123456');
    expect(normalizePhone('12345')).toBeNull();
  });

  it('creates an account on first sign-in once a name is given', async () => {
    await post('/api/auth/phone/start', { phone: '0241112222' }).expect(202);
    const code = lastCode('+233241112222');
    const wrong = await post('/api/auth/phone/verify', { phone: '0241112222', code: code === '000000' ? '111111' : '000000' });
    expect(wrong.body.code).toBe('invalid_code');

    const needsProfile = await post('/api/auth/phone/verify', { phone: '0241112222', code });
    expect(needsProfile.status).toBe(422);
    expect(needsProfile.body.code).toBe('profile_required');

    const done = await post('/api/auth/phone/verify', { phone: '0241112222', code, name: 'Kwesi', role: 'VOTER' });
    expect(done.status).toBe(200);
    expect(done.body.user).toMatchObject({ phone: '+233241112222', name: 'Kwesi', role: 'VOTER', phoneVerified: true });

    const reuse = await post('/api/auth/phone/verify', { phone: '0241112222', code, name: 'Kwesi', role: 'VOTER' });
    expect(reuse.status).toBe(400);
  });

  it('signs an existing number straight in', async () => {
    await post('/api/auth/phone/start', { phone: '0241112222' }).expect(202);
    const res = await post('/api/auth/phone/verify', { phone: '+233241112222', code: lastCode('+233241112222') });
    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe('Kwesi');
  });

  it('burns a code after 5 wrong guesses', async () => {
    await post('/api/auth/phone/start', { phone: '0243334444' }).expect(202);
    const code = lastCode('+233243334444');
    const wrongCode = code === '999999' ? '888888' : '999999';
    for (let i = 0; i < 5; i++) await post('/api/auth/phone/verify', { phone: '0243334444', code: wrongCode }).expect(400);
    const res = await post('/api/auth/phone/verify', { phone: '0243334444', code, name: 'Abena', role: 'VOTER' });
    expect(res.status).toBe(400);
  });

  it('sends at most 3 codes an hour to one number', async () => {
    await post('/api/auth/phone/start', { phone: '0245556666' }).expect(202);
    await post('/api/auth/phone/start', { phone: '0245556666' }).expect(202);
    await post('/api/auth/phone/start', { phone: '0245556666' }).expect(202);
    const fourth = await post('/api/auth/phone/start', { phone: '0245556666' });
    expect(fourth.status).toBe(429);
    expect(fourth.body.code).toBe('too_many_codes');
    const bad = await post('/api/auth/phone/start', { phone: '12345678901234567' });
    expect(bad.status).toBe(422);
  });
});

describe('Google sign-in', () => {
  const startGoogle = async (query = '') => {
    const res = await request(app).get(`/api/auth/google${query}`).expect(302);
    const state = new URL(res.headers.location).searchParams.get('state')!;
    const cookie = ([] as string[]).concat(res.headers['set-cookie']).find((c) => c.startsWith('eventnic_oauth='))!.split(';')[0];
    return { state, cookie };
  };

  it('creates an account and lands on the requested page', async () => {
    nextGoogleProfile = { sub: 'g-1', email: 'gina@example.com', emailVerified: true, name: 'Gina', picture: null };
    const { state, cookie } = await startGoogle('?role=VENDOR&next=/vendor/listings');
    const res = await request(app).get(`/api/auth/google/callback?code=good-code&state=${state}`).set('Cookie', cookie);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${APP_URL}/vendor/listings`);
    const meRes = await me(sessionCookie(res)).expect(200);
    expect(meRes.body.user).toMatchObject({ email: 'gina@example.com', role: 'VENDOR', emailVerified: true });
  });

  it('rejects a mismatched state and open redirects', async () => {
    const { cookie } = await startGoogle();
    const res = await request(app).get('/api/auth/google/callback?code=good-code&state=wrong').set('Cookie', cookie);
    expect(res.headers.location).toBe(`${APP_URL}/login?error=google_state`);

    nextGoogleProfile = { sub: 'g-2', email: 'redirect@example.com', emailVerified: true, name: 'R', picture: null };
    const started = await startGoogle('?next=//evil.example/steal');
    const ok = await request(app).get(`/api/auth/google/callback?code=good-code&state=${started.state}`).set('Cookie', started.cookie);
    expect(ok.headers.location).toBe(`${APP_URL}/`);
  });

  it('takes over an unconfirmed account registered with the same email', async () => {
    // Someone signed up with the owner's address but never confirmed it.
    await post('/api/auth/signup', { email: 'owner@example.com', password: 'attacker password', name: 'Attacker', role: 'ORGANIZER' }).expect(202);
    nextGoogleProfile = { sub: 'g-owner', email: 'owner@example.com', emailVerified: true, name: 'Owner', picture: null };
    const { state, cookie } = await startGoogle();
    await request(app).get(`/api/auth/google/callback?code=good-code&state=${state}`).set('Cookie', cookie).expect(302);
    const [user] = await withRequestDb(db, systemContext, (tx) => tx.select().from(s.users).where(eq(s.users.email, 'owner@example.com')));
    expect(user.passwordHash).toBeNull();
    const attacker = await post('/api/auth/login', { email: 'owner@example.com', password: 'attacker password' });
    expect(attacker.status).toBe(401);
  });

  it('refuses Google accounts without a verified email', async () => {
    nextGoogleProfile = { sub: 'g-3', email: 'unverified@example.com', emailVerified: false, name: 'U', picture: null };
    const { state, cookie } = await startGoogle();
    const res = await request(app).get(`/api/auth/google/callback?code=good-code&state=${state}`).set('Cookie', cookie);
    expect(res.headers.location).toBe(`${APP_URL}/login?error=google_email_unverified`);
  });
});

describe('admin two-factor', () => {
  let secret: string;
  let recovery: string[];

  it('forces a new admin to set up an authenticator before anything else', async () => {
    await createAdmin(deps, 'boss@example.com', 'Boss', 'admin passphrase 123');
    const login = await post('/api/auth/login', { email: 'boss@example.com', password: 'admin passphrase 123' }).expect(200);
    expect(login.body).toMatchObject({ mfaRequired: true, mfaSetupRequired: true });
    const cookie = sessionCookie(login);

    const blocked = await post('/api/auth/change-password', { currentPassword: 'admin passphrase 123', newPassword: 'another passphrase' }, cookie);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('two_factor_required');

    const setup = await post('/api/auth/2fa/setup', {}, cookie).expect(200);
    secret = setup.body.secret;
    expect(setup.body.otpauthUri).toContain('otpauth://totp/');
    const stored = await withRequestDb(db, systemContext, (tx) => tx.select({ enc: s.users.totpSecretEnc }).from(s.users).where(eq(s.users.email, 'boss@example.com')));
    expect(stored[0].enc).not.toContain(secret);

    const verified = await post('/api/auth/2fa/verify', { code: totpAt(secret, clock) }, cookie).expect(200);
    expect(verified.body.mfaRequired).toBe(false);
    expect(verified.body.recoveryCodes).toHaveLength(10);
    recovery = verified.body.recoveryCodes;
    await post('/api/auth/change-password', { currentPassword: 'admin passphrase 123', newPassword: 'admin passphrase 123' }, cookie).expect(200);
  });

  it('asks for a fresh code at every sign-in and refuses a replayed one', async () => {
    const usedCode = totpAt(secret, clock);
    const cookie = sessionCookie(await post('/api/auth/login', { email: 'boss@example.com', password: 'admin passphrase 123' }).expect(200));
    expect((await me(cookie)).body.mfaRequired).toBe(true);
    const replay = await post('/api/auth/2fa/verify', { code: usedCode }, cookie);
    expect(replay.status).toBe(400);
    clock += 30_000;
    await post('/api/auth/2fa/verify', { code: totpAt(secret, clock) }, cookie).expect(200);
    expect((await me(cookie)).body.mfaRequired).toBe(false);
  });

  it('accepts each recovery code once', async () => {
    const cookie = sessionCookie(await post('/api/auth/login', { email: 'boss@example.com', password: 'admin passphrase 123' }).expect(200));
    const first = await post('/api/auth/2fa/recovery', { code: recovery[0].toUpperCase() }, cookie).expect(200);
    expect(first.body.remaining).toBe(9);
    const other = sessionCookie(await post('/api/auth/login', { email: 'boss@example.com', password: 'admin passphrase 123' }).expect(200));
    const again = await post('/api/auth/2fa/recovery', { code: recovery[0] }, other);
    expect(again.status).toBe(400);
  });

  it('cannot restart setup without passing two-factor first', async () => {
    const cookie = sessionCookie(await post('/api/auth/login', { email: 'boss@example.com', password: 'admin passphrase 123' }).expect(200));
    const res = await post('/api/auth/2fa/setup', {}, cookie);
    expect(res.status).toBe(403);
  });
});

describe('crypto helpers', () => {
  it('matches the RFC 6238 TOTP test vector', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totpAt(secret, 59_000)).toBe('287082');
    expect(totpAt(secret, 1_111_111_109_000)).toBe('081804');
  });

  it('detects tampering with sealed values and signed cookies', () => {
    const key = 'another-test-secret-at-least-32-characters';
    const sealed = seal(key, 'JBSWY3DPEHPK3PXP');
    expect(unseal(key, sealed)).toBe('JBSWY3DPEHPK3PXP');
    const bytes = Buffer.from(sealed, 'base64url');
    bytes[bytes.length - 1] ^= 0x01; // flip one bit of the ciphertext
    expect(() => unseal(key, bytes.toString('base64url'))).toThrow();

    const signed = signPayload(key, { state: 'abc' }, 60);
    expect(verifyPayload<{ state: string }>(key, signed)?.state).toBe('abc');
    expect(verifyPayload(key, signed.replace(/^./, 'x'))).toBeNull();
    expect(verifyPayload('a-different-secret-at-least-32-characters', signed)).toBeNull();
  });
});
