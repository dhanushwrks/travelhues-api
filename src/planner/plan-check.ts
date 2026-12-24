import { hopBetween, streetKm, streetMinutes } from './planner.areas.js';
import type { DraftItem } from './planner.types.js';

/**
 * What our own code checks in a plan the AI wrote. The AI is good at choosing
 * places and loose with distances and hours, so those are never left to it.
 */
export type CheckedItem = DraftItem & {
  lat?: number | null;
  lng?: number | null;
  placeId?: string;
  /** Google was asked and knows no such place. */
  unsure?: boolean;
};
export type CheckedDay = { n: number; place: string; country: string; last: boolean; /** They go somewhere else that day. */ away: boolean; point: { lat: number; lng: number } | null; items: CheckedItem[] };

const rides = new Set(['Flight', 'Train', 'Ferry', 'Commute']);
const isPlace = (row: DraftItem) => row.kind === 'Sight' || row.kind === 'Food' || row.kind === 'Activity';
const at = (row: CheckedItem) => ({ name: row.title, lat: row.lat ?? null, lng: row.lng ?? null });
const onMap = (row: CheckedItem) => typeof row.lat === 'number' && typeof row.lng === 'number';
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = (total: number) => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

/** The least time people spend somewhere before they go on. */
const stayFor = (row: DraftItem) => (row.kind === 'Activity' ? 90 : 45);
/** Farther than this from where they sleep is a trip of its own. */
const farKm = 120;

/** The runs of places on the map that follow each other. A ride in between starts a new one. */
function runs(items: CheckedItem[]) {
  const all: CheckedItem[][] = [[]];
  for (const row of items) {
    if (row.kind === 'Note') continue;
    if (rides.has(row.kind)) all.push([]);
    else if (onMap(row)) all.at(-1)!.push(row);
  }
  return all.filter((row) => row.length > 1);
}

const length = (row: CheckedItem[]) => row.slice(1).reduce((sum, item, i) => sum + (streetKm(at(row[i]), at(item)) ?? 0), 0);

function shortest(row: CheckedItem[]): number {
  if (row.length > 6) return length(row);
  let best = Infinity;
  const walk = (done: CheckedItem[], left: CheckedItem[]) => {
    if (!left.length) best = Math.min(best, length(done));
    for (const item of left) walk([...done, item], left.filter((other) => other !== item));
  };
  walk([], row);
  return best;
}

/** Google often knows a real restaurant by a longer name, so this alone is no reason to ask the AI again. */
export const onlyUnsure = (problems: string[]) => problems.every((row) => row.includes('was not found on Google Maps'));

/** What is wrong with a plan, each in one sentence the AI can act on. */
export function problemsIn(days: CheckedDay[]): string[] {
  const problems: string[] = [];
  const seen = new Map<string, number>();
  for (const day of days) {
    for (const row of day.items.filter(isPlace)) {
      if (row.unsure) problems.push(`Day ${day.n}: "${row.title}" was not found on Google Maps in ${day.place}. Use its exact name there, or another place that exists.`);
      const key = row.placeId || row.title.toLowerCase();
      const before = seen.get(key);
      if (before !== undefined && before !== day.n) problems.push(`Day ${day.n}: "${row.title}" is on day ${before} already. Plan something else, unless they asked to go twice.`);
      else seen.set(key, day.n);
      const km = day.point && onMap(row) && !day.away ? streetKm({ name: '', ...day.point }, at(row)) : null;
      if (km !== null && km > farKm) problems.push(`Day ${day.n}: "${row.title}" is about ${Math.round(km)} km from ${day.place}. Choose something closer.`);
    }
    const chains = runs(day.items);
    const road = chains.flatMap((row) => row.slice(1).map((item, i) => streetMinutes(at(row[i]), at(item)) ?? 0)).reduce((a, b) => a + b, 0);
    if (road > 240) problems.push(`Day ${day.n}: about ${Math.round(road / 60)} hours on the road between its places. Keep them closer together.`);
    for (const row of chains) {
      const [now, best] = [length(row), shortest(row)];
      if (now > best * 1.5 && now - best > 6) problems.push(`Day ${day.n}: the order goes back and forth, about ${Math.round(now)} km where ${Math.round(best)} km would do. Put ${row.map((item) => `"${item.title}"`).join(', ')} in route order.`);
    }
  }
  return problems.slice(0, 12);
}

/**
 * Moves a place later when nobody could be there in time after the one before.
 * It stops at 21:30: a day that is too full is for the AI or the traveler to thin out.
 */
export function withRoom<T extends CheckedItem>(items: T[]): T[] {
  let before: T | null = null;
  return items.map((row) => {
    if (row.kind === 'Note' || !row.time) return row;
    if (before && isPlace(before) && isPlace(row)) {
      const travel = streetMinutes(at(before), at(row));
      const soonest = travel === null ? 0 : Math.ceil((minutesOf(before.time) + stayFor(before) + travel) / 15) * 15;
      // Listed earlier than the one before: that is an order of its own, not a tight schedule.
      if (row.time >= before.time && soonest > minutesOf(row.time) && soonest <= 21 * 60 + 30) row = { ...row, time: clock(soonest) };
    }
    before = row;
    return row;
  });
}

/** "Walk, 0.8 km, about 11 min": from the place before, for the draft on screen. */
export function waysTo(items: CheckedItem[], country: string): string[] {
  let before: CheckedItem | null = null;
  return items.map((row) => {
    if (row.kind === 'Note') return '';
    const next = rides.has(row.kind) || !onMap(row) ? null : row;
    const [way] = before && next ? hopBetween(at(before), at(next), country || undefined) : [];
    before = next;
    return way ? `${way.mode}, ${way.sub.replace(' without traffic', '')}` : '';
  });
}
