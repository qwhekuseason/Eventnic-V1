/**
 * Neon → Firebase backup: reads Postgres (PGlite with the real migrations and RLS) and writes to
 * an in-memory store, so nothing here touches Firebase.
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq, sql } from 'drizzle-orm';
import * as s from '../src/db/schema';
import { withRequestDb, systemContext, type AppDatabase } from '../src/db/client';
import { backupTables, runBackup, toDocument, type BackupRow, type BackupStore, type BackupSummary } from '../src/backup/neonBackup';

jest.setTimeout(60_000);

let client: PGlite;
let db: AppDatabase;
const ORG = '00000000-0000-4000-8000-0000000000aa';

/** In-memory stand-in for Firestore with the same contract. */
class MemoryStore implements BackupStore {
  docs = new Map<string, Map<string, Record<string, unknown>>>();
  watermarks: Record<string, number> = {};
  lease: { owner: string; until: number } | null = null;
  runs: BackupSummary[] = [];
  writes = 0;
  failOn: string | null = null;

  async acquireLease(owner: string, ttlMs: number) {
    if (this.lease && this.lease.owner !== owner && this.lease.until > Date.now()) return false;
    this.lease = { owner, until: Date.now() + ttlMs };
    return true;
  }
  async releaseLease(owner: string) {
    if (this.lease?.owner === owner) this.lease = null;
  }
  async readWatermarks() {
    return { ...this.watermarks };
  }
  async writeRows(table: string, rows: BackupRow[]) {
    if (this.failOn === table) throw new Error(`write to ${table} failed`);
    const t = this.docs.get(table) ?? new Map();
    for (const r of rows) t.set(r.id, r.data);
    this.docs.set(table, t);
    this.writes += rows.length;
  }
  async saveWatermark(table: string, throughMs: number) {
    this.watermarks[table] = throughMs;
  }
  async recordRun(summary: BackupSummary) {
    this.runs.push(summary);
  }
}

const system = <T>(fn: Parameters<typeof withRequestDb<T>>[2]) => withRequestDb(db, systemContext, fn);

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema: s }) as unknown as AppDatabase;
  await migrate(drizzle(client), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
  await system(async (tx) => {
    await tx.insert(s.users).values({
      id: ORG, email: 'org@test.local', name: 'Org', role: 'ORGANIZER',
      passwordHash: 'argon2-hash-value', totpSecretEnc: 'encrypted-totp', failedLogins: 2,
      payout: { method: 'momo', network: 'MTN', number: '0240000000' },
    });
    // One transaction, so all five share the same updated_at: paging must still see each once.
    await tx.insert(s.events).values([1, 2, 3, 4, 5].map((n) => ({
      organizerId: ORG, organizerName: 'Org', slug: `event-${n}`, title: `Event ${n}`,
      details: { agenda: [{ time: '10:00', title: 'Opening' }], coordinates: [5.6, -0.2] },
    })));
    await tx.insert(s.sessions).values({ userId: ORG, tokenHash: 'session-token-hash', expiresAt: new Date(Date.now() + 86_400_000) });
  });
});

afterAll(async () => {
  await client.close();
});

describe('what gets backed up', () => {
  it('skips credential tables and secret columns', () => {
    const specs = backupTables();
    const names = specs.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['users', 'events', 'orders', 'tickets', 'votes', 'marketplace_listings', 'withdrawal_requests']));
    expect(names).not.toEqual(expect.arrayContaining(['sessions']));
    expect(names).not.toContain('one_time_codes');
    expect(names).not.toContain('recovery_codes');

    // Guard for future columns: nothing that looks like a credential is ever copied. Only the
    // date 2FA was switched on is allowed through (it holds no secret).
    const allowed = new Set(['users.totp_enabled_at']);
    for (const spec of specs) {
      for (const column of Object.values(spec.columns)) {
        const name = `${spec.name}.${column.name}`;
        if (!allowed.has(name)) expect(name).not.toMatch(/hash|secret|token|password|totp/i);
      }
    }
  });

  it('stores JSON as text and drops oversized fields', () => {
    const events = backupTables().find((t) => t.name === 'events')!;
    const doc = toDocument(events, {
      id: 'e1', title: 'Big', details: { coordinates: [[1, 2]] }, coverUrl: `data:image/jpeg;base64,${'A'.repeat(1_200_000)}`,
    });
    expect(doc.details).toBe('{"coordinates":[[1,2]]}');
    expect(doc.coverUrl).toBeNull();
    expect(doc._omitted).toEqual(['coverUrl']);
    expect(doc.title).toBe('Big');
  });
});

