/**
 * Eventnic sign-in: email + password (with verification and reset), phone codes, Google, and
 * two-factor (TOTP + recovery codes, required for admins), backed by opaque database sessions.
 *
 * Framework-free: routes.ts maps HTTP onto these functions. Every query runs through
 * withRequestDb with the `system` role, because sign-in happens before anyone is identified;
 * the row-level guards still stop any other role from touching these columns.
 */
import { and, desc, eq, gt, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import * as s from '../db/schema';
import { withRequestDb, systemContext, type AppDatabase, type Tx } from '../db/client';
import type { GoogleClient, Mailer, SmsSender } from './delivery';
import {
  codeHash, newTotpSecret, otpauthUri, randomDigits, randomToken, seal, sha256, unseal, verifyTotp,
} from './crypto';

// ---------------------------------------------------------------------------
// Types & errors
// ---------------------------------------------------------------------------
export interface AuthDeps {
  db: AppDatabase;
  secret: string;
  appUrl: string;
  mailer: Mailer;
  sms: SmsSender;
  google: GoogleClient | null;
  now?: () => Date;
}

export type SignupRole = 'ORGANIZER' | 'VENDOR' | 'VOTER';
export const SIGNUP_ROLES: readonly SignupRole[] = ['ORGANIZER', 'VENDOR', 'VOTER'];

/** A failure the user should see. `code` is stable for the frontend to branch on. */
export class AuthError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export interface PublicUser {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  role: s.User['role'];
  verificationStatus: s.User['verificationStatus'];
  emailVerified: boolean;
  phoneVerified: boolean;
  twoFactorEnabled: boolean;
  avatarUrl: string | null;
}

export interface SessionInfo {
  sessionId: string;
  user: PublicUser;
  /** True once a two-factor check passed in this session (or the user has none and isn't an admin). */
  mfaPassed: boolean;
  /** Admins must pass two-factor before they can do anything else. */
  mfaRequired: boolean;
}

export interface SignedIn {
  token: string;
  expiresAt: Date;
  session: SessionInfo;
}

interface ClientInfo {
  ip?: string | null;
  userAgent?: string | null;
}

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------
const SESSION_TTL_MS = 30 * 24 * 3600_000;
const ADMIN_SESSION_TTL_MS = 12 * 3600_000;
const SESSION_TOUCH_MS = 5 * 60_000;
const EMAIL_VERIFY_TTL_MS = 24 * 3600_000;
const RESET_TTL_MS = 3600_000;
const PHONE_CODE_TTL_MS = 5 * 60_000;
const PHONE_CODES_PER_HOUR = 3;
const MAX_CODE_ATTEMPTS = 5;
const LOCK_AFTER_FAILURES = 10;
const LOCK_MS = 15 * 60_000;
const RECOVERY_CODE_COUNT = 10;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

/** OWASP-recommended argon2id parameters (19 MiB, 2 passes). */
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
// Verified against when the email is unknown, so both paths take the same time.
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= argonHash('not-a-real-password-0000', ARGON));

const nowOf = (deps: AuthDeps) => (deps.now ? deps.now() : new Date());
const sys = <T>(deps: AuthDeps, fn: (tx: Tx) => Promise<T>) => withRequestDb(deps.db, systemContext, fn);

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * Accepts Ghana numbers in local (024 123 4567) or international form, and other countries in
 * E.164 (+44…). Returns E.164 or null.
 */
export function normalizePhone(input: string): string | null {
  const raw = input.replace(/[\s().-]/g, '');
  if (/^0\d{9}$/.test(raw)) return `+233${raw.slice(1)}`;
  if (/^233\d{9}$/.test(raw)) return `+${raw}`;
  if (/^\+233\d{9}$/.test(raw)) return raw;
  if (/^\+[1-9]\d{7,14}$/.test(raw)) return raw;
  return null;
}

function assertPasswordAllowed(password: string, email?: string | null) {
  if (password.length < PASSWORD_MIN) {
    throw new AuthError(422, 'weak_password', `Use at least ${PASSWORD_MIN} characters for your password.`);
  }
  if (password.length > PASSWORD_MAX) {
    throw new AuthError(422, 'weak_password', `Passwords can be at most ${PASSWORD_MAX} characters.`);
  }
  if (email && password.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length >= 4) {
    throw new AuthError(422, 'weak_password', 'Your password should not contain your email address.');
  }
}

