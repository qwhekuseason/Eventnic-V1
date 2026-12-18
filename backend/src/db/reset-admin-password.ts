/**
 * Sets a new password for an existing admin. The password is typed at a hidden prompt, so it never
 * appears in the repo, shell history or logs. Two-factor is left as it was.
 *
 *   npm run build && npm run db:reset-admin-password -- admin@example.com
 */
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

import readline from 'readline';
import { Writable } from 'stream';
import { authDeps } from '../auth';
import { resetAdminPassword } from '../auth/service';
import { closeDb } from './client';

function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  const [email] = process.argv.slice(2);
  if (!email) throw new Error('Usage: npm run db:reset-admin-password -- <email>');
  const password = await askHidden('New password (at least 10 characters): ');
  const again = await askHidden('Type it again: ');
  if (password !== again) throw new Error('The passwords did not match');
  const user = await resetAdminPassword(authDeps(), email, password);
  console.log(`Password updated for ${user.email}. Every device was signed out; sign in again with the new password.`);
}

main()
  .catch((err) => {
    console.error('Could not reset the password:', (err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
