/**
 * Firestore side of the Neon backup. Layout:
 *
 *   neonBackup/_meta                     lease, watermarks, last run summary
 *   neonBackup/{table}/rows/{primaryKey} one document per row
 *
 * Written with the Admin SDK, which ignores security rules; firestore.rules denies browsers
 * everything, so the backup is readable only from the Firebase console or a service account.
 */
import { cert, deleteApp, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { BackupRow, BackupStore, BackupSummary } from './neonBackup';

const ROOT = 'neonBackup';
const META = '_meta';
/** Firestore batches take 500 writes and roughly 10 MB; stay under both. */
const MAX_BATCH_WRITES = 450;
const MAX_BATCH_CHARS = 8_000_000;

export function firestoreStore(db: Firestore): BackupStore {
  const meta = db.collection(ROOT).doc(META);

  return {
    async acquireLease(owner, ttlMs) {
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(meta);
        const lease = snap.get('lease') as { owner: string; until: Timestamp } | undefined;
        if (lease && lease.owner !== owner && lease.until.toMillis() > Date.now()) return false;
        tx.set(meta, { lease: { owner, until: Timestamp.fromMillis(Date.now() + ttlMs) } }, { merge: true });
        return true;
      });
    },

    async releaseLease(owner) {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(meta);
        if ((snap.get('lease') as { owner?: string } | undefined)?.owner === owner) {
          tx.set(meta, { lease: null }, { merge: true });
        }
      });
    },

    async readWatermarks() {
      const marks = ((await meta.get()).get('watermarks') ?? {}) as Record<string, Timestamp>;
      return Object.fromEntries(Object.entries(marks).map(([t, ts]) => [t, ts.toMillis()]));
    },

    async writeRows(table: string, rows: BackupRow[]) {
      const coll = db.collection(ROOT).doc(table).collection('rows');
      let batch = db.batch();
      let writes = 0;
      let chars = 0;
      for (const row of rows) {
        const size = JSON.stringify(row.data).length;
        if (writes > 0 && (writes >= MAX_BATCH_WRITES || chars + size > MAX_BATCH_CHARS)) {
          await batch.commit();
          batch = db.batch();
          writes = 0;
          chars = 0;
        }
        batch.set(coll.doc(row.id), { ...row.data, _backedUpAt: Timestamp.now() });
        writes += 1;
        chars += size;
      }
      if (writes > 0) await batch.commit();
    },

    async saveWatermark(table, throughMs) {
      await meta.set({ watermarks: { [table]: Timestamp.fromMillis(throughMs) } }, { merge: true });
    },

    async recordRun(summary: BackupSummary) {
      await meta.set({
        lastRun: {
          status: summary.status,
          startedAt: Timestamp.fromMillis(summary.startedAt),
          finishedAt: Timestamp.fromMillis(summary.finishedAt),
          copied: summary.copied,
          error: summary.error ?? null,
        },
      }, { merge: true });
    },
  };
}

/** A Firebase app of its own, so nothing else in the process can pick up these credentials. */
export function openFirestore(serviceAccount: ServiceAccount): { db: Firestore; close: () => Promise<void> } {
  const app: App = initializeApp({ credential: cert(serviceAccount) }, `neon-backup-${Date.now()}`);
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });
  return { db, close: () => deleteApp(app) };
}
