import { distanceKm } from '../listings/listings.geo.js';
import { ourName } from './country-names.js';
import { homeCountry } from './getting-there.js';
import { areas, areasFor, islandNamed } from './planner.areas.js';
import type { Answers } from './planner.types.js';
import { homeOfArea } from './trip-route.js';

/** A town of a trip with the country its creator wrote, such as Kochi in "Kerala". */
export type Town = { place: string; country: string };
export type LikeTown = Town & { /** Another town than they asked for, this far in a straight line. */ near?: { to: string; km: number } };

export type Spot = { lat: number; lng: number };
/** Where a town is that we do not hold ourselves. The country is its home: India, not Kerala. */
export type WhereIs = (place: string, home: string) => Spot | null;
const nowhere: WhereIs = () => null;

/** Chiang Rai to Chiang Mai is 153 km. Farther away, a day has little to say about the trip. */
const nearKm = 160;

/** Other names people type for towns creators write about. */
const alsoCalled: Record<string, string> = {
  alappuzha: 'alleppey',
  cappadocia: 'goreme',
  cochin: 'kochi',
  ephesus: 'selcuk',
  'george town': 'penang',
  georgetown: 'penang',
  kapadokya: 'goreme',
  melaka: 'malacca',
};
/** Without capitals and accents, so "Goreme" is Göreme. */
const fold = (name: string) => {
  const plain = name.normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').trim().replace(/\s+/g, ' ').toLowerCase();
  return alsoCalled[plain] ?? plain;
};
const same = (a: string, b: string) => fold(a) === fold(b);

/** The country a trip is in, whatever they call it: United Arab Emirates for Dubai, India for Munnar, Thailand for Bangkok. */
const homeOf = (name: string) => homeCountry(homeOfArea(name) || name);

/** Where a town we hold is. By country, because Kochi is a town in Japan too. */
function pointOf(place: string, home: string, whereIs: WhereIs) {
  for (const country of Object.keys(areas)) {
    if (homeCountry(country) !== home) continue;
    const found = areas[country].find((row) => same(row.name, place)) ?? islandNamed(place, country);
    if (found) return found;
  }
  return whereIs(place, home);
}

const isWhole = (ask: { name: string; home: string }) => ourName(ask.name) === ask.home;

/** Whether a town is what they asked for, or in it. */
function isIn(town: Town, home: string, ask: ReturnType<typeof asksOf>[number]) {
  // A town typed as the whole trip, such as "Istanbul", says no country.
  if (same(town.place, ask.name) && (ask.alone || home === ask.home)) return true;
  if (home !== ask.home) return false;
  return isWhole(ask) || same(town.country, ask.name) || areasFor(ask.name).some((row) => same(row.name, town.place));
}

/** What they asked for: each town, and each country, state or town of the trip without one. */
function asksOf(answers: Answers) {
  const countries = answers.countries?.length ? answers.countries : [answers.destination];
  const places = answers.places ?? answers.areas.map((place) => ({ place, country: countries[0] }));
  const homes = new Set(places.map((row) => homeOf(row.country)));
  return [
    ...places.map((row) => ({ name: row.place, home: homeOf(row.country), alone: false })),
    ...countries.filter((name) => !homes.has(homeOf(name))).map((name) => ({ name, home: homeOf(name), alone: true })),
  ];
}

/** The towns whose days can teach something about this trip: the ones asked for, and others close by. */
export function likeTowns(answers: Answers, towns: Town[], whereIs: WhereIs = nowhere): LikeTown[] {
  const asks = asksOf(answers);
  return towns.flatMap((town): LikeTown[] => {
    const home = homeOf(town.country);
    if (asks.some((ask) => isIn(town, home, ask))) return [town];
    const at = pointOf(town.place, home, whereIs);
    const [near] = asks
      .flatMap((ask) => {
        const to = at && ask.home === home && !isWhole(ask) ? pointOf(ask.name, home, whereIs) : null;
        return at && to ? [{ to: ask.name.replace(/[<>]/g, ''), km: Math.round(distanceKm(at.lat, at.lng, to.lat, to.lng)) }] : [];
      })
      .filter((row) => row.km <= nearKm)
      .sort((a, b) => a.km - b.km);
    return near ? [{ ...town, near }] : [];
  });
}

/** Towns to look up on the map first: those they asked for that no creator wrote about, and those written about in the same country. */
export function unplaced(answers: Answers, towns: Town[]): { place: string; home: string }[] {
  const homed = towns.map((town) => ({ town, home: homeOf(town.country) }));
  const asks = asksOf(answers).filter((ask) => !isWhole(ask) && !homed.some(({ town, home }) => isIn(town, home, ask)));
  const found = asks.flatMap((ask) => {
    const others = homed.filter(({ home }) => home === ask.home);
    return others.length ? [{ place: ask.name, home: ask.home }, ...others.map(({ town, home }) => ({ place: town.place, home }))] : [];
  });
  return [...new Map(found.filter((row) => !pointOf(row.place, row.home, nowhere)).map((row) => [`${fold(row.place)}|${row.home}`, row])).values()];
}
