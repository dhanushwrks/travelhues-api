import { describe, expect, it } from 'vitest';
import { bestSlot, dayEnds } from './day-base.js';
import { daysFromStops } from './plan-builder.js';
import { problemsIn, withRoom, type CheckedItem } from './plan-check.js';
import type { PlanItem } from './planner.types.js';

const item = (id: string, day: number, kind: PlanItem['kind'], lat: number | null, more: Partial<PlanItem> = {}) =>
  ({ id, day, kind, title: id, lat, lng: lat === null ? null : 100.5, time: '', ref: '', booking: 'none', details: {}, ...more }) as PlanItem;
const days = daysFromStops([{ place: 'Bangkok', nights: 2, country: 'Thailand', stayName: '' }, { place: 'Krabi', nights: 1, country: 'Thailand', stayName: '' }], '');
const hotel = item('Hotel', 1, 'Stay', 13.75, { booking: 'attached', details: { nights: 2 } });

describe('a day from stay to stay', () => {
  it('leaves from the stay and goes back to it', () => {
    const { start, end } = dayEnds([hotel, item('Temple', 2, 'Sight', 13.76), item('Market', 2, 'Food', 13.8)], days, 2);
    expect(start).toMatchObject({ title: 'Hotel', booked: true, placeId: 'Temple' });
    expect(start!.options[0].title).toBe('Walk to Temple');
    expect(end).toMatchObject({ itemId: 'Hotel', placeId: 'Market' });
    expect(end!.options[0].title).toContain('to Hotel');
  });
  it('goes to the new stay on a day that changes place, and to none on the last day', () => {
    const rows = [hotel, item('Beach', 3, 'Sight', 8), item('Resort', 3, 'Stay', 8.01, { details: { nights: 1 } }), item('Dinner', 3, 'Food', 8.02), item('Cafe', 4, 'Food', 8)];
    expect(dayEnds(rows, days, 3).start?.title).toBe('Hotel');
    expect(dayEnds(rows, days, 3).end?.title).toBe('Resort');
    expect(dayEnds(rows, days, 4)).toMatchObject({ start: { title: 'Resort' }, end: null });
  });
  it('invents no stay, and no way when a ride of their own is there', () => {
    expect(dayEnds([item('Temple', 2, 'Sight', 13.76)], days, 2)).toEqual({ start: null, end: null });
    expect(dayEnds([hotel, item('Bus', 2, 'Commute', null)], days, 2).start?.options).toEqual([]);
    expect(dayEnds([hotel, item('Taxi to Hotel', 2, 'Commute', null)], days, 2).end).toBeNull();
  });
  it('puts a new place where the detour is smallest', () => {
    const rows = [item('Near', 2, 'Sight', 13.76), item('Far', 2, 'Sight', 13.9)];
    expect(bestSlot(rows, { title: 'Between', lat: 13.8, lng: 100.5 }, days[1], hotel)).toBe(1);
  });
});

describe('checking a plan', () => {
  const place = (title: string, lat: number, time = ''): CheckedItem => ({ title, lat, lng: 100.5, time, kind: 'Sight', sub: '' });
  const day = (n: number, items: CheckedItem[]) => ({ n, place: 'Bangkok', country: 'Thailand', last: false, away: false, point: { lat: 13.75, lng: 100.5 }, items });
  it('finds a zigzag, a repeat, a place too far away and one nobody knows', () => {
    const found = problemsIn([day(1, [place('A', 13.7), place('B', 13.9), place('C', 13.71)]), day(2, [place('A', 13.7), place('Chiang Mai', 18.8), { ...place('Nowhere', 0), lat: null, unsure: true }])]).join('\n');
    for (const words of ['back and forth', 'on day 1 already', 'Choose something closer', 'not found on Google Maps']) expect(found).toContain(words);
    expect(problemsIn([day(1, [place('A', 13.7), place('B', 13.71)])])).toEqual([]);
  });
  it('leaves time to get there', () => {
    expect(withRoom([place('A', 13.7, '10:00'), place('B', 13.8, '10:30')]).map((row) => row.time)).toEqual(['10:00', '11:30']);
  });
});
