/**
 * Creates an admin account in Postgres. The password is typed at a hidden prompt, so it never
 * appears in the repo, shell history or logs.
 *
 *   npm run build && npm run db:create-admin -- admin@example.com "Admin Name"
 *
 * The admin must set up an authenticator app (two-factor) on first sign-in.
 */
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

import readline from 'readline';
import { Writable } from 'stream';
import { authDeps } from '../auth';
import { createAdmin } from '../auth/service';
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
  const [email, ...nameParts] = process.argv.slice(2);
  const name = nameParts.join(' ').trim();
  if (!email || !name) throw new Error('Usage: npm run db:create-admin -- <email> "<full name>"');
  const password = await askHidden('Password (at least 10 characters): ');
  const again = await askHidden('Type it again: ');
  if (password !== again) throw new Error('The passwords did not match');
  const user = await createAdmin(authDeps(), email, name, password);
  console.log(`Admin created: ${user.email}. Sign in and set up two-factor on first use.`);
}

main()
  .catch((err) => {
    const e = err as { message?: string; cause?: { code?: string } };
    console.error('Could not create the admin:', e.cause?.code === '23505' ? 'that email is already registered' : e.message);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
