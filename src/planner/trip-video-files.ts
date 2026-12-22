import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { mediaDir } from '../http/uploads.js';
import type { PlannerStore } from './planner.store.js';
import type { TripVideo } from './planner.types.js';

/** Removes videos and the files nothing else uses. Links to YouTube and Instagram have none. */
export async function forgetVideos(planner: PlannerStore, match: (row: TripVideo) => boolean) {
  const rows = planner.filter('videos', match);
  if (!rows.length) return;
  await planner.remove('videos', match);
  for (const path of rows.flatMap((row) => [row.url, row.poster])) {
    const name = /^\/media\/([a-f0-9]{16}\.[a-z0-9]+)$/.exec(path)?.[1];
    if (!name || planner.find('videos', (row) => row.url === path || row.poster === path)) continue;
    // A file left behind is not worth failing for.
    await rm(join(mediaDir(), name), { force: true }).catch(() => undefined);
  }
}
