/**
 * Copies Neon (Postgres) data into Firebase as an off-site backup.
 *
 * - Incremental: each table keeps a watermark (the newest `updated_at` copied). A run re-reads a
 *   short overlap window before it, so rows from transactions that committed late are not missed;
 *   writes are idempotent (same document id), so re-copying is harmless.
 * - Secrets never leave Postgres: sessions, one-time codes and recovery codes are skipped, and so
 *   are password hashes, TOTP secrets and lockout counters on users.
 * - Deletes are not mirrored: a row removed in Neon stays in the backup with its last values.
 * - Reads run in short `system` transactions; Firestore writes happen between them, never inside.
 */
import { getTableColumns, getTableName, isTable, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../db/schema';
import { systemContext, withRequestDb, type AppDatabase } from '../db/client';

/** Tables that hold credentials or short-lived auth state: never backed up. */
export const SKIPPED_TABLES = new Set(['sessions', 'one_time_codes', 'recovery_codes']);

/** Columns kept out of the backup, by table (Drizzle property names). */
export const SKIPPED_COLUMNS: Record<string, string[]> = {
  users: ['passwordHash', 'totpSecretEnc', 'totpLastStep', 'failedLogins', 'lockedUntil'],
};

export interface BackupRow {
  id: string;
  data: Record<string, unknown>;
}

export interface BackupStore {
  /** Takes the run lease; false when another run holds an unexpired one. */
  acquireLease(owner: string, ttlMs: number): Promise<boolean>;
  releaseLease(owner: string): Promise<void>;
  /** Table → newest `updated_at` copied so far (epoch ms). */
  readWatermarks(): Promise<Record<string, number>>;
  writeRows(table: string, rows: BackupRow[]): Promise<void>;
  saveWatermark(table: string, throughMs: number): Promise<void>;
  recordRun(summary: BackupSummary): Promise<void>;
}

export interface BackupSummary {
  status: 'ok' | 'failed' | 'skipped';
  startedAt: number;
  finishedAt: number;
  /** Rows written per table this run. */
  copied: Record<string, number>;
  error?: string;
}

export interface TableSpec {
  name: string;
  table: PgTable;
  /** Primary key column (`id`, or `key` for platform_settings). */
  pk: PgColumn;
  updatedAt: PgColumn;
  /** Columns copied, by Drizzle property name. */
  columns: Record<string, PgColumn>;
}

/** Every table in the schema except the skipped ones, with secret columns removed. */
export function backupTables(): TableSpec[] {
  const specs: TableSpec[] = [];
  for (const value of Object.values(schema)) {
    if (!isTable(value)) continue;
    const table = value as PgTable;
    const name = getTableName(table);
    if (SKIPPED_TABLES.has(name)) continue;
    const all = getTableColumns(table) as Record<string, PgColumn>;
    const skip = new Set(SKIPPED_COLUMNS[name] ?? []);
    const columns = Object.fromEntries(Object.entries(all).filter(([k]) => !skip.has(k)));
    const pk = Object.values(all).find((c) => c.primary);
    const updatedAt = all.updatedAt;
    if (!pk || !updatedAt) throw new Error(`Table ${name} needs a primary key and updated_at to be backed up`);
    specs.push({ name, table, pk, updatedAt, columns });
  }
  return specs;
}

/** Firestore allows 1 MiB per document; leave room for field names and overhead. */
const MAX_DOC_CHARS = 900_000;
const LARGE_FIELD_CHARS = 50_000;

/**
 * Turns a row into a Firestore-safe document. JSON columns are stored as JSON text (Firestore
 * rejects nested arrays), and when a row is too big (inline images), its largest text fields
 * are dropped and listed in `_omitted`.
 */
export function toDocument(spec: TableSpec, row: Record<string, unknown>): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(spec.columns)) {
    const v = row[key];
    doc[key] = v === undefined ? null : column.dataType === 'json' && v !== null ? JSON.stringify(v) : v;
  }
  const size = (o: Record<string, unknown>) => JSON.stringify(o).length;
  if (size(doc) > MAX_DOC_CHARS) {
    const omitted: string[] = [];
    const big = Object.entries(doc)
      .filter(([, v]) => typeof v === 'string' && v.length > LARGE_FIELD_CHARS)
      .sort(([, a], [, b]) => (b as string).length - (a as string).length);
    for (const [key] of big) {
      if (size(doc) <= MAX_DOC_CHARS) break;
      doc[key] = null;
      omitted.push(key);
    }
    doc._omitted = omitted;
  }
  return doc;
}

