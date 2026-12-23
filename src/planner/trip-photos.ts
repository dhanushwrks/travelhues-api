import { randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { filesDir, signFile } from '../http/uploads.js';
import { addDays, daysBetween } from './plan-builder.js';
import type { PlannerStore } from './planner.store.js';
import type { TripPhoto } from './planner.types.js';

export const maxPhotos = 300;

/** With the tickets, so they are locked the same way. */
export const photoPath = (row: TripPhoto) => join(filesDir(), 'plans', row.storageName);

const window = 3 * 3600;

/** Works for three to six hours, and stays the same for three, so a phone can keep the picture. */
export function photoUrl(id: string, now = Date.now()) {
  const expires = (Math.floor(now / 1000 / window) + 2) * window;
  return `/trip-photos/${id}?exp=${expires}&sig=${signFile(`photo:${id}`, expires)}`;
}

/** Not guessable, and never typed: only sent as a link. */
export const newJournalCode = () => randomBytes(15).toString('base64url');

export async function removePhotos(store: PlannerStore, match: (row: TripPhoto) => boolean) {
  const rows = store.filter('photos', match);
  if (!rows.length) return;
  const ids = new Set(rows.map((row) => row.id));
  await store.remove('photos', (row) => ids.has(row.id));
  await Promise.all(rows.map((row) => unlink(photoPath(row)).catch(() => undefined)));
}

/** The dates of a trip changed: photos stay with their day. */
export async function shiftPhotos(store: PlannerStore, planId: string, from: string, to: string) {
  const by = daysBetween(from, to);
  const rows = by ? store.filter('photos', (row) => row.planId === planId) : [];
  if (rows.length) await store.put('photos', rows.map((row) => ({ ...row, onDate: addDays(row.onDate, by) })));
}
