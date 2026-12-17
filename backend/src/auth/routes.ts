/**
 * /api/auth — HTTP layer for sign-in. Validates input, applies rate limits and the Origin
 * check, sets cookies, and maps AuthError to problem+json responses with a stable `code`.
 */
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { logger } from '../lib/logger';
import { randomToken, signPayload, verifyPayload } from './crypto';
import {
  AuthError, PASSWORD_MAX, SIGNUP_ROLES, changePassword, forgotPassword, login, logout, logoutEverywhere, resendVerification,
  resetPassword, resolveSession, signInWithGoogle, signup, startPhoneLogin, startTwoFactorSetup, useRecoveryCode,
  verifyEmail, verifyPhoneLogin, verifyTwoFactor, type AuthDeps, type SessionInfo, type SignedIn, type SignupRole,
} from './service';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by sessionMiddleware when a valid session cookie is present. */
    auth?: SessionInfo;
  }
}

export interface AuthRouterOptions {
  deps: AuthDeps;
  secureCookies: boolean;
  isAllowedOrigin: (origin: string) => boolean;
  /** Turn off in tests that aren't about rate limiting. */
  rateLimits?: boolean;
}

const SESSION_COOKIE_SECURE = '__Host-eventnic_session';
const SESSION_COOKIE_DEV = 'eventnic_session';
const OAUTH_COOKIE = 'eventnic_oauth';

export const sessionCookieName = (secure: boolean) => (secure ? SESSION_COOKIE_SECURE : SESSION_COOKIE_DEV);

/** Minimal cookie parser (avoids another dependency). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Attaches req.auth from the session cookie. Never fails the request. */
export const sessionMiddleware = (deps: AuthDeps, secureCookies: boolean) =>
  async (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.auth = (await resolveSession(deps, readCookie(req, sessionCookieName(secureCookies)))) ?? undefined;
    } catch (err) {
      logger.error('Session lookup failed', err as Error);
    }
    next();
  };

/** 401 unless signed in; 403 `two_factor_required` while an admin hasn't passed two-factor. */
export const requireSession = (opts: { allowPendingMfa?: boolean } = {}) => (req: Request, res: Response, next: NextFunction) => {
  if (!req.auth) {
    res.status(401).json({ error: 'Please sign in to continue.', code: 'not_signed_in' });
    return;
  }
  if (req.auth.mfaRequired && !opts.allowPendingMfa) {
    res.status(403).json({ error: 'Enter your two-factor code to continue.', code: 'two_factor_required' });
    return;
  }
  next();
};

/**
 * CSRF defence for cookie-authenticated requests: state-changing requests must come from one of
 * our own origins. Browsers always send Origin on cross-site POSTs, so a missing header is
 * rejected too.
 */
export const requireSameOrigin = (isAllowedOrigin: (o: string) => boolean) => (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.get('origin');
  if (!origin || !isAllowedOrigin(origin)) {
    res.status(403).json({ error: 'This request did not come from the Eventnic site.', code: 'bad_origin' });
    return;
  }
  next();
};

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------
const email = z.string().trim().max(254).email('Enter a valid email address.');
const password = z.string().min(1, 'Enter your password.').max(PASSWORD_MAX + 1);
const name = z.string().trim().min(2, 'Enter your name.').max(100);
const role = z.enum(SIGNUP_ROLES as [SignupRole, ...SignupRole[]]);
const token = z.string().min(10).max(100);

const schemas = {
  signup: z.object({ email, password, name, role }).strict(),
  login: z.object({ email, password }).strict(),
  emailOnly: z.object({ email }).strict(),
  token: z.object({ token }).strict(),
  reset: z.object({ token, password }).strict(),
  changePassword: z.object({ currentPassword: z.string().max(PASSWORD_MAX + 1).default(''), newPassword: password }).strict(),
  phoneStart: z.object({ phone: z.string().trim().min(9).max(20) }).strict(),
  phoneVerify: z.object({ phone: z.string().trim().min(9).max(20), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.'), name: name.optional(), role: role.optional() }).strict(),
  totp: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your app.') }).strict(),
  recovery: z.object({ code: z.string().trim().min(10).max(12) }).strict(),
};

function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new AuthError(422, 'invalid_input', issues[0]?.message ?? 'Some fields are missing or invalid.', { issues });
  }
  return parsed.data;
}

