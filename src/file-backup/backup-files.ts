import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { filesDir, mediaDir, mediaTypes, uploadTypes } from '../http/uploads.js';

/**
 * What is copied, and what each file is called in the bucket. Only uploads by
 * their exact kind of name: never the key, a half-written file, or a forwarded
 * email, which is kept for 30 days at most.
 */
const folders = (): Record<string, string> => ({
  media: mediaDir(),
  'trip-files': filesDir(),
  'trip-files/plans': join(filesDir(), 'plans'),
});

export const folderNames = () => Object.keys(folders());

const kinds = new Set([...Object.values(uploadTypes).map((type) => type.ext), ...Object.keys(mediaTypes)]);

function isUpload(file: string) {
  const [, kind] = /^[a-f0-9-]{16,36}\.([a-z0-9]+)$/.exec(file) ?? [];
  return !!kind && kinds.has(kind);
}

/** `media/<file>` for a path on disk, or null when it is not a file we copy. */
export function nameOf(path: string) {
  const folder = Object.entries(folders()).find(([, dir]) => resolve(dir) === resolve(dirname(path)));
  return folder && isUpload(basename(path)) ? `${folder[0]}/${basename(path)}` : null;
}

/** Where a file of the bucket belongs on disk, or null when it is not one of ours. */
export function pathOf(name: string) {
  const dir = folders()[dirname(name)];
  return dir && isUpload(basename(name)) ? join(dir, basename(name)) : null;
}

const missing = (error: { code?: string }) => {
  if (error.code === 'ENOENT') return [] as string[];
  throw error;
};

export async function namesOnDisk() {
  const all = await Promise.all(
    Object.entries(folders()).map(async ([folder, dir]) => (await readdir(dir).catch(missing)).filter(isUpload).map((file) => `${folder}/${file}`)),
  );
  return all.flat();
}

/**
 * Files deleted here whose copy may still be in the bucket: one empty file
 * each, so it outlives a restart and two processes never undo each other.
 */
const notesDir = () => join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'removed-files');

export async function noteRemoved(name: string) {
  await mkdir(notesDir(), { recursive: true });
  await writeFile(join(notesDir(), encodeURIComponent(name)), '');
}

export const forgetRemoved = (name: string) => rm(join(notesDir(), encodeURIComponent(name)), { force: true });

export async function removedNames() {
  return (await readdir(notesDir()).catch(missing)).map(decodeURIComponent).filter((name) => pathOf(name));
}
