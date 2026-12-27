import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { removeFile } from '../http/sealed-files.js';
import { mediaDir, mediaTypes } from '../http/uploads.js';

/** Sent, but the form it belongs to may still be open somewhere. */
const settledAfter = 7 * 86_400_000;
const page = 1000;
/** Anywhere in the text, also inside a full web address. More is found than needed: in doubt a file stays. */
const names = /[a-f0-9]{16}\.[a-z0-9]{3,4}/g;

const isPicture = (file: string) => /^[a-f0-9]{16}\.[a-z0-9]+$/.test(file) && file.split('.')[1] in mediaTypes;

export type UnusedFile = { name: string; size: number; savedAt: Date };
export type Unused = {
  files: UnusedFile[];
  /** Everything in the folder. */
  here: number;
  /** Not mentioned, but too new to say. */
  young: number;
  /** Mentioned only in a JSON file beside the database, maybe an old one. They stay. */
  onlyInFiles: { name: string; file: string }[];
};

/** Every table the migrations make, so that a new one is never forgotten. */
async function tables() {
  const folder = join(process.cwd(), 'supabase', 'migrations');
  const files = (await readdir(folder)).filter((file) => file.endsWith('.sql'));
  const found = new Set<string>();
  for (const file of files) {
    const sql = await readFile(join(folder, file), 'utf8');
    for (const [, name] of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z0-9_]+)/gi)) found.add(name);
  }
  if (!found.has('profiles')) throw new Error('The migrations were not found. Run this in the folder of the API');
  return [...found];
}

/** Reads the whole table or fails: a row that was left out could be the one that shows a picture. */
async function readTable(client: SupabaseClient, table: string, found: Set<string>) {
  let order: string[] = [];
  let read = 0;
  for (;;) {
    let query = client.from(table).select('*', { count: 'exact' });
    for (const column of order) query = query.order(column);
    const { data, count, error } = await query.range(read, read + page - 1);
    if (error) throw new Error(`${table} could not be read: ${error.message}`);
    if (count === null) throw new Error(`${table} did not say how many rows it has`);
    if (!order.length && data.length < count) {
      // More than one page. Without an order the pages may overlap and leave rows out, so it starts again with one.
      order = Object.keys(data[0] ?? {}).filter((column) => ['string', 'number', 'boolean'].includes(typeof data[0][column]));
      if (!order.length) throw new Error(`${table} could not be read in order`);
      continue;
    }
    for (const [name] of JSON.stringify(data).matchAll(names)) found.add(name);
    read += data.length;
    if (read >= count) return read;
    if (!data.length) throw new Error(`${table} ended after ${read} of ${count} rows`);
  }
}

async function inDatabase() {
  const { STORE_PATH, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (STORE_PATH || !SUPABASE_URL || !SUPABASE_SECRET_KEY) return null;
  const client = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const found = new Set<string>();
  for (const table of await tables()) {
    const rows = await readTable(client, table, found);
    // The wrong key reads every table as empty, without an error.
    if (table === 'profiles' && !rows) throw new Error('The database shows no profiles. Is SUPABASE_SECRET_KEY the secret key?');
  }
  return found;
}

/** The JSON files the API keeps without a database, and beside it. */
async function inFiles() {
  const { STORE_PATH, PLANNER_PATH, COMMERCE_PATH } = process.env;
  const folder = dirname(STORE_PATH ?? 'data/store.json');
  const absent = (error: { code?: string }) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  };
  const own = ((await readdir(folder).catch(absent)) ?? []).filter((file) => file.endsWith('.json')).map((file) => join(folder, file));
  const found = new Map<string, string>();
  for (const path of [...own, ...[STORE_PATH, PLANNER_PATH, COMMERCE_PATH].filter((item) => item !== undefined)]) {
    const text = (await readFile(path, 'utf8').catch(absent)) ?? '';
    for (const [name] of text.matchAll(names)) found.set(name, path);
  }
  return found;
}

/**
 * Pictures and videos in the media folder that nothing mentions: replaced ones
 * from before they were deleted, and uploads that were never used. Changes
 * nothing. Fails when anything could not be read.
 */
export async function findUnused(now = Date.now()): Promise<Unused> {
  // The folder first: what is saved while the database is read is not in the list.
  const here = (await readdir(mediaDir())).filter(isPicture).sort();
  const files = await inFiles();
  const database = await inDatabase();
  if (here.length && !here.some((name) => database?.has(name) ?? files.has(name))) {
    throw new Error(`None of the ${here.length} files in ${mediaDir()} is mentioned anywhere. This looks like the wrong folder or the wrong database`);
  }
  const result: Unused = { files: [], here: here.length, young: 0, onlyInFiles: [] };
  for (const name of here) {
    if (database?.has(name)) continue;
    const file = files.get(name);
    if (file) {
      if (database) result.onlyInFiles.push({ name, file });
      continue;
    }
    const about = await stat(join(mediaDir(), name)).catch(() => null);
    if (!about?.isFile()) continue;
    if (now - about.mtimeMs < settledAfter) result.young += 1;
    else result.files.push({ name, size: about.size, savedAt: about.mtime });
  }
  return result;
}

export async function deleteUnused(files: UnusedFile[]) {
  for (const { name } of files) await removeFile(join(mediaDir(), name));
}
