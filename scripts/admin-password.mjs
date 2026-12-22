// Makes the ADMIN_PASSWORD_HASH line for the server's .env. Run: node scripts/admin-password.mjs
// The password is asked for, so it never ends up in the shell's history, and is not shown.
import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const quiet = new Writable({ write: (_chunk, _encoding, done) => done() });
const lines = createInterface({ input: process.stdin, output: quiet, terminal: process.stdin.isTTY });
process.stderr.write('Admin password: ');
lines.question('', (password) => {
  lines.close();
  process.stderr.write('\n');
  if (password.length < 10) {
    process.stderr.write('Use at least 10 characters.\n');
    process.exitCode = 1;
    return;
  }
  const salt = randomBytes(16);
  process.stdout.write(`ADMIN_PASSWORD_HASH=${salt.toString('hex')}.${scryptSync(password, salt, 64).toString('hex')}\n`);
});
