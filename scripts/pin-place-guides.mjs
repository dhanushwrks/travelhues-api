// Puts the sights and the places to eat of content/places on the map:
// coordinates by their Wikipedia article, or else from the listing of the same
// name on Wikivoyage, or else from OpenStreetMap, which is then a source.
// Run: node scripts/pin-place-guides.mjs [id...]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { guidePlaces, islands } from '../src/month-guides/places.ts';
import { listings } from '../src/month-guides/wikitext.ts';

const dir = 'content/places';
const only = process.argv.slice(2);
const files = readdirSync(dir).filter((name) => name.endsWith('.json') && (!only.length || only.includes(name.slice(0, -5))));
const guides = files.map((name) => [name, JSON.parse(readFileSync(join(dir, name), 'utf8'))]);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const titles = [...new Set(guides.flatMap(([, guide]) => [guide.place, ...guide.sights.map((row) => row.wiki)]).filter(Boolean))];
const found = new Map();
for (let i = 0; i < titles.length; i += 50) {
  const part = titles.slice(i, i + 50);
  const query = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'coordinates', colimit: 'max', titles: part.join('|') });
  const response = await fetch(`https://en.wikipedia.org/w/api.php?${query}`, { headers: { 'user-agent': 'travel-guide-job/1.0' } });
  if (!response.ok) throw new Error(`Wikipedia answered ${response.status}`);
  const { query: got } = await response.json();
  const pages = new Map(got.pages.map((page) => [page.title, page]));
  const next = new Map([...(got.normalized ?? []), ...(got.redirects ?? [])].map((row) => [row.from, row.to]));
  for (const title of part) {
    let name = title;
    for (let hops = 0; next.has(name) && hops < 3; hops += 1) name = next.get(name);
    found.set(title, pages.get(name));
  }
  await wait(6500);
}

const flat = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase().replace(/\(.*?\)|[^a-z0-9 ]|\b(the|of|and)\b/g, ' ').replace(/\s+/g, ' ').trim();
/** The page of a place on Wikivoyage, and those of its towns: name and spot. */
async function listed(id) {
  const place = [...guidePlaces, ...islands].find((row) => flat(row.name).replaceAll(' ', '-') === id);
  const query = new URLSearchParams({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', redirects: '1', format: 'json', formatversion: '2', titles: [place.page, ...place.towns].join('|') });
  const response = await fetch(`https://en.wikivoyage.org/w/api.php?${query}`, { headers: { 'user-agent': 'travel-guide-job/1.0' } });
  if (!response.ok) throw new Error(`Wikivoyage answered ${response.status}`);
  const { query: got } = await response.json();
  await wait(6500);
  return got.pages.flatMap((page) => listings(page.revisions?.[0]?.slots.main.content ?? '')).filter((row) => row.lat !== null).map((row) => ({ ...row, flat: flat(row.name) }));
}

const km = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111;
/** By name, near the place. One question a second, as Nominatim asks. */
async function onOsm(name, centre, reach) {
  const box = [centre.lng - reach, centre.lat + reach, centre.lng + reach, centre.lat - reach].join(',');
  const query = new URLSearchParams({ q: name, format: 'jsonv2', limit: '5', viewbox: box, bounded: '1', namedetails: '1' });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${query}`, { headers: { 'user-agent': 'travel-guide-job/1.0' } });
  if (!response.ok) throw new Error(`Nominatim answered ${response.status}`);
  const rows = await response.json();
  await wait(1200);
  const words = flat(name).split(' ').filter((word) => word.length > 2);
  // Most words of the name must be there, in any of its languages.
  const same = (row) => {
    const names = flat(Object.values(row.namedetails ?? {}).join(' '));
    return words.filter((word) => names.includes(word)).length >= Math.ceil(words.length * 0.75);
  };
  // Of several with that name, the one closest to town.
  const row = rows.filter(same).sort((a, b) => km(centre, { lat: Number(a.lat), lng: Number(a.lon) }) - km(centre, { lat: Number(b.lat), lng: Number(b.lon) }))[0];
  return row && { name: row.name, lat: Number(row.lat), lng: Number(row.lon) };
}

const centres = JSON.parse(readFileSync('content/centres.json', 'utf8'));
for (const [name, guide] of guides) {
  const centre = centres[guide.id];
  const known = await listed(guide.id);
  let pinned = 0;
  for (const row of guide.sights) {
    // Set by hand, because the sources have it wrong.
    if (row.pin) {
      pinned += 1;
      continue;
    }
    delete row.lat;
    delete row.lng;
    const name = flat(row.name);
    const same = known.find((one) => one.flat === name) ?? known.find((one) => Math.min(one.flat.length, name.length) >= 7 && (one.flat.includes(name) || name.includes(one.flat)));
    const place = (lat, lng) => {
      row.lat = Math.round(lat * 1e5) / 1e5;
      row.lng = Math.round(lng * 1e5) / 1e5;
      pinned += 1;
    };
    if (!row.wiki) {
      if (same) place(same.lat, same.lng), console.log(`${guide.id}: ${row.name} = ${same.name} on Wikivoyage`);
      continue;
    }
    const page = found.get(row.wiki);
    const at = page?.coordinates?.[0];
    if (!page || page.missing) {
      console.log(`${guide.id}: no article called "${row.wiki}"`);
      row.wiki = '';
      if (same) place(same.lat, same.lng);
    } else if (!at) {
      if (same) place(same.lat, same.lng);
      else console.log(`${guide.id}: "${row.wiki}" has no coordinates`);
    }
    else if (km(centre, { lat: at.lat, lng: at.lon }) > 150) console.log(`${guide.id}: "${row.wiki}" is ${Math.round(km(centre, { lat: at.lat, lng: at.lon }))} km away, left out`);
    else place(at.lat, at.lon);
  }
  const osm = { label: 'Some map positions: OpenStreetMap contributors, ODbL', url: 'https://www.openstreetmap.org/copyright' };
  guide.sources = guide.sources.filter((row) => row.url !== osm.url);
  let mapped = 0;
  for (const row of [...guide.sights.filter((one) => one.lat === undefined), ...guide.eatAt]) {
    if (row.pin) {
      mapped += 1;
      continue;
    }
    delete row.lat;
    delete row.lng;
    const spot = await onOsm(row.name, centre, guide.eatAt.includes(row) && !islands.some((one) => flat(one.name) === guide.id) ? 0.08 : 0.35);
    if (!spot) continue;
    [row.lat, row.lng] = [spot.lat, spot.lng].map((n) => Math.round(n * 1e5) / 1e5);
    console.log(`${guide.id}: ${row.name} = ${spot.name} on OpenStreetMap`);
    mapped += 1;
  }
  if (mapped) guide.sources.push(osm);
  pinned += mapped;
  writeFileSync(join(dir, name), `${JSON.stringify(guide, null, 2)}\n`);
  console.log(`${guide.id}: ${pinned} of ${guide.sights.length + guide.eatAt.length} on the map`);
}
