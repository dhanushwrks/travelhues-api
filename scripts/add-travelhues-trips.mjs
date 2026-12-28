/**
 * Adds the trips Travelhues wrote for app.travelhues.in (travelhues-trips.json)
 * to its own creator account, as free live trips. Run it from the API folder
 * with the server stopped: the server keeps its data in memory.
 *
 *   node scripts/add-travelhues-trips.mjs <email>          says what it would do
 *   node scripts/add-travelhues-trips.mjs <email> --yes    adds them
 *
 * Trips the account already has, by title, are left alone. A trip's `art` names
 * the drawing in the trip-art bucket to use as its cover.
 */
import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';

const [email, yes] = process.argv.slice(2);
if (!email) throw new Error('Give the email of the creator account');
const at = (path) => import(new URL(`../dist/${path}`, import.meta.url).href);
(await at('load-env.js')).loadEnvFile();
const [{ AppModule }, { StoreService }, { PlannerStore }, { StudioService }] = await Promise.all(
  ['app.module.js', 'store/store.service.js', 'planner/planner.store.js', 'planner/studio.service.js'].map(at),
);
const trips = JSON.parse(readFileSync(new URL('travelhues-trips.json', import.meta.url), 'utf8'));
const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
try {
  await app.init();
  await app.get(StoreService).ready;
  const planner = app.get(PlannerStore);
  const studio = app.get(StudioService);
  const owner = app.get(StoreService).getProfiles().find((row) => row.email?.toLowerCase() === email.toLowerCase() && !row.deletedAt);
  if (owner?.role !== 'tcc') throw new Error('There is no creator account with that email');
  const mine = () => planner.filter('templates', (row) => row.creatorId === owner.id && row.status !== 'archived');
  const has = new Set(mine().map((row) => row.title));
  for (const { trip, times, notes, art } of trips) {
    if (has.has(trip.title)) {
      console.log(`has it already: ${trip.title}`);
      continue;
    }
    if (yes !== '--yes') {
      console.log(`would add: ${trip.title}`);
      continue;
    }
    // A draft until the times and notes are on it too, so nobody sees half a trip.
    const { coverFor } = await at('planner/trip-art.js');
    const base = process.env.SUPABASE_URL?.replace(/\/$/, '');
    const cover = art && base ? `${base}/storage/v1/object/public/trip-art/${art}.webp` : coverFor(trip.stops, '');
    const { id } = await studio.createTemplate(owner, { ...trip, cover, status: 'draft' });
    const row = planner.find('templates', (item) => item.id === id);
    const dayPlan = row.dayPlan.map((day, d) => ({ ...day, items: day.items.map((item, i) => (times[d][i] ? { ...item, time: times[d][i] } : item)) }));
    await planner.put('templates', { ...row, dayPlan });
    for (const note of notes) await studio.saveNote(owner, id, note);
    await studio.patchTemplate(owner, id, { status: 'live' });
    console.log(`added: ${trip.title}`);
  }
  console.log(`@${owner.username} has ${mine().filter((row) => row.status === 'live').length} live trips`);
} finally {
  await app.close();
}
