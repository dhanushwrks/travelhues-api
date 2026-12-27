/**
 * Lists pictures and videos that nothing uses any more: replaced before the
 * API deleted those, or uploaded and never used. Needs a build and `.env`. Run
 * on the server, in the repository:
 *
 *   npm run files:unused                lists them, changes nothing
 *   npm run files:unused -- --delete    deletes them for good, also from the backup
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mediaDir } from '../http/uploads.js';
import { loadEnvFile } from '../load-env.js';
import { removedNames } from './backup-files.js';
import { FileBackup } from './file-backup.service.js';
import { deleteUnused, findUnused } from './unused-uploads.js';

async function run() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg !== '--delete');
  if (unknown.length) throw new Error(`Unknown: ${unknown.join(' ')}. Use --delete or nothing`);
  loadEnvFile();
  const { files, here, young, onlyInFiles } = await findUnused();
  for (const { name, size, savedAt } of files) console.log(`/media/${name}  ${Math.ceil(size / 1024)} KB  ${savedAt.toISOString().slice(0, 10)}`);
  for (const { name, file } of onlyInFiles) console.log(`/media/${name}  stays: only ${file} mentions it`);
  const size = files.reduce((sum, file) => sum + file.size, 0);
  console.log(`${files.length} of ${here} files are not used (${(size / 1024 / 1024).toFixed(1)} MB). ${young} more are not used but newer than 7 days, they stay.`);
  if (!args.includes('--delete')) {
    console.log('Nothing was changed.');
    return;
  }
  if (!files.length) return;

  // Without it the copies would stay in the bucket, and a restore would bring the files back.
  const backup = process.env.FILE_BACKUP?.trim() === 'on' ? new FileBackup() : null;
  if (backup && !(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY)) throw new Error('FILE_BACKUP is on, but SUPABASE_URL or SUPABASE_SECRET_KEY is missing');
  backup?.onModuleInit();
  try {
    await deleteUnused(files);
    await backup?.settled();
  } finally {
    backup?.onModuleDestroy();
  }
  const left = files.filter(({ name }) => existsSync(join(mediaDir(), name)));
  console.log(`${files.length - left.length} files deleted.`);
  if (!backup) console.log('FILE_BACKUP is not on: if there is a backup, its copies were not deleted.');
  else if ((await removedNames()).length) console.log('Some copies are still in the backup. The API tries again every hour.');
  if (left.length) throw new Error(`${left.length} files could not be deleted`);
}

await run().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
