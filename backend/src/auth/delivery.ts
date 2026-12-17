/**
 * Outbound channels used by sign-in: email (SMTP), SMS (Africa's Talking) and Google OAuth.
 * Each is a small interface so tests can swap in fakes and nothing here talks to a database.
 */
import nodemailer from 'nodemailer';
import { createHash } from 'crypto';
import { logger } from '../lib/logger';

const OUTBOUND_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------
export interface Mailer {
  send(message: { to: string; subject: string; text: string; html: string }): Promise<void>;
}

export function createSmtpMailer(): Mailer {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    return {
      async send({ to, subject }) {
        // Never log the body: it contains sign-in links.
        logger.warn('Email is not configured (SMTP_USER/SMTP_PASS); message not sent', { subject, to_domain: to.split('@')[1] });
      },
    };
  }
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user, pass },
    connectionTimeout: OUTBOUND_TIMEOUT_MS,
    greetingTimeout: OUTBOUND_TIMEOUT_MS,
    socketTimeout: OUTBOUND_TIMEOUT_MS,
  });
  return {
    async send({ to, subject, text, html }) {
      await transporter.sendMail({ from: `"Eventnic" <${user}>`, to, subject, text, html });
    },
  };
}

// ---------------------------------------------------------------------------
// SMS
// ---------------------------------------------------------------------------
export interface SmsSender {
  /** False when no provider is configured; phone sign-in is then reported as unavailable. */
  readonly available: boolean;
  send(phone: string, message: string): Promise<void>;
}

export const unavailableSms: SmsSender = {
  available: false,
  async send() {
    throw new Error('SMS is not configured');
  },
};

/** Development only: writes the message to the server log instead of sending it. */
export const logSms: SmsSender = {
  available: true,
  async send(phone, message) {
    logger.info('SMS (not sent, SMS_PROVIDER=log)', { phone_tail: phone.slice(-3), message });
  },
};

export function createAfricasTalkingSms(opts: { username: string; apiKey: string; senderId?: string }): SmsSender {
  const host = opts.username === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
  return {
    available: true,
    async send(phone, message) {
      const body = new URLSearchParams({ username: opts.username, to: phone, message });
      if (opts.senderId) body.set('from', opts.senderId);
      const res = await fetch(`${host}/version1/messaging`, {
        method: 'POST',
        headers: { apiKey: opts.apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`SMS provider returned ${res.status}`);
      const data = (await res.json().catch(() => null)) as { SMSMessageData?: { Recipients?: Array<{ status?: string }> } } | null;
      const status = data?.SMSMessageData?.Recipients?.[0]?.status;
      if (status && status !== 'Success') throw new Error(`SMS was not accepted: ${status}`);
    },
  };
}

// ---------------------------------------------------------------------------
// Google (OAuth 2.0 authorization code + PKCE, OpenID Connect)
// ---------------------------------------------------------------------------
export interface GoogleProfile {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

export interface GoogleClient {
  authorizationUrl(state: string, codeVerifier: string): string;
  exchange(code: string, codeVerifier: string): Promise<GoogleProfile>;
}

export const pkceChallenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

export function createGoogleClient(opts: { clientId: string; clientSecret: string; redirectUrl: string }): GoogleClient {
  return {
    authorizationUrl(state, codeVerifier) {
      const params = new URLSearchParams({
        client_id: opts.clientId,
        redirect_uri: opts.redirectUrl,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: pkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
    },
    async exchange(code, codeVerifier) {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          code,
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
          redirect_uri: opts.redirectUrl,
          grant_type: 'authorization_code',
          code_verifier: codeVerifier,
        }),
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
      const { id_token: idToken } = (await res.json()) as { id_token?: string };
      if (!idToken) throw new Error('Google did not return an ID token');
      // The token came straight from Google's token endpoint over TLS, which OpenID Connect
      // (Core §3.1.3.7) accepts in place of signature checking; we still check the claims.
      const claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
      const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
      if (!issuerOk || claims.aud !== opts.clientId || typeof claims.sub !== 'string' || Number(claims.exp) * 1000 < Date.now()) {
        throw new Error('Google ID token failed validation');
      }
      return {
        sub: claims.sub,
        email: typeof claims.email === 'string' ? claims.email.toLowerCase() : null,
        emailVerified: claims.email_verified === true,
        name: typeof claims.name === 'string' ? claims.name : null,
        picture: typeof claims.picture === 'string' ? claims.picture : null,
      };
    },
  };
}
