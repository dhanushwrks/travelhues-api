import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, unlink, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { Request, Response } from 'express';

/**
 * Every file people upload is kept encrypted (AES-256-GCM). A file is cut into
 * pieces of 64 KB that are locked one by one, so a video can start in the
 * middle and never sits in memory. Changed, cut short or swapped pieces do not
 * open.
 *
 *   magic 4 | key id 4 | salt 16 | (piece + 16-byte tag) ...
 *
 * Each file has its own key, made from the server's key and the salt. Files
 * from before this open as they are, until `sealFolder` has locked them.
 */
const magic = Buffer.from('THF1');
const headLength = 24;
const piece = 64 * 1024;
const tag = 16;

type Key = { id: Buffer; key: Buffer };

const named = (key: Buffer): Key => ({ id: createHash('sha256').update(key).digest().subarray(0, 4), key });

/** 32 bytes, as 64 hex letters or as base64. */
function readKey(value: string) {
  const text = value.trim();
  const key = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  return key.length === 32 ? key : null;
}

const keyPath = () => process.env.FILE_KEY_PATH || join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'file.key');

function savedKey() {
  try {
    const key = readKey(readFileSync(keyPath(), 'utf8'));
    if (!key) throw new Error(`${keyPath()} does not hold a 32-byte key`);
    return key;
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return null;
    throw error;
  }
}

let held: Key[] | null = null;

