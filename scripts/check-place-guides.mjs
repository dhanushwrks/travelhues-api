// Checks the guides in content/places, content/countries and content/states. Run: node scripts/check-place-guides.mjs [file...]
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const modes = ['Train', 'Metro', 'Bus', 'Shared taxi', 'Taxi', 'Ride app', 'Tuk-tuk', 'Motorbike', 'Car', 'Ferry', 'Boat', 'Bicycle', 'Walking', 'Flight'];
const tour = { GetYourGuide: /^https:\/\/www\.getyourguide\.com\/[a-z0-9-]+-l\d+\/[a-z0-9-]+-t\d+\/$/, Viator: /^https:\/\/www\.viator\.com\/tours\/[A-Za-z0-9-]+\/[A-Za-z0-9-]+\/d\d+-[A-Z0-9]+$/ };
const partnerSite = /getyourguide|viator|klook|tripadvisor|booking\.com|agoda/i;
/** The app has its own entry rules, kept by hand from official sites: here only what an official site says. */
const entry = /\bvisas?\b|e-visa|arrival card|\bentry (for|rules)/i;
const official = /\.gov\.[a-z]{2}\/|^https:\/\/bhutan\.travel\//;
const sentence = /—|–\s|!|\bhttps?:/;

export function problems(guide, file = '') {
  const country = !('place' in guide);
  const bad = [];
  const say = (where, what) => bad.push(`${where}: ${what}`);
  const text = (where, value, max, min = 1) => {
    if (typeof value !== 'string' || value.trim() !== value || value.length < min) return say(where, 'needs text without spaces around it');
    if (value.length > max) say(where, `${value.length} letters, at most ${max}`);
    if (sentence.test(value)) say(where, 'no dashes, exclamation marks or links in text');
  };
  const pages = new Set((guide.sources ?? []).map((row) => row.url));
  const source = (where, url) => {
    if (!pages.has(url)) say(where, `source is not in the list of sources: ${url}`);
  };
  const list = (name, min, max, each) => {
    const rows = guide[name];
    if (!Array.isArray(rows)) return say(name, 'is missing');
    if (rows.length < min || rows.length > max) say(name, `has ${rows.length}, wants ${min} to ${max}`);
    rows.forEach((row, i) => each(row, `${name}[${i}]`));
    const names = rows.map((row) => (row.name ?? row.title ?? '').toLowerCase());
    names.forEach((one, i) => one && names.indexOf(one) !== i && say(`${name}[${i}]`, `"${one}" is there twice`));
  };
  const line = (row, at) => {
    text(`${at}.title`, row.title, 60);
    text(`${at}.text`, row.text, 260, 20);
    source(at, row.source);
    if (entry.test(row.title) && !official.test(row.source)) say(at, 'entry rules only from an official site');
  };
  const way = (row, at) => {
    line(row, at);
    if (!modes.includes(row.mode)) say(at, `mode is one of ${modes.join(', ')}`);
    if (typeof row.when !== 'string' || row.when.length > 120) say(at, 'when is text up to 120 letters, or ""');
  };

  const area = (row, at) => {
    text(`${at}.name`, row.name, 60);
    text(`${at}.text`, row.text, 200, 20);
    text(`${at}.goodFor`, row.goodFor, 60);
    source(at, row.source);
  };
  const dish = (row, at) => {
    text(`${at}.name`, row.name, 60);
    text(`${at}.text`, row.text, 200, 20);
    if (typeof row.veg !== 'boolean') say(at, 'veg is true only when the source says it has no meat or fish');
    source(at, row.source);
  };

  if (file && file !== `${guide.id}.json`) say('id', 'is not the name of the file');
  if (!/^[a-z-]+$/.test(guide.id ?? '')) say('id', 'letters and dashes only');
  if (!country) text('place', guide.place, 60);
  text('land', guide.land, 40);
  text('tagline', guide.tagline, 90, 15);
  text('intro', guide.intro, 320, 60);
  if (!/^2026-12-\d\d$|^20(2[7-9]|3\d)-\d\d-\d\d$/.test(guide.checkedOn ?? '')) say('checkedOn', 'is a date');
  if (!(guide.days?.from >= 1 && guide.days?.to >= guide.days?.from && guide.days?.to <= 30)) say('days', 'from and to, 1 to 30');
  text('days.text', guide.days?.text, 200, 20);
  source('days', guide.days?.source);

  list('sources', 6, 40, (row, at) => {
    text(`${at}.label`, row.label, 90);
    if (!/^https:\/\/\S+$/.test(row.url ?? '')) say(at, 'needs an https link');
  });
  const sites = new Set([...pages].map((url) => new URL(url).host.replace(/^www\./, '')).filter((host) => !partnerSite.test(host)));
  const least = country ? 4 : 5;
  if (sites.size < least) say('sources', `only ${sites.size} different sites, wants ${least} or more`);

  if (country) {
    const { best } = guide;
    const real = Array.isArray(best?.months) && best.months.length > 0 && best.months.length < 12 && best.months.every((m, i) => Number.isInteger(m) && m >= 1 && m <= 12 && best.months.indexOf(m) === i);
    if (!real) say('best.months', 'the best months to go, as numbers 1 to 12');
    text('best.text', best?.text, 260, 30);
    source('best', best?.source);
    list('areas', 2, 7, area);
    list('food', 5, 10, dish);
    list('around', 2, 7, way);
    list('know', 4, 9, line);
    list('tips', 3, 10, line);
    return bad;
  }
  list('sights', 8, 16, (row, at) => {
    text(`${at}.name`, row.name, 70);
    text(`${at}.text`, row.text, 110, 12);
    if (typeof row.area !== 'string' || typeof row.wiki !== 'string' || typeof row.ahead !== 'boolean') say(at, 'needs area, wiki and ahead');
    source(at, row.source);
  });
  list('areas', 3, 7, area);
  list('food', 5, 10, dish);
  list('eatAt', 2, 8, (row, at) => {
    text(`${at}.name`, row.name, 70);
    text(`${at}.text`, row.text, 200, 15);
    source(at, row.source);
  });
  list('activities', 5, 12, (row, at) => {
    text(`${at}.name`, row.name, 80);
    text(`${at}.text`, row.text, 220, 20);
    if (typeof row.takes !== 'string' || row.takes.length > 40 || typeof row.ahead !== 'boolean') say(at, 'needs takes and ahead');
    source(at, row.source);
    if (/\d\s*(usd|eur|inr|thb|vnd|baht|rupees|dollars)|[$€£₹฿₫]/i.test(row.text)) say(at, 'no prices');
    for (const link of row.links ?? [undefined]) if (!tour[link?.partner]?.test(link?.url ?? '')) say(at, `not the page of one tour: ${link?.url}`);
  });
  for (const partner of ['GetYourGuide', 'Viator']) if (!(guide.activities ?? []).some((row) => row.links?.some((link) => link.partner === partner))) say('activities', `none on ${partner}`);
  list('around', 2, 7, way);
  list('arriving', 1, 5, way);
  if (!['Easy', 'Some planning', 'Hard'].includes(guide.ease?.level)) say('ease', 'Easy, Some planning or Hard');
  text('ease.text', guide.ease?.text, 240, 20);
  source('ease', guide.ease?.source);
  list('know', 4, 9, line);
  list('scams', 1, 7, line);
  list('safety', 2, 6, line);
  list('tips', 4, 10, line);
  const months = Object.entries(guide.months ?? {});
  if (!months.length) say('months', 'is empty');
  for (const [month, row] of months) {
    if (!/^(1[0-2]|[1-9])$/.test(month)) say(`months.${month}`, '1 to 12');
    if (!(row.why?.length >= 2 && row.why.length <= 4)) say(`months.${month}.why`, '2 to 4 reasons');
    (row.why ?? []).forEach((one, i) => line(one, `months.${month}.why[${i}]`));
    if (!Array.isArray(row.festivals)) say(`months.${month}.festivals`, 'a list, empty when there are none');
    (row.festivals ?? []).forEach((one, i) => {
      line(one, `months.${month}.festivals[${i}]`);
      text(`months.${month}.festivals[${i}].when`, one.when, 80);
    });
  }
  return bad;
}