const toPublicUser = (u: s.User): PublicUser => ({
  id: u.id,
  email: u.email,
  phone: u.phone,
  name: u.name,
  role: u.role,
  verificationStatus: u.verificationStatus,
  emailVerified: Boolean(u.emailVerifiedAt),
  phoneVerified: Boolean(u.phoneVerifiedAt),
  twoFactorEnabled: Boolean(u.totpEnabledAt),
  avatarUrl: u.avatarUrl,
});

/** Organizers wait for an admin to approve them; everyone else can start straight away. */
const initialVerification = (role: SignupRole) => (role === 'ORGANIZER' ? 'PENDING' : 'VERIFIED') as s.User['verificationStatus'];

const sessionInfo = (sessionId: string, user: s.User, mfaPassed: boolean): SessionInfo => {
  const needsMfa = user.role === 'ADMIN' || Boolean(user.totpEnabledAt);
  const passed = needsMfa ? mfaPassed : true;
  return { sessionId, user: toPublicUser(user), mfaPassed: passed, mfaRequired: needsMfa && !passed };
};

const link = (deps: AuthDeps, path: string, token: string) =>
  `${deps.appUrl.replace(/\/$/, '')}${path}?token=${encodeURIComponent(token)}`;

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function emailBody(greetingName: string, lines: string[], action?: { label: string; url: string }) {
  const text = [`Hi ${greetingName},`, '', ...lines, ...(action ? ['', `${action.label}: ${action.url}`] : []), '', '— Eventnic'].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1c1b1f;max-width:520px">
<p>Hi ${escapeHtml(greetingName)},</p>${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}
${action ? `<p><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#5b3fd6;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${escapeHtml(action.label)}</a></p>` : ''}
<p style="color:#6b6880;font-size:13px">If you didn't ask for this, you can ignore this email.</p><p>— Eventnic</p></div>`;
  return { text, html };
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
/**
 * Links nominee profiles an organizer created with this person's verified email or phone, so
 * nominees get their dashboard just by signing in. A voter who claims one becomes a nominee.
 * Runs in the sign-in (system) transaction.
 */
export async function claimNomineeProfiles(tx: Tx, user: s.User): Promise<s.User> {
  const matches: SQL[] = [];
  if (user.email && user.emailVerifiedAt) matches.push(eq(s.nominees.email, user.email));
  if (user.phone && user.phoneVerifiedAt) matches.push(eq(s.nominees.phone, user.phone));
  if (!matches.length) return user;
  const claimed = await tx.update(s.nominees).set({ userId: user.id })
    .where(and(isNull(s.nominees.userId), or(...matches))).returning({ id: s.nominees.id });
  if (!claimed.length || user.role !== 'VOTER') return user;
  const [updated] = await tx.update(s.users).set({ role: 'NOMINEE' }).where(eq(s.users.id, user.id)).returning();
  return updated ?? user;
}

async function createSession(deps: AuthDeps, tx: Tx, initialUser: s.User, mfaPassed: boolean, client: ClientInfo): Promise<SignedIn> {
  const user = await claimNomineeProfiles(tx, initialUser);
  const token = randomToken();
  const now = nowOf(deps);
  const expiresAt = new Date(now.getTime() + (user.role === 'ADMIN' ? ADMIN_SESSION_TTL_MS : SESSION_TTL_MS));
  const [row] = await tx.insert(s.sessions).values({
    userId: user.id,
    tokenHash: sha256(token),
    mfaPassed,
    ip: client.ip ?? null,
    userAgent: client.userAgent?.slice(0, 300) ?? null,
    expiresAt,
  }).returning({ id: s.sessions.id });
  return { token, expiresAt, session: sessionInfo(row.id, user, mfaPassed) };
}

/** Looks up a session cookie. Returns null for unknown, expired or suspended sessions. */
export async function resolveSession(deps: AuthDeps, token: string | undefined): Promise<SessionInfo | null> {
  if (!token || token.length > 200) return null;
  return sys(deps, async (tx) => {
    const now = nowOf(deps);
    const [row] = await tx
      .select({ session: s.sessions, user: s.users })
      .from(s.sessions)
      .innerJoin(s.users, eq(s.users.id, s.sessions.userId))
      .where(eq(s.sessions.tokenHash, sha256(token)))
      .limit(1);
    if (!row || row.session.expiresAt <= now || row.user.status !== 'active') return null;
    if (now.getTime() - row.session.lastSeenAt.getTime() > SESSION_TOUCH_MS) {
      await tx.update(s.sessions).set({ lastSeenAt: now }).where(eq(s.sessions.id, row.session.id));
    }
    return sessionInfo(row.session.id, row.user, row.session.mfaPassed);
  });
}

export async function logout(deps: AuthDeps, sessionId: string) {
  await sys(deps, (tx) => tx.delete(s.sessions).where(eq(s.sessions.id, sessionId)));
}

export async function logoutEverywhere(deps: AuthDeps, userId: string) {
  await sys(deps, (tx) => tx.delete(s.sessions).where(eq(s.sessions.userId, userId)));
}

/** Housekeeping: drop expired sessions and spent codes. Safe to call on a timer. */
export async function purgeExpired(deps: AuthDeps) {
  const now = nowOf(deps);
  await sys(deps, async (tx) => {
    await tx.delete(s.sessions).where(lt(s.sessions.expiresAt, now));
    await tx.delete(s.oneTimeCodes).where(or(lt(s.oneTimeCodes.expiresAt, now), sql`${s.oneTimeCodes.consumedAt} is not null`));
  });
}

// ---------------------------------------------------------------------------
// One-time codes (email links and SMS codes)
// ---------------------------------------------------------------------------
type Purpose = s.OneTimeCode['purpose'];

async function issueLinkToken(deps: AuthDeps, tx: Tx, purpose: Purpose, user: s.User, ttlMs: number) {
  const token = randomToken();
  // Only the newest link of each kind works.
  await tx.update(s.oneTimeCodes).set({ consumedAt: nowOf(deps) })
    .where(and(eq(s.oneTimeCodes.purpose, purpose), eq(s.oneTimeCodes.userId, user.id), isNull(s.oneTimeCodes.consumedAt)));
  await tx.insert(s.oneTimeCodes).values({
    purpose,
    target: user.email!,
    userId: user.id,
    codeHash: codeHash(deps.secret, purpose, '', token),
    expiresAt: new Date(nowOf(deps).getTime() + ttlMs),
  });
  return token;
}

/** Finds and consumes a valid link token, returning its user. */
async function consumeLinkToken(deps: AuthDeps, tx: Tx, purpose: Purpose, token: string): Promise<s.User> {
  const invalid = new AuthError(400, 'invalid_link', 'This link is invalid or has expired. Please request a new one.');
  if (!token || token.length > 100) throw invalid;
  const now = nowOf(deps);
  const [row] = await tx.select().from(s.oneTimeCodes)
    .where(and(
      eq(s.oneTimeCodes.codeHash, codeHash(deps.secret, purpose, '', token)),
      eq(s.oneTimeCodes.purpose, purpose),
      isNull(s.oneTimeCodes.consumedAt),
      gt(s.oneTimeCodes.expiresAt, now),
    ))
    .for('update')
    .limit(1);
  if (!row?.userId) throw invalid;
  await tx.update(s.oneTimeCodes).set({ consumedAt: now }).where(eq(s.oneTimeCodes.id, row.id));
  const [user] = await tx.select().from(s.users).where(eq(s.users.id, row.userId)).limit(1);
  if (!user) throw invalid;
  return user;
}

// ---------------------------------------------------------------------------
// Email + password
// ---------------------------------------------------------------------------
export interface SignupInput {
  email: string;
  password: string;
  name: string;
  role: SignupRole;
}

/**
 * Creates an unverified account and emails a verification link. The response is the same
 * whether or not the email was already registered, so signup can't be used to test emails;
 * an existing owner gets a "you already have an account" email instead.
 */
export async function signup(deps: AuthDeps, input: SignupInput): Promise<void> {
  const email = normalizeEmail(input.email);
  assertPasswordAllowed(input.password, email);
  if (!SIGNUP_ROLES.includes(input.role)) throw new AuthError(422, 'invalid_role', 'Choose an account type.');
  const passwordHash = await argonHash(input.password, ARGON);

  const outcome = await sys(deps, async (tx) => {
    const [existing] = await tx.select().from(s.users).where(eq(s.users.email, email)).limit(1);
    if (existing) return { kind: 'exists' as const, user: existing };
    const [user] = await tx.insert(s.users).values({
      email,
      name: input.name.trim(),
      role: input.role,
      passwordHash,
      verificationStatus: initialVerification(input.role),
    }).returning();
    const token = await issueLinkToken(deps, tx, 'verify_email', user, EMAIL_VERIFY_TTL_MS);
    return { kind: 'created' as const, user, token };
  });

  if (outcome.kind === 'created') {
    await deps.mailer.send({
      to: email,
      subject: 'Confirm your email for Eventnic',
      ...emailBody(outcome.user.name, ['Confirm your email address to finish setting up your Eventnic account. The link works for 24 hours.'],
        { label: 'Confirm my email', url: link(deps, '/verify-email', outcome.token) }),
    });
  } else {
    await deps.mailer.send({
      to: email,
      subject: 'You already have an Eventnic account',
      ...emailBody(outcome.user.name, ['Someone tried to create a new Eventnic account with this email address, but you already have one.', 'If that was you, sign in instead, or reset your password if you have forgotten it.'],
        { label: 'Sign in', url: `${deps.appUrl.replace(/\/$/, '')}/login` }),
    });
  }
}

/** Sends a fresh verification link if the account exists and is still unverified. */
export async function resendVerification(deps: AuthDeps, rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const result = await sys(deps, async (tx) => {
    const [user] = await tx.select().from(s.users).where(eq(s.users.email, email)).limit(1);
    if (!user || user.emailVerifiedAt) return null;
    return { user, token: await issueLinkToken(deps, tx, 'verify_email', user, EMAIL_VERIFY_TTL_MS) };
  });
  if (!result) return;
  await deps.mailer.send({
    to: email,
    subject: 'Confirm your email for Eventnic',
    ...emailBody(result.user.name, ['Here is a new link to confirm your email address. It works for 24 hours.'],
      { label: 'Confirm my email', url: link(deps, '/verify-email', result.token) }),
  });
}

/** Confirms the email and signs the user in. */
export async function verifyEmail(deps: AuthDeps, token: string, client: ClientInfo): Promise<SignedIn> {
  return sys(deps, async (tx) => {
    const user = await consumeLinkToken(deps, tx, 'verify_email', token);
    const [updated] = await tx.update(s.users)
      .set({ emailVerifiedAt: user.emailVerifiedAt ?? nowOf(deps) })
      .where(eq(s.users.id, user.id)).returning();
    if (updated.status !== 'active') throw new AuthError(403, 'account_suspended', 'This account has been suspended. Contact support for help.');
    return createSession(deps, tx, updated, false, client);
  });
}

export async function login(deps: AuthDeps, rawEmail: string, password: string, client: ClientInfo): Promise<SignedIn> {
  const email = normalizeEmail(rawEmail);
  const wrong = new AuthError(401, 'invalid_credentials', 'Email or password is incorrect.');
  if (password.length > PASSWORD_MAX) throw wrong;

  const [user] = await sys(deps, (tx) => tx.select().from(s.users).where(eq(s.users.email, email)).limit(1));
  if (!user?.passwordHash) {
    await argonVerify(await getDummyHash(), password).catch(() => false);
    throw wrong;
  }
  const now = nowOf(deps);
  if (user.lockedUntil && user.lockedUntil > now) {
    throw new AuthError(429, 'account_locked', 'Too many failed attempts. Try again in 15 minutes, or reset your password.');
  }
  const ok = await argonVerify(user.passwordHash, password).catch(() => false);
  if (!ok) {
    await sys(deps, (tx) => tx.update(s.users).set({
      failedLogins: sql`${s.users.failedLogins} + 1`,
      lockedUntil: sql`case when ${s.users.failedLogins} + 1 >= ${LOCK_AFTER_FAILURES} then ${new Date(now.getTime() + LOCK_MS).toISOString()}::timestamptz else null end`,
    }).where(eq(s.users.id, user.id)));
    throw wrong;
  }
  // The password was right, so it's safe to say why sign-in can't continue.
  if (user.status !== 'active') throw new AuthError(403, 'account_suspended', 'This account has been suspended. Contact support for help.');
  if (!user.emailVerifiedAt) {
    throw new AuthError(403, 'email_not_verified', 'Confirm your email first. We can send you a new link.');
  }
  return sys(deps, async (tx) => {
    const [fresh] = await tx.update(s.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(s.users.id, user.id)).returning();
    return createSession(deps, tx, fresh, false, client);
  });
}

/** Always succeeds from the caller's point of view; emails a reset link if the account exists. */
export async function forgotPassword(deps: AuthDeps, rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const result = await sys(deps, async (tx) => {
    const [user] = await tx.select().from(s.users).where(eq(s.users.email, email)).limit(1);
    if (!user || user.status !== 'active') return null;
    return { user, token: await issueLinkToken(deps, tx, 'reset_password', user, RESET_TTL_MS) };
  });
  if (!result) return;
  await deps.mailer.send({
    to: email,
    subject: 'Reset your Eventnic password',
    ...emailBody(result.user.name, ['We received a request to reset your Eventnic password. The link works for 1 hour.'],
      { label: 'Choose a new password', url: link(deps, '/reset-password', result.token) }),
  });
}

/** Sets a new password, confirms the email (the link proved ownership) and signs out everywhere. */
export async function resetPassword(deps: AuthDeps, token: string, newPassword: string): Promise<void> {
  const passwordHash = await argonHash(newPassword.slice(0, PASSWORD_MAX + 1), ARGON);
  await sys(deps, async (tx) => {
    const user = await consumeLinkToken(deps, tx, 'reset_password', token);
    assertPasswordAllowed(newPassword, user.email);
    await tx.update(s.users).set({
      passwordHash,
      emailVerifiedAt: user.emailVerifiedAt ?? nowOf(deps),
      failedLogins: 0,
      lockedUntil: null,
    }).where(eq(s.users.id, user.id));
    await tx.delete(s.sessions).where(eq(s.sessions.userId, user.id));
  });
}

/** Changes the password of a signed-in user after re-checking the current one. */
export async function changePassword(deps: AuthDeps, userId: string, currentSessionId: string, current: string, next: string): Promise<void> {
  const [user] = await sys(deps, (tx) => tx.select().from(s.users).where(eq(s.users.id, userId)).limit(1));
  if (!user) throw new AuthError(401, 'not_signed_in', 'Please sign in again.');
  if (user.passwordHash && !(await argonVerify(user.passwordHash, current).catch(() => false))) {
    throw new AuthError(403, 'invalid_credentials', 'Your current password is incorrect.');
  }
  assertPasswordAllowed(next, user.email);
  const passwordHash = await argonHash(next, ARGON);
  await sys(deps, async (tx) => {
    await tx.update(s.users).set({ passwordHash }).where(eq(s.users.id, userId));
    // Keep this device signed in; sign out every other one.
    await tx.delete(s.sessions).where(and(eq(s.sessions.userId, userId), sql`${s.sessions.id} <> ${currentSessionId}`));
  });
}

// ---------------------------------------------------------------------------
// Phone codes
// ---------------------------------------------------------------------------
export async function startPhoneLogin(deps: AuthDeps, rawPhone: string): Promise<void> {
  if (!deps.sms.available) throw new AuthError(503, 'sms_unavailable', 'Phone sign-in is not available right now. Use email or Google instead.');
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new AuthError(422, 'invalid_phone', 'Enter a valid phone number, for example 024 123 4567.');
  const code = randomDigits();
  const now = nowOf(deps);

  await sys(deps, async (tx) => {
    const [{ recent }] = await tx.select({ recent: sql<number>`count(*)::int` }).from(s.oneTimeCodes)
      .where(and(eq(s.oneTimeCodes.purpose, 'phone_login'), eq(s.oneTimeCodes.target, phone), gt(s.oneTimeCodes.createdAt, new Date(now.getTime() - 3600_000))));
    if (recent >= PHONE_CODES_PER_HOUR) {
      throw new AuthError(429, 'too_many_codes', 'Too many codes sent to this number. Try again in an hour.');
    }
    await tx.update(s.oneTimeCodes).set({ consumedAt: now })
      .where(and(eq(s.oneTimeCodes.purpose, 'phone_login'), eq(s.oneTimeCodes.target, phone), isNull(s.oneTimeCodes.consumedAt)));
    await tx.insert(s.oneTimeCodes).values({
      purpose: 'phone_login',
      target: phone,
      codeHash: codeHash(deps.secret, 'phone_login', phone, code),
      expiresAt: new Date(now.getTime() + PHONE_CODE_TTL_MS),
      createdAt: now,
    });
  });
  await deps.sms.send(phone, `Your Eventnic code is ${code}. It expires in 5 minutes. Don't share it with anyone.`);
}

export interface PhoneVerifyInput {
  phone: string;
  code: string;
  /** Needed only the first time a number signs in, to create the account. */
  name?: string;
  role?: SignupRole;
}

export async function verifyPhoneLogin(deps: AuthDeps, input: PhoneVerifyInput, client: ClientInfo): Promise<SignedIn> {
  const phone = normalizePhone(input.phone);
  const invalid = new AuthError(400, 'invalid_code', 'That code is wrong or has expired. Request a new one.');
  if (!phone || !/^\d{6}$/.test(input.code)) throw invalid;
  const now = nowOf(deps);

  // Attempts are counted in their own transaction so a wrong guess is recorded even though
  // the request then fails.
  const codeRow = await sys(deps, async (tx) => {
    const [row] = await tx.select().from(s.oneTimeCodes)
      .where(and(eq(s.oneTimeCodes.purpose, 'phone_login'), eq(s.oneTimeCodes.target, phone), isNull(s.oneTimeCodes.consumedAt), gt(s.oneTimeCodes.expiresAt, now)))
      .orderBy(desc(s.oneTimeCodes.createdAt))
      .for('update')
      .limit(1);
    if (!row || row.attempts >= MAX_CODE_ATTEMPTS) return null;
    if (row.codeHash !== codeHash(deps.secret, 'phone_login', phone, input.code)) {
      await tx.update(s.oneTimeCodes).set({ attempts: row.attempts + 1 }).where(eq(s.oneTimeCodes.id, row.id));
      return null;
    }
    return row;
  });
  if (!codeRow) throw invalid;

  return sys(deps, async (tx) => {
    let [user] = await tx.select().from(s.users).where(eq(s.users.phone, phone)).limit(1);
    if (!user) {
      const name = input.name?.trim();
      if (!name || !input.role || !SIGNUP_ROLES.includes(input.role)) {
        // The code stays valid so the user can add their name and submit again.
        throw new AuthError(422, 'profile_required', 'Tell us your name and account type to finish creating your account.');
      }
      [user] = await tx.insert(s.users).values({
        phone, name, role: input.role, phoneVerifiedAt: now, verificationStatus: initialVerification(input.role),
      }).returning();
    } else if (!user.phoneVerifiedAt) {
      [user] = await tx.update(s.users).set({ phoneVerifiedAt: now }).where(eq(s.users.id, user.id)).returning();
    }
    const [consumed] = await tx.update(s.oneTimeCodes).set({ consumedAt: now })
      .where(and(eq(s.oneTimeCodes.id, codeRow.id), isNull(s.oneTimeCodes.consumedAt))).returning({ id: s.oneTimeCodes.id });
    if (!consumed) throw invalid; // used by a parallel request
    if (user.status !== 'active') throw new AuthError(403, 'account_suspended', 'This account has been suspended. Contact support for help.');
    return createSession(deps, tx, user, false, client);
  });
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------
/**
 * Signs in with a Google profile. Matches an existing link first, then a verified email. When
 * an email match was never verified, its password is removed and its sessions revoked, so
 * someone who pre-registered that address can't keep access to the real owner's account.
 */
export async function signInWithGoogle(deps: AuthDeps, profile: { sub: string; email: string | null; emailVerified: boolean; name: string | null; picture: string | null }, role: SignupRole | undefined, client: ClientInfo): Promise<SignedIn> {
  return sys(deps, async (tx) => {
    const now = nowOf(deps);
    const [linked] = await tx.select({ user: s.users }).from(s.authIdentities)
      .innerJoin(s.users, eq(s.users.id, s.authIdentities.userId))
      .where(and(eq(s.authIdentities.provider, 'google'), eq(s.authIdentities.providerUserId, profile.sub))).limit(1);
    let user = linked?.user;

    if (!user) {
      if (!profile.email || !profile.emailVerified) {
        throw new AuthError(400, 'google_email_unverified', 'Your Google account has no verified email address. Use another sign-in method.');
      }
      const [byEmail] = await tx.select().from(s.users).where(eq(s.users.email, profile.email)).limit(1);
      if (byEmail) {
        if (!byEmail.emailVerifiedAt) {
          await tx.delete(s.sessions).where(eq(s.sessions.userId, byEmail.id));
          [user] = await tx.update(s.users).set({ emailVerifiedAt: now, passwordHash: null, failedLogins: 0, lockedUntil: null })
            .where(eq(s.users.id, byEmail.id)).returning();
        } else {
          user = byEmail;
        }
      } else {
        const accountRole = role && SIGNUP_ROLES.includes(role) ? role : 'VOTER';
        [user] = await tx.insert(s.users).values({
          email: profile.email,
          name: profile.name?.trim() || profile.email.split('@')[0],
          role: accountRole,
          emailVerifiedAt: now,
          avatarUrl: profile.picture,
          verificationStatus: initialVerification(accountRole),
        }).returning();
      }
      await tx.insert(s.authIdentities).values({ userId: user.id, provider: 'google', providerUserId: profile.sub });
    }
    if (user.status !== 'active') throw new AuthError(403, 'account_suspended', 'This account has been suspended. Contact support for help.');
    return createSession(deps, tx, user, false, client);
  });
}

// ---------------------------------------------------------------------------
// Two-factor (TOTP + recovery codes)
// ---------------------------------------------------------------------------
async function loadUser(deps: AuthDeps, tx: Tx, userId: string) {
  const [user] = await tx.select().from(s.users).where(eq(s.users.id, userId)).for('update').limit(1);
  if (!user) throw new AuthError(401, 'not_signed_in', 'Please sign in again.');
  return user;
}

/** Starts (or restarts, if never confirmed) authenticator-app setup. */
export async function startTwoFactorSetup(deps: AuthDeps, userId: string): Promise<{ secret: string; otpauthUri: string }> {
  return sys(deps, async (tx) => {
    const user = await loadUser(deps, tx, userId);
    if (user.totpEnabledAt) throw new AuthError(409, 'two_factor_enabled', 'Two-factor sign-in is already on for this account.');
    const secret = newTotpSecret();
    await tx.update(s.users).set({ totpSecretEnc: seal(deps.secret, secret), totpLastStep: null }).where(eq(s.users.id, userId));
    return { secret, otpauthUri: otpauthUri(secret, user.email ?? user.phone ?? user.name) };
  });
}

const recoveryHash = (deps: AuthDeps, userId: string, code: string) =>
  codeHash(deps.secret, 'recovery', userId, code.replace(/[\s-]/g, '').toLowerCase());

/**
 * Checks an authenticator code. The first success turns two-factor on and returns recovery
 * codes (shown once). Every success marks the current session as two-factor verified.
 */
export async function verifyTwoFactor(deps: AuthDeps, userId: string, sessionId: string, code: string): Promise<{ recoveryCodes?: string[] }> {
  return sys(deps, async (tx) => {
    const user = await loadUser(deps, tx, userId);
    if (!user.totpSecretEnc) throw new AuthError(409, 'two_factor_not_set_up', 'Set up two-factor sign-in first.');
    const step = verifyTotp(unseal(deps.secret, user.totpSecretEnc), code.trim(), nowOf(deps).getTime());
    if (step === null || (user.totpLastStep !== null && step <= user.totpLastStep)) {
      throw new AuthError(400, 'invalid_code', 'That code is wrong or was already used. Wait for the next code and try again.');
    }
    const enabling = !user.totpEnabledAt;
    await tx.update(s.users).set({ totpLastStep: step, ...(enabling ? { totpEnabledAt: nowOf(deps) } : {}) }).where(eq(s.users.id, userId));
    await tx.update(s.sessions).set({ mfaPassed: true }).where(and(eq(s.sessions.id, sessionId), eq(s.sessions.userId, userId)));
    if (!enabling) return {};

    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
      const raw = randomToken(8).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10).toLowerCase().padEnd(10, '0');
      return `${raw.slice(0, 5)}-${raw.slice(5)}`;
    });
    await tx.delete(s.recoveryCodes).where(eq(s.recoveryCodes.userId, userId));
    await tx.insert(s.recoveryCodes).values(codes.map((c) => ({ userId, codeHash: recoveryHash(deps, userId, c) })));
    return { recoveryCodes: codes };
  });
}