/** Only same-site relative paths, so `next` can't be used to bounce users to another site. */
const safeNext = (value: unknown) =>
  typeof value === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(value) && !value.includes('\\') ? value : '/';

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
export function createAuthRouter(opts: AuthRouterOptions): Router {
  const { deps, secureCookies } = opts;
  const router = Router();
  const cookieName = sessionCookieName(secureCookies);
  const limitsOn = opts.rateLimits !== false;

  const limiter = (windowMs: number, limit: number, key?: (req: Request) => string) =>
    limitsOn
      ? rateLimit({
          windowMs,
          limit,
          standardHeaders: 'draft-7',
          legacyHeaders: false,
          keyGenerator: key ?? ((req) => ipKeyGenerator(req.ip ?? '')),
          handler: (_req, res) => {
            res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.', code: 'rate_limited' });
          },
        })
      : (_req: Request, _res: Response, next: NextFunction) => next();

  const emailKey = (req: Request) =>
    `${ipKeyGenerator(req.ip ?? '')}|${typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''}`;
  const loginLimit = limiter(15 * 60_000, 5, emailKey);
  const emailSendLimit = limiter(60 * 60_000, 5);
  const codeCheckLimit = limiter(15 * 60_000, 10);
  const phoneSendLimit = limiter(60 * 60_000, 10);

  router.use(express.json({ limit: '10kb' }));
  router.use(requireSameOrigin(opts.isAllowedOrigin));
  router.use(sessionMiddleware(deps, secureCookies));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const client = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null });

  const setSessionCookie = (res: Response, signedIn: SignedIn) => {
    res.cookie(cookieName, signedIn.token, {
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'lax',
      path: '/',
      expires: signedIn.expiresAt,
    });
  };
  const clearSessionCookie = (res: Response) => {
    res.clearCookie(cookieName, { httpOnly: true, secure: secureCookies, sameSite: 'lax', path: '/' });
  };
  const sessionBody = (session: SessionInfo) => ({
    user: session.user,
    mfaRequired: session.mfaRequired,
    /** Admins without an authenticator yet must set one up before continuing. */
    mfaSetupRequired: session.mfaRequired && !session.user.twoFactorEnabled,
  });

  /** Wraps a handler so AuthError becomes a clean response and anything else goes to the error handler. */
  const handle = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
        return;
      }
      next(err);
    }
  };

  router.get('/me', (req, res) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Not signed in.', code: 'not_signed_in' });
      return;
    }
    res.json(sessionBody(req.auth));
  });

  router.get('/providers', (_req, res) => {
    res.json({ password: true, google: Boolean(deps.google), phone: deps.sms.available });
  });

  router.post('/signup', emailSendLimit, handle(async (req, res) => {
    await signup(deps, parse(schemas.signup, req.body));
    res.status(202).json({ status: 'verification_sent', message: 'Check your email for a link to confirm your account.' });
  }));

  router.post('/resend-verification', emailSendLimit, handle(async (req, res) => {
    await resendVerification(deps, parse(schemas.emailOnly, req.body).email);
    res.status(202).json({ status: 'sent', message: 'If that account needs confirming, we have sent a new link.' });
  }));

  router.post('/verify-email', codeCheckLimit, handle(async (req, res) => {
    const signedIn = await verifyEmail(deps, parse(schemas.token, req.body).token, client(req));
    setSessionCookie(res, signedIn);
    res.json(sessionBody(signedIn.session));
  }));

  router.post('/login', loginLimit, handle(async (req, res) => {
    const body = parse(schemas.login, req.body);
    const signedIn = await login(deps, body.email, body.password, client(req));
    setSessionCookie(res, signedIn);
    res.json(sessionBody(signedIn.session));
  }));

  router.post('/forgot-password', emailSendLimit, handle(async (req, res) => {
    await forgotPassword(deps, parse(schemas.emailOnly, req.body).email);
    res.status(202).json({ status: 'sent', message: 'If an account uses that email, we have sent a reset link.' });
  }));

  router.post('/reset-password', codeCheckLimit, handle(async (req, res) => {
    const body = parse(schemas.reset, req.body);
    await resetPassword(deps, body.token, body.password);
    clearSessionCookie(res);
    res.json({ status: 'password_reset', message: 'Your password has been changed. Sign in with your new password.' });
  }));

  router.post('/change-password', requireSession(), handle(async (req, res) => {
    const body = parse(schemas.changePassword, req.body);
    await changePassword(deps, req.auth!.user.id, req.auth!.sessionId, body.currentPassword, body.newPassword);
    res.json({ status: 'password_changed' });
  }));

  router.post('/logout', handle(async (req, res) => {
    if (req.auth) await logout(deps, req.auth.sessionId);
    clearSessionCookie(res);
    res.status(204).end();
  }));

  router.post('/logout-all', requireSession({ allowPendingMfa: true }), handle(async (req, res) => {
    await logoutEverywhere(deps, req.auth!.user.id);
    clearSessionCookie(res);
    res.status(204).end();
  }));

  // Phone ----------------------------------------------------------------
  router.post('/phone/start', phoneSendLimit, handle(async (req, res) => {
    await startPhoneLogin(deps, parse(schemas.phoneStart, req.body).phone);
    res.status(202).json({ status: 'code_sent', message: 'We have sent a 6-digit code to your phone.' });
  }));

  router.post('/phone/verify', codeCheckLimit, handle(async (req, res) => {
    const signedIn = await verifyPhoneLogin(deps, parse(schemas.phoneVerify, req.body), client(req));
    setSessionCookie(res, signedIn);
    res.json(sessionBody(signedIn.session));
  }));

  // Google ---------------------------------------------------------------
  router.get('/google', (req, res) => {
    if (!deps.google) {
      res.status(503).json({ error: 'Google sign-in is not available right now.', code: 'google_unavailable' });
      return;
    }
    const roleParam = typeof req.query.role === 'string' && (SIGNUP_ROLES as readonly string[]).includes(req.query.role) ? req.query.role : undefined;
    const state = randomToken(16);
    const verifier = randomToken(48);
    res.cookie(OAUTH_COOKIE, signPayload(deps.secret, { state, verifier, role: roleParam, next: safeNext(req.query.next) }, 600), {
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'lax', // must survive the top-level redirect back from Google
      path: '/api/auth/google',
      maxAge: 600_000,
    });
    res.redirect(302, deps.google.authorizationUrl(state, verifier));
  });

  router.get('/google/callback', async (req, res) => {
    const app = deps.appUrl.replace(/\/$/, '');
    const fail = (code: string) => res.redirect(302, `${app}/login?error=${encodeURIComponent(code)}`);
    const saved = verifyPayload<{ state: string; verifier: string; role?: SignupRole; next: string }>(deps.secret, readCookie(req, OAUTH_COOKIE));
    res.clearCookie(OAUTH_COOKIE, { httpOnly: true, secure: secureCookies, sameSite: 'lax', path: '/api/auth/google' });

    if (!deps.google) return fail('google_unavailable');
    if (typeof req.query.error === 'string') return fail('google_cancelled');
    if (!saved || typeof req.query.state !== 'string' || req.query.state !== saved.state || typeof req.query.code !== 'string') {
      return fail('google_state');
    }
    try {
      const profile = await deps.google.exchange(req.query.code, saved.verifier);
      const signedIn = await signInWithGoogle(deps, profile, saved.role, client(req));
      setSessionCookie(res, signedIn);
      const dest = signedIn.session.mfaRequired ? '/two-factor' : saved.next;
      res.redirect(302, `${app}${dest}`);
    } catch (err) {
      if (err instanceof AuthError) return fail(err.code);
      logger.error('Google sign-in failed', err as Error);
      return fail('google_failed');
    }
  });

  // Two-factor -----------------------------------------------------------
  router.post('/2fa/setup', requireSession({ allowPendingMfa: true }), handle(async (req, res) => {
    // Once two-factor is on, changing it needs a verified session.
    if (req.auth!.user.twoFactorEnabled && req.auth!.mfaRequired) {
      throw new AuthError(403, 'two_factor_required', 'Enter your two-factor code to continue.');
    }
    res.json(await startTwoFactorSetup(deps, req.auth!.user.id));
  }));

  router.post('/2fa/verify', codeCheckLimit, requireSession({ allowPendingMfa: true }), handle(async (req, res) => {
    const result = await verifyTwoFactor(deps, req.auth!.user.id, req.auth!.sessionId, parse(schemas.totp, req.body).code);
    const session = await resolveSession(deps, readCookie(req, cookieName));
    res.json({ ...sessionBody(session!), ...result });
  }));

  router.post('/2fa/recovery', codeCheckLimit, requireSession({ allowPendingMfa: true }), handle(async (req, res) => {
    const result = await useRecoveryCode(deps, req.auth!.user.id, req.auth!.sessionId, parse(schemas.recovery, req.body).code);
    const session = await resolveSession(deps, readCookie(req, cookieName));
    res.json({ ...sessionBody(session!), ...result });
  }));

  return router;
}
