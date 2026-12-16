import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const DEFAULT_ORIGINS = ['http://localhost:5173', 'https://eventnic-v1-nw.vercel.app'];

const csv = (value: string | undefined) =>
  (value || '').split(',').map((item) => item.trim()).filter(Boolean);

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

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const config = {
  env: env.NODE_ENV,
  port: env.PORT,
  appUrl: env.APP_URL,
  /** Exact origins allowed to call the API from a browser. */
  corsOrigins: env.CORS_ORIGIN ? csv(env.CORS_ORIGIN) : DEFAULT_ORIGINS,
  /** This project's Vercel preview deployments only — not every *.vercel.app site. */
  corsPreviewPattern: new RegExp(`^https://${escapeRegex(env.VERCEL_PROJECT)}(-[a-z0-9-]+)?\\.vercel\\.app$`),
  emailConfigured: Boolean(env.SMTP_USER && env.SMTP_PASS),
  paymentsConfigured: Boolean(env.PAYSTACK_SECRET_KEY),
  shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
};

/** Kept for older imports. */
export const isAllowedOrigin = (origin: string) =>
  config.corsOrigins.includes(origin) || config.corsPreviewPattern.test(origin);