/** Uses one recovery code in place of an authenticator code. */
export async function useRecoveryCode(deps: AuthDeps, userId: string, sessionId: string, code: string): Promise<{ remaining: number }> {
  return sys(deps, async (tx) => {
    const user = await loadUser(deps, tx, userId);
    if (!user.totpEnabledAt) throw new AuthError(409, 'two_factor_not_set_up', 'Two-factor sign-in is not on for this account.');
    const [used] = await tx.update(s.recoveryCodes).set({ usedAt: nowOf(deps) })
      .where(and(eq(s.recoveryCodes.userId, userId), eq(s.recoveryCodes.codeHash, recoveryHash(deps, userId, code)), isNull(s.recoveryCodes.usedAt)))
      .returning({ id: s.recoveryCodes.id });
    if (!used) throw new AuthError(400, 'invalid_code', 'That recovery code is wrong or was already used.');
    await tx.update(s.sessions).set({ mfaPassed: true }).where(and(eq(s.sessions.id, sessionId), eq(s.sessions.userId, userId)));
    const [{ remaining }] = await tx.select({ remaining: sql<number>`count(*)::int` }).from(s.recoveryCodes)
      .where(and(eq(s.recoveryCodes.userId, userId), isNull(s.recoveryCodes.usedAt)));
    return { remaining };
  });
}

