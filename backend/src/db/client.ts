/**
 * Postgres (Neon) access with row-level security.
 *
 * All queries go through `withRequestDb`, which opens a transaction, drops to the
 * `eventnic_app` role and records who is asking. RLS policies in drizzle/0001_rls.sql read
 * those settings, so a bug in a route handler cannot leak another user's rows.
 */
import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { config } from '../config';

export type Schema = typeof schema;
/** Any drizzle Postgres database (node-postgres in production, PGlite in tests). */
export type AppDatabase = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

export const DB_ROLES = ['anon', 'system', 'ADMIN', 'ORGANIZER', 'NOMINEE', 'VOTER', 'VENDOR'] as const;
export type DbRole = (typeof DB_ROLES)[number];

export interface DbContext {
  /** The signed-in user, or null when signed out / system work. */
  userId: string | null;
  /** Set from the server-side session, never from client input. */
  role: DbRole;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shorthands for the common contexts. */
export const anonContext: DbContext = { userId: null, role: 'anon' };
/** Server-only work (payment finalisation, webhooks, USSD, sign-in). Use sparingly. */
export const systemContext: DbContext = { userId: null, role: 'system' };

/**
 * Runs `fn` in a transaction scoped to `ctx`. Settings are transaction-local (`SET LOCAL`,
 * `set_config(..., true)`), so a pooled connection never carries one request's identity
 * into the next.
 */
export async function withRequestDb<T>(db: AppDatabase, ctx: DbContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!DB_ROLES.includes(ctx.role)) throw new Error(`Unknown database role: ${String(ctx.role)}`);
  if (ctx.userId !== null && !UUID.test(ctx.userId)) throw new Error('userId must be a uuid');
  if (ctx.role !== 'anon' && ctx.role !== 'system' && ctx.userId === null) {
    throw new Error(`role ${ctx.role} needs a userId`);
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role eventnic_app`);
    await tx.execute(sql`select set_config('app.user_id', ${ctx.userId ?? ''}, true), set_config('app.role', ${ctx.role}, true)`);
    return fn(tx);
  });
}

// ---------------------------------------------------------------------------
// Production pool (lazy, so the Firebase-backed app keeps working without DATABASE_URL)
// ---------------------------------------------------------------------------
let pool: Pool | null = null;
let database: AppDatabase | null = null;

export const isDatabaseConfigured = () => Boolean(config.databaseUrl);

export function getDb(): AppDatabase {
  if (database) return database;
  if (!config.databaseUrl) throw new Error('DATABASE_URL is not set');
  pool = new Pool({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    // Neon suspends idle compute; waking it plus the TLS handshake can take several seconds.
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    // Server-side guards so a slow query or a stuck transaction cannot hold a connection forever.
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 15_000,
  });
  database = drizzle(pool, { schema }) as unknown as AppDatabase;
  return database;
}

/** Readiness probe: one round trip, no RLS context needed. */
export async function pingDb(): Promise<void> {
  await getDb().execute(sql`select 1`);
}

export async function closeDb(): Promise<void> {
  const p = pool;
  pool = null;
  database = null;
  if (p) await p.end();
}
