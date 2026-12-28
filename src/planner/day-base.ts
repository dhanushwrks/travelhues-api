import { landsAfter, nightRide, openLeg } from './getting-there.js';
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

/** They came in their own car, so they drive around there too. */
export const withCar = (items: PlanItem[]) => items.some((row) => row.details?.leg === 'there' && row.details?.mode === 'Drive');

const rides = new Set(['Flight', 'Train', 'Ferry', 'Commute']);
const pinned = (row: PlanItem) => row.lat !== null && row.lng !== null;
const point = (row: PlanItem, name = row.title) => ({ name, lat: row.lat, lng: row.lng });
const nameOf = (stay: PlanItem) => stay.title.replace(/, \d+ nights?$/, '');
const isBooked = (stay: PlanItem) => stay.booking === 'booked' || stay.booking === 'attached';

/** A ride back to the stay: ours, or one they typed themself. */
const goesBack = (row: PlanItem, stay: PlanItem) => !!row.details?.back || (rides.has(row.kind) && row.title.toLowerCase().includes(nameOf(stay).toLowerCase()));

/** The stay they wake up in and the one they sleep in, for the way back to it during the day. */
export function staysOn(items: PlanItem[], days: DayShape[], n: number) {
  const named = (stay?: PlanItem) => (stay ? { itemId: stay.id, title: nameOf(stay) } : null);
  return { woke: named(stayOfNight(items, days, n - 1)), sleeps: named(stayOfNight(items, days, n)) };
}

/**
 * The stay a ride back goes to. They can go back in the middle of a day, to
 * freshen up and go out again. On a day that changes stays it is the old one
 * until they check in at the new one; on the last day it is the one they leave.
 */
export function stayBehind(items: PlanItem[], days: DayShape[], row: Pick<PlanItem, 'id' | 'day'>): PlanItem | undefined {
  const woke = stayOfNight(items, days, row.day - 1);
  const sleeps = stayOfNight(items, days, row.day);
  if (!woke || !sleeps || woke.id === sleeps.id) return sleeps ?? woke;
  const today = items.filter((other) => other.day === row.day);
  const at = today.findIndex((other) => other.id === row.id);
  const checkIn = today.findIndex((other) => other.id === sleeps.id);
  return at >= 0 && checkIn > at ? woke : sleeps;
}

/** The day ends with the ride back we added. What is new goes before it. */
export const endsBack = (rows: PlanItem[]) => !!rows.at(-1)?.details?.back;

/** The stay of the night after day `n`: the traveler's own, or the one a creator's trip came with. */
export function stayOfNight(items: PlanItem[], days: DayShape[], n: number): PlanItem | undefined {
  const day = days[n - 1];
  if (!day || day.overnight) return undefined;
  const own = items.find((row) => row.kind === 'Stay' && !row.ref && n >= row.day && n < row.day + (row.details?.nights ?? 1));
  // They kept the room until they leave for a flight after midnight.
  if (day.last) return nightRide(items, n) && own;
  return (
    own ??
    items.find((row) => row.kind === 'Stay' && row.ref === `stay-${day.stopIndex}`)
  );
}

/** Both ends of a day. Null when there is no stay to leave or to go back to, or nothing to do that day. */
export function dayEnds(items: PlanItem[], days: DayShape[], n: number): { start: DayEnd | null; end: DayEnd | null } {
  const day = days[n - 1];
  const today = items.filter((row) => row.day === n && row.kind !== 'Note');
  if (!day || day.home || !today.length) return { start: null, end: null };
  const car = withCar(items);
  const end = (stay: PlanItem, place: PlanItem, back: boolean): DayEnd => {
    const known = !rides.has(place.kind) && pinned(stay) && pinned(place);
    const [from, to] = back ? [point(place), point(stay, nameOf(stay))] : [point(stay, nameOf(stay)), point(place)];
    return {
      title: nameOf(stay),
      itemId: stay.id,
      booked: isBooked(stay),
      placeId: rides.has(place.kind) ? '' : place.id,
      options: known ? hopBetween(from, to, day.country || undefined, car) : [],
    };
  };
  const woke = stayOfNight(items, days, n - 1);
  const sleeps = stayOfNight(items, days, n);
  const [first, last] = [today[0], today.at(-1)!];
  return {
    start: woke && first.id !== woke.id && !first.details?.back ? end(woke, first, false) : null,
    // They are there already, or put their own ride back on the day.
    end: sleeps && last.id !== sleeps.id && !goesBack(last, sleeps) ? end(sleeps, last, true) : null,
  };
}

/** The stay they leave for good that morning. Null while they sleep there again, or had none. */
export function checkOutOf(items: PlanItem[], days: DayShape[], n: number): { itemId: string; title: string; time: string; booked: boolean } | null {
  const woke = stayOfNight(items, days, n - 1);
  const sleeps = stayOfNight(items, days, n);
  // Two bookings in a row at one hotel: nobody packs in between.
  if (!woke || (sleeps && nameOf(sleeps) === nameOf(woke))) return null;
  return { itemId: woke.id, title: nameOf(woke), time: woke.details?.checkOut ?? '', booked: isBooked(woke) };
}

type Leaving = Pick<DayShape, 'last' | 'overnight'>;
const leaves = (day?: Leaving) => !!day && (day.last || !!day.overnight);

/** Whether the day closes with the ride back, so that whatever is added goes before it. On a day they leave, they go on from the stay. */
export const closesBack = (rows: PlanItem[], day?: Leaving) => !leaves(day) && endsBack(rows);

/** Where the journey away starts on the day they leave: its ride to the airport, else the flight or train itself. -1: not a day like that. */
export const leavesAt = (rows: PlanItem[], day?: Leaving) => (leaves(day) ? rows.findIndex((row) => (rides.has(row.kind) && row.kind !== 'Commute') || row.details?.leg === 'home' || !!(row.kind === 'Commute' && row.details?.to)) : -1);

/** The flight that takes them there: the first one on day 1. */
export const isWayOut = (flight: Pick<PlanItem, 'kind' | 'day'>, others: PlanItem[]) => flight.kind === 'Flight' && flight.day === 1 && !others.some((row) => row.kind === 'Flight' && !openLeg(row));

/** Where the flight out goes on day 1: before all they do there, but after what has an earlier time and the ride to the airport. */
export function outboundSlot(rows: PlanItem[], flight: Pick<PlanItem, 'time'>) {
  const at = rows.findIndex((row) => !(row.time && flight.time && row.time <= flight.time) && !(row.kind === 'Commute' && row.details?.to) && row.kind !== 'Note');
  return at < 0 ? rows.length : at;
}

/** The words of a ride back, from where they are then to where they sleep now. */
export function backTo(row: PlanItem, items: PlanItem[], days: DayShape[]): { title: string; sub: string; mapUrl: string } {
  const stay = stayBehind(items, days, row);
  if (!stay) return { title: 'Back to your stay', sub: '', mapUrl: '' };
  const today = items.filter((other) => other.day === row.day && other.kind !== 'Note');
  const before = today.slice(0, Math.max(0, today.findIndex((other) => other.id === row.id))).at(-1);
  const [way] = before && !rides.has(before.kind) && pinned(before) && pinned(stay) && before.id !== stay.id ? hopBetween(point(before), point(stay, nameOf(stay)), days[row.day - 1]?.country || undefined, withCar(items)) : [];
  return { title: `Back to ${nameOf(stay)}`.slice(0, 160), sub: way ? `${way.mode}, ${way.sub}` : '', mapUrl: way?.url ?? '' };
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
  const to = leaving && away >= 0 ? away : others.length - Number(closesBack(others, day));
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
