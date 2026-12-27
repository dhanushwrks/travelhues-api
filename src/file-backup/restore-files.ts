import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { hasKey, looksSealed, openFile } from '../http/sealed-files.js';
import type { BackupBucket } from './backup-bucket.js';
import { pathOf, removedNames } from './backup-files.js';

/** Reads the whole file with our key. A changed, cut or foreign file throws. */
async function mustOpen(path: string, bytes: Buffer) {
  if (!looksSealed(bytes)) throw new Error('This file is not locked, so it is not one of ours');
  for await (const _ of (await openFile(path)).stream);
}

export type Restored = { copies: number; restored: number; there: number; failed: { name: string; why: string }[] };

/**
 * Brings back the files that are missing on this server. A file that is here
 * is never written over, and one that does not open with our key is not put in
 * place. `check` opens every copy and changes nothing.
 */
export async function restoreFiles(bucket: BackupBucket, check = false): Promise<Restored> {
  // Without this the server would make a new key, which opens none of them.
  if (!hasKey()) throw new Error('There is no key on this server. Put your safe copy in .env as FILE_KEY first');
  const deleted = new Set(await removedNames());
  const names = [...(await bucket.list()).keys()].filter((name) => pathOf(name) && !deleted.has(name));
  const result: Restored = { copies: names.length, restored: 0, there: 0, failed: [] };
  const scratch = check ? await mkdtemp(join(tmpdir(), 'th-check-')) : '';
  try {
    for (const name of names) {
      const path = pathOf(name)!;
      if (!check && existsSync(path)) {
        result.there += 1;
        continue;
      }
      const part = check ? join(scratch, 'file.part') : `${path}.part`;
      try {
        const bytes = await bucket.get(name);
        await mkdir(dirname(part), { recursive: true });
        await writeFile(part, bytes, { mode: 0o600 });
        await mustOpen(part, bytes);
        if (!check) await rename(part, path);
        result.restored += 1;
      } catch (error) {
        result.failed.push({ name, why: (error as Error).message });
      } finally {
        await rm(part, { force: true });
      }
    }
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
  return result;
}
