/** Wires the Neon → Firebase backup to config: the 6-hourly schedule in the server and the CLI. */
import type { AppDatabase } from '../db/client';
import { logger } from '../lib/logger';
import { firestoreStore, openFirestore } from './firestoreStore';
import { runBackup, type BackupSummary } from './neonBackup';
import type { BackupConfig } from '../config';

/** Runs one backup and closes the Firebase connection afterwards. */
export async function backupOnce(db: AppDatabase, backup: BackupConfig): Promise<BackupSummary> {
  const firestore = openFirestore(backup.serviceAccount);
  try {
    const summary = await runBackup(db, firestoreStore(firestore.db));
    const rows = Object.values(summary.copied).reduce((n, c) => n + c, 0);
    const fields = { status: summary.status, rows, duration_ms: summary.finishedAt - summary.startedAt };
    if (summary.status === 'failed') logger.error('Neon backup failed', { ...fields, error: summary.error });
    else logger.info('Neon backup finished', fields);
    return summary;
  } finally {
    await firestore.close().catch(() => undefined);
  }
}

/**
 * Backs up every `intervalMs`, starting shortly after boot. Runs never overlap in this process,
 * and the Firestore lease keeps a second instance (or the CLI) from running at the same time.
 * Returns a stop function for graceful shutdown.
 */
export function startBackupSchedule(getDb: () => AppDatabase, backup: BackupConfig, firstRunDelayMs = 2 * 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await backupOnce(getDb(), backup);
    } catch (err) {
      logger.error('Neon backup could not start', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), firstRunDelayMs);
  const every = setInterval(() => void tick(), backup.intervalMs);
  first.unref();
  every.unref();
  logger.info('Neon backup scheduled', { every_hours: backup.intervalMs / 3_600_000 });
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