export interface RunOptions {
  /** Rows per read (one short transaction each). */
  pageSize?: number;
  /** How far before the watermark each run starts again. */
  overlapMs?: number;
  leaseMs?: number;
  owner?: string;
  now?: () => number;
  tables?: TableSpec[];
}

const DEFAULTS = { pageSize: 500, overlapMs: 10 * 60_000, leaseMs: 30 * 60_000 };

/** One backup pass over every table. Never throws: failures come back in the summary. */
export async function runBackup(db: AppDatabase, store: BackupStore, opts: RunOptions = {}): Promise<BackupSummary> {
  const now = opts.now ?? Date.now;
  const pageSize = opts.pageSize ?? DEFAULTS.pageSize;
  const overlapMs = opts.overlapMs ?? DEFAULTS.overlapMs;
  const owner = opts.owner ?? `backup-${process.pid}-${now()}`;
  const startedAt = now();
  const copied: Record<string, number> = {};

  if (!(await store.acquireLease(owner, opts.leaseMs ?? DEFAULTS.leaseMs))) {
    return { status: 'skipped', startedAt, finishedAt: now(), copied };
  }

  let summary: BackupSummary;
  try {
    const watermarks = await store.readWatermarks();
    for (const spec of opts.tables ?? backupTables()) {
      copied[spec.name] = await copyTable(db, store, spec, watermarks[spec.name], pageSize, overlapMs);
    }
    summary = { status: 'ok', startedAt, finishedAt: now(), copied };
  } catch (err) {
    summary = { status: 'failed', startedAt, finishedAt: now(), copied, error: err instanceof Error ? err.message : String(err) };
  }
  try {
    await store.recordRun(summary);
  } finally {
    await store.releaseLease(owner);
  }
  return summary;
}

async function copyTable(db: AppDatabase, store: BackupStore, spec: TableSpec, watermark: number | undefined, pageSize: number, overlapMs: number) {
  const since = new Date(Math.max(0, (watermark ?? 0) - overlapMs));
  const select = { ...spec.columns, _cursorTs: sql<string>`${spec.updatedAt}::text`, _cursorId: sql<string>`${spec.pk}::text` };
  let cursor: { ts: string; id: string } | null = null;
  let total = 0;

  for (;;) {
    const after: { ts: string; id: string } | null = cursor;
    const where = after
      ? sql`(${spec.updatedAt}, ${spec.pk}::text) > (${after.ts}::timestamptz, ${after.id})`
      : sql`${spec.updatedAt} > ${since.toISOString()}::timestamptz`;
    const rows = await withRequestDb(db, systemContext, (tx) =>
      tx.select(select).from(spec.table).where(where)
        .orderBy(spec.updatedAt, sql`${spec.pk}::text`)
        .limit(pageSize)) as Array<Record<string, unknown> & { _cursorTs: string; _cursorId: string }>;
    if (rows.length === 0) break;

    await store.writeRows(spec.name, rows.map((r) => ({ id: r._cursorId, data: toDocument(spec, r) })));
    const last = rows[rows.length - 1];
    cursor = { ts: last._cursorTs, id: last._cursorId };
    total += rows.length;
    // Pages come in updated_at order, so the last row is the newest copied so far.
    await store.saveWatermark(spec.name, Math.max((last.updatedAt as Date).getTime(), watermark ?? 0));
    if (rows.length < pageSize) break;
  }
  return total;
}
