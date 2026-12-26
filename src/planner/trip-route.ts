import { joinNames, ourName } from './country-names.js';
import { codeOf, visaArea } from './entry-rules.js';
import { areaNamed, areas, areasFor, islandNamed } from './planner.areas.js';
import { destinations } from './planner.catalog.js';

/**
 * The places of a trip in order. A place can come up more than once, each can
 * be in its own country, and the night before one can be spent travelling.
 *
 *   nights 2                 two nights there
 *   nights 2, overnight      a night on the train or plane first, then two nights
 *   nights 0                 a day trip: they sleep in the place before it
 *   nights 0, next overnight a day there, then on to the next place at night
 *   nights 0, overnight      there in the morning, no night: the last day, or on again at night
 */
export type RouteStop = { place: string; nights: number; country?: string; overnight?: boolean; early?: Early };

/** Landing long before check-in: `before` books the night before too, `bags` leaves the bags and waits. */
export const earlyChoices = ['', 'before', 'bags'] as const;
export type Early = (typeof earlyChoices)[number];

/** Someone sleeps at the place before it and comes back in the evening. */
export const isDayTrip = (stops: Pick<RouteStop, 'nights' | 'overnight'>[], k: number) => stops[k].nights === 0 && !stops[k].overnight && !stops[k + 1]?.overnight;

/** Nights away from home, the ones spent travelling included. */
export const nightsIn = (stops: Pick<RouteStop, 'nights' | 'overnight'>[]) => stops.reduce((sum, row) => sum + row.nights + (row.overnight ? 1 : 0), 0);

/** Where the way home starts: the last place that is not a day trip. */
export const leavesFrom = <T extends Pick<RouteStop, 'nights' | 'overnight'>>(stops: T[]): T | undefined => stops.findLast((_, k) => !isDayTrip(stops, k)) ?? stops.at(-1);

/** What is wrong with a route, in words for the traveler, or ''. */
export function routeProblem(stops: Pick<RouteStop, 'place' | 'nights' | 'overnight'>[]) {
  if (!stops.some((row) => row.nights > 0)) return 'Stay at least one night somewhere';
  if (isDayTrip(stops, 0)) return `${stops[0].place} is first, so it needs a night. A day trip starts from the place before it`;
  return '';
}

/**
 * Turns the night journey before stop `k` on or off. On, the night comes out of
 * the place before it, or out of this one (`here`). `free` says which, so a
 * hotel planned for it can go too; null when the trip got a day longer instead.
 */
export function turnNight<T extends RouteStop>(route: T[], k: number, on: boolean, here = false): { stops: T[]; free: 'before' | 'here' | null } {
  const stops = route.map((row) => ({ ...row }));
  const at = stops[k];
  if (!at || on === (at.overnight ?? false)) return { stops, free: null };
  const before = stops[k - 1];
  const own = !before || here || (on && before.nights === 0);
  at.overnight = on;
  if (!on) {
    (own ? at : before).nights += 1;
    return { stops, free: null };
  }
  // A place with a single night keeps it.
  if (own && at.nights < 2) return { stops, free: null };
  (own ? at : before).nights -= 1;
  return { stops, free: own ? 'here' : 'before' };
}

export type JoinedRoute<T> = { stops: T[]; /** Old position to new. */ at: number[] };

/** The same place twice in a row is one stay. Two hotels a creator picked there stay apart. */
export function joinStops<T extends RouteStop & { stayName: string }>(rows: T[]): JoinedRoute<T> {
  const stops: T[] = [];
  const at = rows.map((row) => {
    const before = stops.at(-1);
    if (before && before.nights > 0 && row.nights > 0 && !row.overnight && !row.stayName && before.place === row.place && (before.country ?? '') === (row.country ?? '')) {
      stops[stops.length - 1] = { ...before, nights: before.nights + row.nights };
    } else stops.push(row);
    return stops.length - 1;
  });
  return { stops, at };
}

