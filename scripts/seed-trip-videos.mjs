#!/usr/bin/env node
/**
 * Sample trip videos for the test creators of seed-thailand-creators.mjs, so
 * the app's Home has something to play before real creators add theirs. Made
 * from our own illustrations and marked `sample`: the app says so on each.
 *
 * Safe to run again: rows that exist are left alone, so one an admin hid stays
 * hidden. `--remove` takes them all away.
 *
 * Usage, from the repo root on the API box (reads .env):
 *   node --env-file=.env scripts/seed-trip-videos.mjs [--remove]
 * then reload the API so it reads the new rows:
 *   pm2 reload travelhues-api --update-env
 */
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY (run with --env-file=.env).');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const from = join(dirname(fileURLToPath(import.meta.url)), 'trip-video-samples');
const media = process.env.MEDIA_DIR ?? join(process.cwd(), 'data', 'media');

const captions = {
  1001: 'Lantern nights in Chiang Mai, slow mornings in Pai',
  1002: 'Longtail boats and quiet bays, Krabi to Koh Lanta',
  1003: 'Three nights of eating by the river in Bangkok',
  1004: 'Bangkok, then the beach: a week with the kids',
  1005: 'Old capitals on a small budget',
};
const samples = Object.entries(captions).map(([n, caption]) => ({
  id: `7b1c1b1e-${n}-4c0a-9a00-0000000090${n.slice(2)}`,
  template_id: `7b1c1b1e-${n}-4c0a-9a00-00000000${n}`,
  file: `7b1c1b1e${n}0001`,
  caption,
}));

function check({ error, data }) {
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  return data;
}

if (process.argv.includes('--remove')) {
  check(await db.from('trip_videos').delete().in('id', samples.map((row) => row.id)));
  for (const row of samples) for (const ext of ['mp4', 'jpg']) await rm(join(media, `${row.file}.${ext}`), { force: true });
  console.log('removed the sample videos');
  process.exit(0);
}

const trips = check(await db.from('trip_templates').select('id, creator_id').in('id', samples.map((row) => row.template_id)));
const owner = new Map(trips.map((row) => [row.id, row.creator_id]));
const rows = samples.filter((row) => owner.has(row.template_id));
await mkdir(media, { recursive: true });
for (const row of rows) for (const ext of ['mp4', 'jpg']) await copyFile(join(from, `${row.file}.${ext}`), join(media, `${row.file}.${ext}`));
check(
  await db.from('trip_videos').upsert(
    rows.map((row, i) => ({
      id: row.id,
      creator_id: owner.get(row.template_id),
      template_id: row.template_id,
      source: 'upload',
      url: `/media/${row.file}.mp4`,
      poster: `/media/${row.file}.jpg`,
      caption: row.caption,
      sample: true,
      // Old on purpose: a creator's own video always comes before a sample.
      created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    })),
    { onConflict: 'id', ignoreDuplicates: true },
  ),
);
console.log(`${rows.length} sample videos in place, files in ${media}`);
