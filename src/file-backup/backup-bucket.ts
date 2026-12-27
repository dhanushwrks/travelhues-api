import { openAsBlob } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { looksSealed } from '../http/sealed-files.js';
import { folderNames } from './backup-files.js';

const bucket = 'upload-backup';
/** The only type the bucket takes. */
const type = 'application/octet-stream';
/** The most that storage lists, or deletes, in one go. */
const most = 1000;
/** Enough for the largest video on a slow line. Without an end, one stuck request would stop the backup. */
const patience = 5 * 60_000;

/** The private bucket with a copy of every upload, still locked. */
export class BackupBucket {
  private constructor(private readonly storage: ReturnType<ReturnType<typeof createClient>['storage']['from']>) {}

  /** Null without Supabase. */
  static open() {
    const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
    if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) return null;
    const client = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(patience) }) },
    });
    return new BackupBucket(client.storage.from(bucket));
  }

  /** Sends the file as it is on disk. One that is not locked never leaves the server. */
  async put(name: string, path: string) {
    const file = await openAsBlob(path, { type });
    if (!looksSealed(Buffer.from(await file.slice(0, 4).arrayBuffer()))) throw new Error('The file is not locked');
    const { error } = await this.storage.upload(name, file, { contentType: type, upsert: true });
    if (error) throw error;
  }

  /** Names and sizes. */
  async list() {
    const found = new Map<string, number>();
    for (const folder of folderNames()) {
      for (let offset = 0; ; offset += most) {
        const { data, error } = await this.storage.list(folder, { limit: most, offset, sortBy: { column: 'name', order: 'asc' } });
        if (error) throw error;
        // A folder inside this one has no id.
        for (const row of data) if (row.id) found.set(`${folder}/${row.name}`, Number(row.metadata?.size ?? 0));
        if (data.length < most) break;
      }
    }
    return found;
  }

  async get(name: string) {
    const { data, error } = await this.storage.download(name);
    if (error) throw error;
    return Buffer.from(await data.arrayBuffer());
  }

  /** Names that are not there are fine. */
  async remove(names: string[]) {
    for (let i = 0; i < names.length; i += most) {
      const { error } = await this.storage.remove(names.slice(i, i + most));
      if (error) throw error;
    }
  }
}
