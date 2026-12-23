import { addDays, dayLabel, type DayShape } from './plan-builder.js';
import { codeOf, entryGuide, planChecks, visaArea, type EntryGuide, type EntryRule } from './entry-rules.js';
import { visitsOf, type Visit } from './trip-route.js';

/**
 * The before-you-go list of a trip that can enter several countries. Each
 * country has its own rules, dated from the day they land there. What one
 * person needs once for the whole trip (a passport, flights, insurance) comes
 * once. A trip to one country reads exactly as it did before 2027.
 */

export type TripVisit = Visit & { guide: EntryGuide; /** YYYY-MM-DD of the first landing, or '' without dates. */ landing: string; own: boolean };

/** `key` is what the app sends back: `visa` for the trip's own country, `visa@HK` for the others. */
export type TripRule = { key: string; rule: EntryRule; visit: TripVisit; wide: boolean };

const once = new Set(['passport', 'id', 'flights', 'stay', 'insurance']);

export function tripEntries(plan: { destination: string; startDate: string; flexible: boolean }, passport: string, days: DayShape[]): TripVisit[] {
  const own = visaArea(codeOf(plan.destination)) || plan.destination;
  return visitsOf(days).flatMap((visit) => {
    const first = addDays(plan.startDate, visit.entries[0].from - 1);
    const guide = entryGuide(visit.country, passport, first);
    return guide ? [{ ...visit, guide, landing: plan.flexible ? '' : first, own: visit.code === own }] : [];
  });
}

/** Every line, once each: the whole trip first, then country by country. One country keeps its own order. */
export function tripRules(visits: TripVisit[]): TripRule[] {
  const keyOf = (visit: TripVisit, key: string) => (once.has(key) || visit.own ? key : `${key}@${visit.code}`);
  const all = visits.flatMap((visit) => visit.guide.rules.map((rule): TripRule => ({ key: keyOf(visit, rule.key), rule, visit, wide: once.has(rule.key) })));
  if (visits.length < 2) return all;
  const wide = new Map<string, TripRule>();
  for (const row of all) {
    if (!row.wide) continue;
    const held = wide.get(row.key);
    // The strictest one speaks for the trip: cover that a visa asks for is not optional.
    if (!held || (held.rule.optional && !row.rule.optional)) wide.set(row.key, row);
  }
  const order = [...once];
  return [...[...wide.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)), ...all.filter((row) => !row.wide)];
}

const times = (n: number) => (n === 2 ? 'twice' : `${n} times`);

/** The lines to show, with dates, words for a second visit, and the country in the title when there are several. */
export function tripChecks(visits: TripVisit[], total: number, places: string[]) {
  const many = visits.length > 1;
  return tripRules(visits).flatMap(({ key, rule, visit, wide }) => {
    const longest = Math.max(...visit.entries.map((row) => row.to - row.from));
    const landing = wide && many ? visits[0].landing : visit.landing;
    const line = planChecks(visit.guide, landing, longest, many ? visit.places : places).find((row) => row.key === rule.key);
    if (!line) return [];
    const name = line.title;
    const steps = [...line.steps];
    const again = visit.entries.length;
    if (again > 1 && !wide) {
      const where = visit.guide.countryName;
      if (rule.key === 'visa' && line.attach && !rule.everyVisit) steps.unshift(`You enter ${where} ${times(again)} on this trip. Ask for a visa with more than one entry.`);
      else if (rule.opensDaysBefore !== undefined) {
        const dates = visit.landing ? `, on ${visit.entries.map((row) => dayLabel(addDays(visit.landing, row.from - visit.entries[0].from)).label).join(' and ')}` : '';
        steps.unshift(`You enter ${where} ${times(again)}${dates}. Do this again for each arrival.`);
      }
    }
    const title = !many || wide || name.toLowerCase().includes(visit.country.toLowerCase()) ? name : `${name}, ${visit.names.length > 1 ? visit.guide.countryName : visit.country}`;
    return [{
      ...line,
      id: key,
      key,
      title,
      steps,
      ...(many && wide && rule.key === 'passport' ? { sub: 'Valid for 6 months after your last country is the safe choice' } : {}),
      // Old apps leave these out. `rule` is the kind of line, whatever its country.
      rule: rule.key,
      name,
      country: wide || !many ? '' : visit.code,
    }];
  });
}

/** How many of the trip's days are spent in a country, for its spending money. */
export const daysIn = (visit: Visit, days: DayShape[]) => Math.max(1, days.filter((day) => !day.home && visit.names.includes(day.country)).length);

/** The day of the trip whose date every passport has to outlast by six months. */
export const passportDay = (visits: TripVisit[]) => Math.max(1, ...visits.filter((row) => row.guide.rules.some((rule) => rule.key === 'passport')).map((row) => (row.guide.passportAfterStay ? row.entries.at(-1)!.to : row.entries[0].from)));