const regions = ['North', 'West', 'Central', 'South', 'East', 'Northeast', 'Islands'];
/** The places a state's own page says something about are its sights; each line names a Wikipedia article. */
export function stateProblems(state, file = '') {
  const bad = [];
  const say = (where, what) => bad.push(`${where}: ${what}`);
  const text = (where, value, max, min = 1) => {
    if (typeof value !== 'string' || value.trim() !== value || value.length < min) return say(where, 'needs text without spaces around it');
    if (value.length > max) say(where, `${value.length} letters, at most ${max}`);
    if (sentence.test(value)) say(where, 'no dashes, exclamation marks or links in text');
  };
  const photo = (where, row) => {
    if (!row) return;
    if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(row.url) || !/^https:\/\/commons\.wikimedia\.org\//.test(row.page) || !row.by || !row.licence || /NC|ND/.test(row.licence)) say(where, 'a free photo from Commons, with who made it, the licence and its page');
  };
  const list = (name, min, max, each) => {
    const rows = state[name];
    if (!Array.isArray(rows) || rows.length < min || rows.length > max) return say(name, `has ${rows?.length}, wants ${min} to ${max}`);
    rows.forEach((row, i) => {
      const at = `${name}[${i}]`;
      text(`${at}.name`, row.name ?? row.title, 60);
      text(`${at}.text`, row.text, 130, 12);
      if (typeof row.wiki !== 'string' || !row.wiki) say(at, 'needs the article it was checked against');
      if (entry.test(row.text)) say(at, 'entry rules only in permit, from an official site');
      photo(at, row.photo);
      each?.(row, at);
    });
  };
  const spot = (at, row) => {
    if (row.lat === undefined && row.lng === undefined) return;
    // All of India, islands included.
    if (!(row.lat > 6 && row.lat < 37.5 && row.lng > 68 && row.lng < 97.5)) say(at, 'is not in India');
  };
  if (file !== `${state.id}.json`) say('id', 'is not the name of the file');
  text('name', state.name, 60);
  text('capital', state.capital, 60);
  text('languages', state.languages, 60);
  text('culture', state.culture, 60, 12);
  text('tagline', state.tagline, 90, 15);
  text('intro', state.intro, 320, 60);
  text('wiki', state.wiki, 60);
  if (!regions.includes(state.region)) say('region', regions.join(', '));
  if (!state.best?.length || state.best.some((m) => !(m >= 1 && m <= 12))) say('best', 'months 1 to 12');
  if (['rain', 'high', 'low'].some((key) => state.climate?.[key]?.length !== 12)) say('climate', 'twelve months');
  spot('lat, lng', state);
  if (state.lat === undefined) say('lat, lng', 'is missing');
  photo('photo', state.photo);
  if (state.permit) {
    text('permit.title', state.permit.title, 40);
    text('permit.text', state.permit.text, 200, 20);
    if (!/^https:\/\/[a-z.]+\.gov\.in\//.test(state.permit.source?.url ?? '')) say('permit', 'only from an official site');
  }
  list('sights', 5, 9, (row, at) => {
    if (!['Heritage', 'Nature', 'Town'].includes(row.type)) say(at, 'Heritage, Nature or Town');
    spot(at, row);
  });
  list('food', 2, 7, (row, at) => typeof row.veg !== 'boolean' && say(at, 'needs veg'));
  list('festivals', 2, 5, (row, at) => {
    text(`${at}.when`, row.when, 60);
    if (!Array.isArray(row.months)) say(at, 'needs months, empty when the date moves through the year');
  });
  list('history', 2, 5, (row, at) => text(`${at}.when`, row.when, 40));
  list('arts', 1, 5);
  return bad;
}

if (process.argv[1]?.endsWith('check-place-guides.mjs')) {
  const files = process.argv.length > 2 ? process.argv.slice(2) : ['content/places', 'content/countries', 'content/states'].flatMap((dir) => readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => join(dir, name)));
  let failed = 0;
  for (const file of files) {
    let found;
    try {
      found = (/states\/[^/]+$/.test(file) ? stateProblems : problems)(JSON.parse(readFileSync(file, 'utf8')), basename(file));
    } catch (error) {
      found = [error.message];
    }
    failed += found.length;
    console.log(`${basename(file)}: ${found.length ? `\n  ${found.join('\n  ')}` : 'fine'}`);
  }
  process.exitCode = failed ? 1 : 0;
}
