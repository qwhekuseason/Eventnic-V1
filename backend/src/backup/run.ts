/**
 * One-off backup from the command line: `npm run backup:firebase` (after `npm run build`).
 * Needs DATABASE_URL and FIREBASE_SERVICE_ACCOUNT_JSON; exits non-zero when the run fails.
 */
import { config } from '../config';
import { closeDb, getDb } from '../db/client';
import { backupOnce } from './index';

async function main() {
  if (!config.backup) {
    console.error('FIREBASE_SERVICE_ACCOUNT_JSON is not set, so there is nowhere to back up to.');
    process.exit(1);
  }
  const summary = await backupOnce(getDb(), config.backup);
  await closeDb();
  for (const [table, n] of Object.entries(summary.copied)) if (n > 0) console.log(`${table}: ${n} rows`);
  console.log(`Backup ${summary.status}${summary.error ? `: ${summary.error}` : ''}`);
  process.exit(summary.status === 'failed' ? 1 : 0);
}

void main();
