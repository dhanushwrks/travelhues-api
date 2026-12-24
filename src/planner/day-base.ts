import { landsAfter } from './getting-there.js';
import type { DayShape } from './plan-builder.js';
import { hopBetween, type CommuteOption } from './planner.areas.js';
import type { PlanItem } from './planner.types.js';

/** Where a day starts or ends: the stay, and how to get to the first place or back from the last one. */
export type DayEnd = {
  title: string;
  /** The stay on the plan. */
  itemId: string;
  booked: boolean;
  /** The place it leads to or comes from, or ''. */
  placeId: string;
  /** Empty when one of the two is not on the map, or when they travel some other way. */
  options: CommuteOption[];
};

const rides = new Set(['Flight', 'Train', 'Ferry', 'Commute']);
const pinned = (row: PlanItem) => row.lat !== null && row.lng !== null;
const point = (row: PlanItem, name = row.title) => ({ name, lat: row.lat, lng: row.lng });
const nameOf = (stay: PlanItem) => stay.title.replace(/, \d+ nights?$/, '');

/** The stay of the night after day `n`: the traveler's own, or the one a creator's trip came with. */
export function stayOfNight(items: PlanItem[], days: DayShape[], n: number): PlanItem | undefined {
  const day = days[n - 1];
  if (!day || day.last || day.overnight) return undefined;
  return (
    items.find((row) => row.kind === 'Stay' && !row.ref && n >= row.day && n < row.day + (row.details?.nights ?? 1)) ??
    items.find((row) => row.kind === 'Stay' && row.ref === `stay-${day.stopIndex}`)
  );
}

/** Both ends of a day. Null when there is no stay to leave or to go back to, or nothing to do that day. */
export function dayEnds(items: PlanItem[], days: DayShape[], n: number): { start: DayEnd | null; end: DayEnd | null } {
  const day = days[n - 1];
  const today = items.filter((row) => row.day === n && row.kind !== 'Note');
  if (!day || day.home || !today.length) return { start: null, end: null };
  const end = (stay: PlanItem, place: PlanItem, back: boolean): DayEnd => {
    const known = !rides.has(place.kind) && pinned(stay) && pinned(place);
    const [from, to] = back ? [point(place), point(stay, nameOf(stay))] : [point(stay, nameOf(stay)), point(place)];
    return {
      title: nameOf(stay),
      itemId: stay.id,
      booked: stay.booking === 'booked' || stay.booking === 'attached',
      placeId: rides.has(place.kind) ? '' : place.id,
      options: known ? hopBetween(from, to, day.country || undefined) : [],
    };
  };
  const woke = stayOfNight(items, days, n - 1);
  const sleeps = stayOfNight(items, days, n);
  const [first, last] = [today[0], today.at(-1)!];
  return {
    start: woke && first.id !== woke.id ? end(woke, first, false) : null,
    // They are there already, or put their own ride back on the day.
    end: sleeps && last.id !== sleeps.id && !(rides.has(last.kind) && last.title.toLowerCase().includes(nameOf(sleeps).toLowerCase())) ? end(sleeps, last, true) : null,
  };
}

/**
 * Where a new place without a time fits best on a day: the spot with the
 * smallest detour, counting from the stay and back. Never before they arrive
 * or after they leave. -1: we cannot tell.
 */
export function bestSlot(others: PlanItem[], row: Pick<PlanItem, 'title' | 'lat' | 'lng'>, day: Pick<DayShape, 'last' | 'overnight'>, woke?: PlanItem, sleeps?: PlanItem): number {
  if (row.lat === null || row.lng === null) return -1;
  type At = { lat: number; lng: number };
  const at = (item?: PlanItem): At | null => (item && item.lat !== null && item.lng !== null && !rides.has(item.kind) ? { lat: item.lat, lng: item.lng } : null);
  const here: At = { lat: row.lat, lng: row.lng };
  const leaving = day.last || !!day.overnight;
  const lastRide = others.findLastIndex((item) => rides.has(item.kind) && item.kind !== 'Commute');
  const away = others.findIndex((item) => (day.last ? rides.has(item.kind) : landsAfter(item) > 0));
  const from = leaving ? 0 : lastRide + 1;
  const to = leaving && away >= 0 ? away : others.length;
  let best = { slot: -1, extra: Infinity };
  for (let slot = from; slot <= to; slot++) {
    const before = at(others.slice(0, slot).findLast((item) => item.kind !== 'Note')) ?? (slot === from ? at(woke) : null);
    const after = at(others.slice(slot).find((item) => item.kind !== 'Note')) ?? (slot === to && !leaving ? at(sleeps) : null);
    if (!before && !after) continue;
    const extra = (before ? flat(before, here) : 0) + (after ? flat(here, after) : 0) - (before && after ? flat(before, after) : 0);
    // Equally good: later, after what is planned already.
    if (extra <= best.extra + 0.05) best = { slot, extra: Math.min(extra, best.extra) };
  }
  return best.slot;
}

/** Kilometres in a straight line, near enough within a town. */
function flat(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const x = (b.lng - a.lng) * 111.32 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(x, (b.lat - a.lat) * 110.57);
}