/** The first one locks new files; all of them open old ones. `FILE_KEY` wins over the key this server made for itself. */
function keys(): Key[] {
  if (held) return held;
  const given = process.env.FILE_KEY ? readKey(process.env.FILE_KEY) : null;
  if (process.env.FILE_KEY && !given) throw new Error('FILE_KEY must be 32 bytes, as hex or base64');
  let own = savedKey();
  if (!given && !own) {
    own = randomBytes(32);
    mkdirSync(dirname(keyPath()), { recursive: true });
    try {
      // Never over a key that is already there: the files locked with it would be lost.
      writeFileSync(keyPath(), `${own.toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
    } catch (error) {
      // Another process of this server was first.
      if ((error as { code?: string }).code !== 'EEXIST') throw error;
      own = savedKey();
    }
  }
  held = [given, own].filter((key) => key !== null).map(named);
  return held;
}

/** Whether there is a key already. Asking for one makes it, which is wrong for files that were locked elsewhere. */
export const hasKey = () => Boolean(process.env.FILE_KEY || savedKey());

/** Tests change the key. */
export const forgetKeys = () => {
  held = null;
};

const fileKey = (key: Buffer, salt: Buffer) => Buffer.from(hkdfSync('sha256', key, salt, 'travelhues-file', 32));

/** The place of the piece, and whether it is the last: a file cut short at a piece does not open. */
function nonce(index: number, last: boolean) {
  const iv = Buffer.alloc(12);
  iv.writeUInt32BE(index, 7);
  iv[11] = last ? 1 : 0;
  return iv;
}

type Reader = (from: number, length: number) => Promise<Buffer>;

async function writeSealed(path: string, size: number, read: Reader) {
  await mkdir(dirname(path), { recursive: true });
  const { id, key } = keys()[0];
  const salt = randomBytes(16);
  const secret = fileKey(key, salt);
  const part = `${path}.${randomBytes(4).toString('hex')}.seal`;
  const pieces = Math.max(1, Math.ceil(size / piece));
  try {
    const out = await open(part, 'w', 0o600);
    try {
      await out.write(Buffer.concat([magic, id, salt]));
      for (let i = 0; i < pieces; i += 1) {
        const plain = await read(i * piece, Math.min(piece, size - i * piece));
        const cipher = createCipheriv('aes-256-gcm', secret, nonce(i, i === pieces - 1));
        await out.write(Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
      }
      await out.sync();
    } finally {
      await out.close();
    }
    // The old file stays until the locked one is known to open.
    let opened = 0;
    for await (const bytes of (await openFile(part)).stream) opened += (bytes as Buffer).length;
    if (opened !== size) throw new Error('A locked file came out shorter than it went in');
    await rename(part, path);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
}

/** Hears of every upload that is saved or deleted: the copy in the bucket follows the disk. */
export type FileWatcher = { saved(path: string): void; removing(path: string): Promise<void>; removed(path: string): void };

let watcher: FileWatcher | null = null;

export const watchFiles = (next: FileWatcher | null) => {
  watcher = next;
};

/** Saves an upload, locked. */
export async function saveFile(path: string, bytes: Buffer) {
  await writeSealed(path, bytes.length, (from, length) => Promise.resolve(bytes.subarray(from, from + length)));
  watcher?.saved(path);
}

/**
 * Deletes an upload, here and in the backup. The only way to do it: a file
 * that is gone any other way counts as lost, and its copy is kept. A file left
 * behind is not worth failing for.
 */
export async function removeFile(path: string) {
  await watcher?.removing(path);
  await unlink(path).catch(() => undefined);
  watcher?.removed(path);
}

/** Whether these are the first bytes of a locked file. */
export const looksSealed = (bytes: Buffer) => bytes.subarray(0, magic.length).equals(magic);

async function readFully(file: FileHandle, from: number, length: number) {
  const bytes = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await file.read(bytes, done, length - done, from + done);
    if (!bytesRead) throw new Error('The file ended too soon');
    done += bytesRead;
  }
  return bytes;
}

async function headOf(path: string) {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const head = size >= headLength + tag ? await readFully(file, 0, headLength) : Buffer.alloc(0);
    return { size, head: looksSealed(head) ? head : null };
  } finally {
    await file.close();
  }
}

/** Locks a file that is on disk already. */
export async function sealFile(path: string) {
  const { head, size } = await headOf(path);
  if (head) return false;
  const file = await open(path, 'r');
  try {
    await writeSealed(path, size, (from, length) => readFully(file, from, length));
  } finally {
    await file.close();
  }
  return true;
}

function plainSize(stored: number) {
  const locked = stored - headLength;
  const pieces = Math.ceil(locked / (piece + tag));
  return { pieces, size: locked - pieces * tag };
}

export type OpenFile = { size: number; stream: Readable };

/** Opens a file, whole or from `start` to `end` (both included). */
export async function openFile(path: string, range?: { start: number; end: number }): Promise<OpenFile> {
  const { head, size: stored } = await headOf(path);
  if (!head) return { size: stored, stream: createReadStream(path, range) };
  const { pieces, size } = plainSize(stored);
  const key = keys().find((row) => row.id.equals(head.subarray(4, 8)));
  if (!key) throw new Error('This file was locked with another key');
  const secret = fileKey(key.key, head.subarray(8, headLength));
  const start = range?.start ?? 0;
  const end = Math.min(range?.end ?? size - 1, size - 1);
  async function* plain() {
    const file = await open(path, 'r');
    try {
      // An empty file still has one piece, which says it is empty.
      for (let i = Math.floor(start / piece); i <= Math.max(0, Math.floor(end / piece)); i += 1) {
        const from = headLength + i * (piece + tag);
        const bytes = await readFully(file, from, Math.min(piece + tag, stored - from));
        const open = createDecipheriv('aes-256-gcm', secret, nonce(i, i === pieces - 1));
        open.setAuthTag(bytes.subarray(-tag));
        const out = Buffer.concat([open.update(bytes.subarray(0, -tag)), open.final()]);
        yield out.subarray(Math.max(0, start - i * piece), end - i * piece + 1);
      }
    } finally {
      await file.close();
    }
  }
  return { size, stream: Readable.from(plain(), { objectMode: false }) };
}

/** Locks what a folder still holds from before. Safe to run on every start, and next to new uploads. */
export async function sealFolder(folder: string) {
  let sealed = 0;
  const names = await readdir(folder).catch((error: { code?: string }) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const now = Date.now();
  for (const name of names) {
    const path = join(folder, name);
    const about = await stat(path).catch(() => null);
    if (!about?.isFile()) continue;
    if (/\.(part|early|seal|open)$/.test(name)) {
      // Left by a restart in the middle of an upload. One that is still coming in is younger.
      if (now - about.mtimeMs > 86_400_000) await rm(path, { force: true });
      continue;
    }
    if (await sealFile(path)) sealed += 1;
  }
  return sealed;
}

/** Answers with a file that never changes under its name. iPhones will not play a video without byte ranges. */
export async function sendFile(request: Request, response: Response, path: string, type: string) {
  const { head, size: stored } = await headOf(path);
  const size = head ? plainSize(stored).size : stored;
  response.set({ 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  const asked = request.headers.range ? request.range(size) : undefined;
  if (asked === -1) {
    response.status(416).set('Content-Range', `bytes */${size}`).end();
    return;
  }
  const part = Array.isArray(asked) && asked.type === 'bytes' && asked.length === 1 ? asked[0] : undefined;
  if (part) response.status(206).set('Content-Range', `bytes ${part.start}-${part.end}/${size}`);
  response.set('Content-Length', String(part ? part.end - part.start + 1 : size));
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  const { stream } = await openFile(path, part ? { start: part.start, end: part.end } : undefined);
  // Someone who stops a video half way is not a failure.
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}