describe('runBackup', () => {
  const store = new MemoryStore();

  it('copies every row once, through pages, without secrets', async () => {
    const summary = await runBackup(db, store, { pageSize: 2, overlapMs: 0 });
    expect(summary.status).toBe('ok');
    expect(summary.copied.events).toBe(5);
    expect(store.docs.get('events')!.size).toBe(5);
    expect(store.docs.has('sessions')).toBe(false);

    const user = store.docs.get('users')!.get(ORG)!;
    expect(user.email).toBe('org@test.local');
    expect(JSON.parse(user.payout as string)).toEqual({ method: 'momo', network: 'MTN', number: '0240000000' });
    for (const key of ['passwordHash', 'totpSecretEnc', 'failedLogins', 'lockedUntil']) expect(user).not.toHaveProperty(key);

    expect(store.watermarks.events).toBeGreaterThan(0);
    expect(store.lease).toBeNull();
    expect(store.runs.at(-1)?.status).toBe('ok');
  });

  it('copies only what changed on the next run', async () => {
    await new Promise((r) => setTimeout(r, 5));
    await system((tx) => tx.update(s.events).set({ title: 'Event 3 (renamed)' }).where(eq(s.events.slug, 'event-3')));
    const before = store.writes;

    const summary = await runBackup(db, store, { pageSize: 2, overlapMs: 0 });
    expect(summary.status).toBe('ok');
    expect(store.writes - before).toBe(1);
    const [row] = await system((tx) => tx.select({ id: s.events.id }).from(s.events).where(eq(s.events.slug, 'event-3')));
    expect(store.docs.get('events')!.get(row.id)!.title).toBe('Event 3 (renamed)');
  });

  it('re-reads the overlap window so late commits are not missed', async () => {
    const before = store.writes;
    const summary = await runBackup(db, store, { overlapMs: 60 * 60_000 });
    expect(summary.status).toBe('ok');
    expect(store.writes - before).toBeGreaterThanOrEqual(6); // the user and the five events again
  });

  it('skips the run while another one holds the lease', async () => {
    const busy = new MemoryStore();
    busy.lease = { owner: 'other-instance', until: Date.now() + 60_000 };
    const summary = await runBackup(db, busy);
    expect(summary.status).toBe('skipped');
    expect(busy.writes).toBe(0);
    expect(busy.lease?.owner).toBe('other-instance');
  });

  it('reports a failed write, keeps earlier watermarks and releases the lease', async () => {
    const flaky = new MemoryStore();
    flaky.failOn = 'events';
    const summary = await runBackup(db, flaky, { overlapMs: 0 });
    expect(summary.status).toBe('failed');
    expect(summary.error).toMatch(/write to events failed/);
    expect(flaky.watermarks.events).toBeUndefined();
    expect(flaky.lease).toBeNull();
    expect(flaky.runs.at(-1)?.status).toBe('failed');

    // The next run picks up where it stopped.
    flaky.failOn = null;
    expect((await runBackup(db, flaky, { overlapMs: 0 })).copied.events).toBe(5);
  });

  it('reads as the system role under RLS', async () => {
    // Sanity check that the reads above did not rely on a superuser connection.
    const result = (await system((tx) => tx.execute(sql`select current_user as role`))) as unknown as { rows: Array<{ role: string }> };
    expect(result.rows[0].role).toBe('eventnic_app');
  });
});
