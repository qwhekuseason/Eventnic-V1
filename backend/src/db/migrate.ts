/**
 * Applies drizzle/ migrations (schema + RLS) to Neon.
 *
 *   DATABASE_URL_OWNER=<owner connection string> npm run db:migrate
 *
 * Uses the owner (direct, non-pooled) connection, which can create roles and policies.
 * The API itself only ever uses DATABASE_URL and runs as eventnic_app.
 */
import path from 'path';
import dotenv from 'dotenv';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

dotenv.config({ quiet: true }); // local runs read backend/.env; on Render the env is already set

/**
 * DDL should bypass Neon's PgBouncer pooler. If only the pooled DATABASE_URL is set, use the
 * same credentials on the direct host (Neon's pooled host is the direct host + "-pooler").
 */
function ownerUrl(): string {
  if (process.env.DATABASE_URL_OWNER) return process.env.DATABASE_URL_OWNER;
  const pooled = process.env.DATABASE_URL;
  if (!pooled) throw new Error('Set DATABASE_URL_OWNER (or DATABASE_URL) to the Neon connection string');
  const u = new URL(pooled);
  u.hostname = u.hostname.replace('-pooler.', '.');
  return u.toString();
}

async function main() {
  const url = ownerUrl();
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: path.join(__dirname, '..', '..', 'drizzle') });
    console.log('Migrations applied');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
