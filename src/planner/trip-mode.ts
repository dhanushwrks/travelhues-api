import { BadRequestException } from '@nestjs/common';
import { obj, oneOf, text } from '../commerce/commerce.parse.js';
import { addDays, daysBetween } from './plan-builder.js';
import type { PlannerStore } from './planner.store.js';
import { shiftPhotos } from './trip-photos.js';
import type { ItemKind, PlanItem, TripPlan } from './planner.types.js';

/** What people go to: these are ticked, skipped or moved when a day is closed. */
export const visitKinds = new Set<ItemKind>(['Activity', 'Food', 'Sight']);

/**
 * The latest date it is anywhere. People close a day by the clock of the place
 * they are in, which we do not know, so nothing is refused for being "tomorrow"
 * where the server is.
 */
export function latestToday(now = Date.now()) {
  return new Date(now + 14 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Whether a trip is a completed one: its last day is over everywhere on earth.
 * Nothing is asked, offered or booked for it any more. No dates: never.
 */
export function isOver(lastDay: string, now = Date.now()) {
  return !!lastDay && lastDay < new Date(now - 12 * 3_600_000).toISOString().slice(0, 10);
}

/** The same where the traveler may be: somewhere on earth its last day is over. */
export function mayBeOver(lastDay: string) {
  return !!lastDay && lastDay < latestToday();
}

/** A trip can be started from the day before it begins. */
export function canStart(plan: Pick<TripPlan, 'dateMode' | 'startDate'>, now = Date.now()) {
  return plan.dateMode !== 'flexible' && latestToday(now) >= addDays(plan.startDate, -1);
}

export const dayLogId = (planId: string, date: string) => `${planId}:${date}`;

export function parseVisit(value: unknown) {
  return oneOf(obj(value, 'Visit').state, ['', 'visited', 'skipped'] as const, 'State');
}

export type ClosedDay = { line: string; visited: string[]; skipped: string[]; moved: { id: string; day: number }[] };

export function parseClosedDay(value: unknown): ClosedDay {
  const body = obj(value ?? {}, 'Day');
  const rows = (raw: unknown) => {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw) || raw.length > 200) throw new BadRequestException('That day is not valid');
    return raw as unknown[];
  };
  const id = (raw: unknown) => text(raw, 'Item', 64, { required: true });
  const closed = {
    line: text(body.line, 'What you wrote', 500),
    visited: rows(body.visited).map(id),
    skipped: rows(body.skipped).map(id),
    moved: rows(body.moved).map((raw) => {
      const row = obj(raw, 'Item');
      if (!Number.isInteger(row.day)) throw new BadRequestException('Pick a day to move it to');
      return { id: id(row.id), day: row.day as number };
    }),
  };
  const ids = [...closed.visited, ...closed.skipped, ...closed.moved.map((row) => row.id)];
  if (new Set(ids).size !== ids.length) throw new BadRequestException('Each stop can be visited, skipped or moved, not two of them');
  return closed;
}

/** Whether an item may go to another day when a day is closed. Stays and journeys follow the route. */
export const movable = (row: PlanItem) => visitKinds.has(row.kind) || row.kind === 'Note';

/** What the app needs to know about a trip that is under way. */
export function progressView(store: PlannerStore, planId: string) {
  const row = store.find('progress', (item) => item.planId === planId);
  return { startedAt: row?.startedAt ?? '', endedAt: row?.endedAt ?? '' };
}

/** The dates of a trip changed: closed days and photos go along, and a trip that is now far away has not started. */
export async function shiftProgress(store: PlannerStore, planId: string, from: string, to: string) {
  const by = daysBetween(from, to);
  if (!by) return;
  await shiftPhotos(store, planId, from, to);
  const logs = store.filter('dayLogs', (row) => row.planId === planId);
  if (logs.length) {
    await store.remove('dayLogs', (row) => row.planId === planId);
    await store.put('dayLogs', logs.map((row) => {
      const onDate = addDays(row.onDate, by);
      return { ...row, onDate, id: dayLogId(planId, onDate) };
    }));
  }
  if (!canStart({ dateMode: 'specific', startDate: to })) await store.remove('progress', (row) => row.planId === planId);
}
