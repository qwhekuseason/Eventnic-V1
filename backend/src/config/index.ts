import { readFileSync } from 'fs';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const DEFAULT_ORIGINS = ['http://localhost:5173', 'https://eventnic-v1-nw.vercel.app'];

const csv = (value: string | undefined) =>
  (value || '').split(',').map((item) => item.trim()).filter(Boolean);

/** Treats an empty variable as unset (Render and .env files often have `KEY=`). */
const optional = <T extends z.ZodType>(t: T) => z.preprocess((v) => (v === '' ? undefined : v), t.optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(5000), // 0 = any free port (tests)
  CORS_ORIGIN: z.string().optional(),
  /** Vercel project name; preview deployments look like https://<project>-<hash>-<team>.vercel.app */
  VERCEL_PROJECT: z.string().regex(/^[a-z0-9-]+$/).default('eventnic-v1'),
  APP_URL: z.string().url().default('https://eventnic-v1-nw.vercel.app'),
  PAYSTACK_SECRET_KEY: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),
  /** Neon pooled connection string for the API. Required in production. */
  DATABASE_URL: optional(z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL')),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  /** Signs auth cookies, keys code hashes and encrypts TOTP secrets. 32+ random characters. */
  AUTH_SECRET: optional(z.string().min(32, 'must be at least 32 characters')),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Defaults to APP_URL + /api/auth/google/callback (the Vercel rewrite to this API). */
  GOOGLE_REDIRECT_URL: optional(z.string().url()),
  /** 'log' prints codes to the server log (development only). */
  SMS_PROVIDER: z.enum(['log', 'africastalking']).default('log'),
  AT_USERNAME: z.string().optional(),
  AT_API_KEY: z.string().optional(),
  AT_SENDER_ID: z.string().optional(),
  /** Shared secret the USSD gateway sends as ?key=… (set it in the gateway's callback URL). */
  USSD_SECRET: optional(z.string().min(16)),
  /** Cloudinary, for signed direct image uploads. All three, or none (uploads switched off). */
  CLOUDINARY_CLOUD_NAME: optional(z.string().regex(/^[a-z0-9_-]+$/i, 'Cloud name only, not a URL')),
  CLOUDINARY_API_KEY: optional(z.string().min(5)),
  CLOUDINARY_API_SECRET: optional(z.string().min(10)),
  /** Firebase service account (the JSON file's contents, raw or base64) for the Neon backup. */
  FIREBASE_SERVICE_ACCOUNT_JSON: optional(z.string()),
  /** Older name for the same value, still read if the new one is unset. */
  FIREBASE_SERVICE_ACCOUNT_KEY_JSON: optional(z.string()),
  /** Local development only: path to the service account file (never commit the file). */
  FIREBASE_SERVICE_ACCOUNT_KEY_PATH: optional(z.string()),
  BACKUP_INTERVAL_HOURS: z.coerce.number().min(1).max(168).default(6),
  /** Run the backup on a schedule inside the server. Defaults to on in production only. */
  BACKUP_SCHEDULE: optional(z.enum(['on', 'off'])),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast on malformed configuration rather than misbehaving at runtime.
  const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  throw new Error(`Invalid environment configuration: ${problems}`);
}
const env = parsed.data;

if (env.NODE_ENV === 'production' && !env.PAYSTACK_SECRET_KEY) {
  throw new Error('PAYSTACK_SECRET_KEY must be set in production — payments cannot be verified without it.');
}

if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be set in production — all data lives in Postgres.');
}
if (env.NODE_ENV === 'production' && env.DATABASE_URL && !env.AUTH_SECRET) {
  throw new Error('AUTH_SECRET must be set in production when DATABASE_URL is set — sign-in cannot be secured without it.');
}
if (env.NODE_ENV === 'production' && env.SMS_PROVIDER === 'log' && env.DATABASE_URL) {
  // Not fatal: phone sign-in simply stays unavailable until an SMS provider is configured.
  console.warn('SMS_PROVIDER is "log" in production; phone sign-in codes will not be delivered.');
}