/** Seeds the first admin (CLI only). The password is prompted for, never stored in the repo. */
/**
 * Operator-only password reset for an existing admin, run from a terminal with database access.
 * Clears any lockout and signs the admin out everywhere. Two-factor stays as it was.
 */
export async function resetAdminPassword(deps: AuthDeps, rawEmail: string, password: string): Promise<PublicUser> {
  const email = normalizeEmail(rawEmail);
  assertPasswordAllowed(password, email);
  const passwordHash = await argonHash(password, ARGON);
  return sys(deps, async (tx) => {
    const [user] = await tx.select().from(s.users).where(eq(s.users.email, email)).limit(1);
    if (!user || user.role !== 'ADMIN') throw new AuthError(404, 'not_found', 'No admin account uses that email.');
    const [updated] = await tx.update(s.users)
      .set({ passwordHash, failedLogins: 0, lockedUntil: null })
      .where(eq(s.users.id, user.id))
      .returning();
    await tx.delete(s.sessions).where(eq(s.sessions.userId, user.id));
    return toPublicUser(updated);
  });
}

export async function createAdmin(deps: AuthDeps, rawEmail: string, name: string, password: string): Promise<PublicUser> {
  const email = normalizeEmail(rawEmail);
  assertPasswordAllowed(password, email);
  const passwordHash = await argonHash(password, ARGON);
  return sys(deps, async (tx) => {
    const [user] = await tx.insert(s.users).values({
      email, name, role: 'ADMIN', passwordHash, emailVerifiedAt: nowOf(deps), verificationStatus: 'VERIFIED',
    }).returning();
    return toPublicUser(user);
  });
}