// ── Countries ───────────────────────────────────────────────────────────────

/** Whether what they typed is a country, or a part of India we plan as one. */
export const isCountry = (name: string) => !!codeOf(name) || destinations.some((row) => row.name === ourName(name));

/** "Korea, Hong Kong and Macau" as three. Only when every part is one we know, so "Trinidad and Tobago" stays whole. */
export function splitCountries(typed: string): string[] {
  const whole = ourName(typed);
  if (!whole) return [];
  if (isCountry(whole)) return [whole];
  const parts = typed.split(/,|&|\+|\/|\s-\s|\band\b|\bthen\b|\bto\b/i).map((part) => part.trim()).filter(Boolean);
  const all = parts.length > 1 && parts.every(isCountry) ? parts : typed.split('-').map((part) => part.trim()).filter(Boolean);
  return all.length > 1 && all.every(isCountry) ? [...new Set(all.map(ourName))] : [whole];
}

/** The country a place of this trip is in: as said, else the one of the trip that has it, else the first. */
export function countryOf(place: string, said: string | undefined, trip: string[]) {
  if (said) return ourName(said);
  const has = (country: string) => !!areasFor(country).length && !!(areaNamed(place, country) ?? islandNamed(place, country));
  const found = trip.find(has);
  if (found) return found;
  // "Hong Kong" typed as a town of a Korea trip.
  if (isCountry(place) && codeOf(place) !== 'IN') return ourName(place);
  return trip[0] ?? '';
}

/** Where a place we hold is, when nobody said: for a sentence such as "Seoul and Taipa". */
export function homeOfArea(place: string) {
  const found = Object.keys(areas).filter((country) => country !== 'Bali' && !!areaNamed(place, country));
  return found.length === 1 ? found[0] : '';
}

/** Every country of a route once, in the order they get there. */
export const countriesIn = (stops: Pick<RouteStop, 'country'>[]) => [...new Set(stops.map((row) => row.country ?? '').filter(Boolean))];

export const tripTitle = (countries: string[]) => `${joinNames(countries)} trip`;

/** The days in a country, from landing to leaving. Going out and coming back makes two entries. */
export type Visit = { country: string; code: string; names: string[]; entries: { from: number; to: number }[]; places: string[] };

type DayLike = { n: number; place: string; country: string; overnight: string; stopIndex: number; home: boolean; trips: { place: string; country: string }[] };

/** Which countries a trip enters, when and how often. One Schengen visa covers its countries, so they count as one. */
export function visitsOf(days: DayLike[]): Visit[] {
  const seen: { n: number; country: string; place: string }[] = [];
  const nights = new Set(days.filter((day) => day.overnight).map((day) => day.n));
  for (const day of days) {
    // Still at home, or in the air.
    if (day.home) continue;
    seen.push({ n: day.n, country: day.country, place: day.place });
    for (const trip of day.trips) seen.push({ n: day.n, ...trip });
    if (day.trips.length) seen.push({ n: day.n, country: day.country, place: day.place });
  }
  const visits: Visit[] = [];
  let open: { visit: Visit; entry: { from: number; to: number } } | null = null;
  for (const at of seen) {
    const code = visaArea(codeOf(at.country)) || at.country;
    if (open && open.visit.code !== code) {
      // They leave on the day they get to the next one, or on the night journey before it.
      if (!nights.has(open.entry.to)) open.entry.to = at.n;
      open = null;
    }
    if (!open) {
      const known = visits.find((row) => row.code === code);
      const visit: Visit = known ?? { country: at.country, code, names: [], entries: [], places: [] };
      if (!known) visits.push(visit);
      const entry = { from: at.n, to: at.n };
      visit.entries.push(entry);
      open = { visit, entry };
    }
    open.entry.to = at.n;
    if (!open.visit.names.includes(at.country)) open.visit.names.push(at.country);
    if (!open.visit.places.includes(at.place)) open.visit.places.push(at.place);
  }
  return visits;
}
