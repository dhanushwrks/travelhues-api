import type { PlannerStore } from './planner.store.js';
import type { ItemVisit, PlanItem, TripPlan } from './planner.types.js';
import type { AskChange } from './trip-ai.js';
import { addDays } from './plan-builder.js';
import { latestToday } from './trip-mode.js';

/** The day and the clock on the phone of someone who is on the trip. */
export type PhoneClock = { date: string; time: string };

/** Apps from before this do not send it, and a clock that makes no sense is left out: Niya then answers as before a trip. */
export function parseClock(value: unknown): PhoneClock | null {
  const row = (value ?? {}) as Record<string, unknown>;
  const date = typeof row.date === 'string' ? row.date : '';
  const time = typeof row.time === 'string' ? row.time : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  // Nowhere on earth is it any other day than this.
  if (date > latestToday() || date < addDays(latestToday(), -2)) return null;
  return { date, time };
}

export type UnderWay = { day: number; time: string; visits: Map<string, ItemVisit['state']>; closed: boolean };

/** Where a started trip is now. Null: not started, over, or not on one of its days. */
export function underWay(store: PlannerStore, planId: string, days: { n: number; date: string }[], clock: PhoneClock | null): UnderWay | null {
  if (!clock) return null;
  const progress = store.find('progress', (row) => row.planId === planId);
  const day = days.find((row) => row.date === clock.date);
  if (!progress || progress.endedAt || !day) return null;
  return {
    day: day.n,
    time: clock.time,
    visits: new Map(store.filter('visits', (row) => row.planId === planId).map((row) => [row.itemId, row.state])),
    closed: !!store.find('dayLogs', (row) => row.planId === planId && row.onDate === clock.date),
  };
}

/**
 * A new stop for an hour of today that is gone keeps its place on the day,
 * without the hour. Left out, the stop it replaces could be removed for nothing.
 */
export const inTime = (now: UnderWay, row: AskChange): AskChange =>
  row.type === 'add' && row.day === now.day && row.time && row.time < now.time ? { ...row, time: '' } : row;

/** What happened stays as it is: no plans for hours that are gone, nothing they visited taken away. */
export function stillPossible(now: UnderWay, row: AskChange, item?: PlanItem) {
  const ahead = row.day > now.day || (row.day === now.day && !now.closed && (!row.time || row.time >= now.time));
  if (row.type === 'add') return ahead;
  if (!item || now.visits.get(item.id) === 'visited') return false;
  return row.type === 'move' ? ahead : item.day >= now.day;
}

/** The days up to today, on the old route and on the new one: a change may only touch what is to come. */
export function keepsThePast(now: UnderWay, before: { n: number; place: string }[], after: { n: number; place: string }[]) {
  return after.length >= now.day && before.slice(0, now.day).every((day, i) => after[i]?.place === day.place);
}

/** What today still holds, by the clock. */
export const leftToday = (now: UnderWay, items: PlanItem[]) =>
  items.filter((row) => row.day === now.day && row.kind !== 'Note' && row.kind !== 'Stay' && !now.visits.has(row.id)).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));

/** Someone is on a trip that was started, by the dates of the trip. */
export function isTravelling(store: PlannerStore, userId: string, lastDay: (plan: TripPlan) => string) {
  const latest = latestToday();
  return store
    .filter('progress', (row) => !row.endedAt)
    .some(({ planId }) => {
      const plan = store.find('plans', (row) => row.id === planId);
      if (!plan || plan.startDate > addDays(latest, 1)) return false;
      if (plan.ownerId !== userId && !store.find('members', (row) => row.planId === planId && row.userId === userId && row.role !== 'viewer')) return false;
      return lastDay(plan) >= addDays(latest, -2);
    });
}