if (env.NODE_ENV === 'production' && !env.USSD_SECRET) {
  console.warn('USSD_SECRET is not set; the USSD endpoint will refuse requests in production.');
}

export interface BackupConfig {
  serviceAccount: { projectId: string; clientEmail: string; privateKey: string };
  intervalMs: number;
  scheduled: boolean;
}

/** Reads the service account without ever echoing its contents into an error or log. */
function parseServiceAccount(raw: string | undefined): BackupConfig['serviceAccount'] | null {
  if (!raw) return null;
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON (paste the whole service account file, or its base64).');
  }
  const { project_id: projectId, client_email: clientEmail, private_key: privateKey } = json;
  if (typeof projectId !== 'string' || typeof clientEmail !== 'string' || typeof privateKey !== 'string') {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing project_id, client_email or private_key.');
  }
  return { projectId, clientEmail, privateKey };
}

const readKeyFile = (file: string | undefined) => {
  if (!file) return undefined;
  try {
    return readFileSync(file, 'utf8');
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY_PATH points to a file that cannot be read.');
  }
};
const serviceAccount = parseServiceAccount(
  env.FIREBASE_SERVICE_ACCOUNT_JSON ?? env.FIREBASE_SERVICE_ACCOUNT_KEY_JSON ?? readKeyFile(env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH),
);
const backup: BackupConfig | null = serviceAccount
  ? {
      serviceAccount,
      intervalMs: env.BACKUP_INTERVAL_HOURS * 3_600_000,
      scheduled: (env.BACKUP_SCHEDULE ?? (env.NODE_ENV === 'production' ? 'on' : 'off')) === 'on',
    }
  : null;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const config = {
  env: env.NODE_ENV,
  port: env.PORT,
  appUrl: env.APP_URL,
  ussdSecret: env.USSD_SECRET ?? null,
  cloudinary: env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
    ? { cloudName: env.CLOUDINARY_CLOUD_NAME, apiKey: env.CLOUDINARY_API_KEY, apiSecret: env.CLOUDINARY_API_SECRET }
    : null,
  /** Exact origins allowed to call the API from a browser. */
  corsOrigins: env.CORS_ORIGIN ? csv(env.CORS_ORIGIN) : DEFAULT_ORIGINS,
  /** This project's Vercel preview deployments only — not every *.vercel.app site. */
  corsPreviewPattern: new RegExp(`^https://${escapeRegex(env.VERCEL_PROJECT)}(-[a-z0-9-]+)?\\.vercel\\.app$`),
  emailConfigured: Boolean(env.SMTP_USER && env.SMTP_PASS),
  paymentsConfigured: Boolean(env.PAYSTACK_SECRET_KEY),
  shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
  databaseUrl: env.DATABASE_URL,
  databasePoolMax: env.DATABASE_POOL_MAX,
  /** Neon → Firebase backup; null when no service account is configured. */
  backup,
  auth: {
    /** Development falls back to a per-process secret: sessions survive only until restart. */
    secret: env.AUTH_SECRET ?? (env.NODE_ENV === 'production' ? '' : `dev-only-${process.pid}-${Date.now()}-insecure-secret`),
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          redirectUrl: env.GOOGLE_REDIRECT_URL ?? `${env.APP_URL.replace(/\/$/, '')}/api/auth/google/callback`,
        }
      : null,
    sms: {
      provider: env.SMS_PROVIDER,
      africasTalking: env.AT_USERNAME && env.AT_API_KEY
        ? { username: env.AT_USERNAME, apiKey: env.AT_API_KEY, senderId: env.AT_SENDER_ID }
        : null,
    },
    secureCookies: env.NODE_ENV === 'production',
  },
};

/** Kept for older imports. */
export const isAllowedOrigin = (origin: string) =>
  config.corsOrigins.includes(origin) || config.corsPreviewPattern.test(origin);
