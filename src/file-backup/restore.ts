/**
 * Brings uploads back from the bucket after the server or its disk was lost.
 * Needs a build and `.env`. Run on the server, in the repository:
 *
 *   npm run files:restore                          brings back what is missing
 *   npm run files:restore -- --check               opens every copy, changes nothing
 *   npm run files:restore -- --check --ask-key     the same, with the key you type: tests your safe copy
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { loadEnvFile } from '../load-env.js';
import { BackupBucket } from './backup-bucket.js';
import { restoreFiles } from './restore-files.js';

/** Nothing of it is shown or kept. */
async function askKey() {
  process.stdout.write('Paste your safe copy of the key and press Enter (it is not shown): ');
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const line = createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY });
  const key = await line.question('');
  line.close();
  process.stdout.write('\n');
  return key.trim();
}

async function run() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => !['--check', '--ask-key'].includes(arg));
  if (unknown.length) throw new Error(`Unknown: ${unknown.join(' ')}. Use --check, --ask-key or nothing`);
  const check = args.includes('--check');
  loadEnvFile();
  if (args.includes('--ask-key')) {
    if (!check) throw new Error('--ask-key only goes with --check');
    process.env.FILE_KEY = await askKey();
    if (!process.env.FILE_KEY) throw new Error('No key was given');
    // Only the key that was typed counts, not the one on this server.
    process.env.FILE_KEY_PATH = join(tmpdir(), `no-key-${process.pid}`, 'file.key');
  }
  const bucket = BackupBucket.open();
  if (!bucket) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be in .env');
  const { copies, restored, there, failed } = await restoreFiles(bucket, check);
  for (const { name, why } of failed) console.error(`${name}: ${why}`);
  if (!copies) throw new Error('The backup is empty');
  console.log(check ? `${restored} of ${copies} copies open with this key. Nothing was changed.` : `${restored} files brought back, ${there} were here already, ${failed.length} failed.`);
  if (failed.length) process.exitCode = 1;
}

await run().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
