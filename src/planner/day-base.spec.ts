import { describe, expect, it } from 'vitest';
import { backTo, bestSlot, checkOutOf, dayEnds, stayBehind, staysOn } from './day-base.js';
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
  it('checks out on the morning they leave for good', () => {
    const resort = item('Resort', 3, 'Stay', 8.01, { details: { nights: 1, checkOut: '10:30' } });
    expect([1, 2, 3, 4].map((n) => checkOutOf([hotel, resort], days, n)?.title ?? '')).toEqual(['', '', 'Hotel', 'Resort']);
    expect(checkOutOf([hotel, resort], days, 4)).toEqual({ itemId: 'Resort', title: 'Resort', time: '10:30', booked: false });
    // Without a stay for the next night they still leave this one; the same hotel booked twice is one stay.
    expect(checkOutOf([hotel], days, 3)?.itemId).toBe('Hotel');
    expect(checkOutOf([hotel, item('Again', 3, 'Stay', 8, { title: 'Hotel', details: { nights: 1 } })], days, 3)).toBeNull();
  });
  it('takes them back to where they sleep, whatever that is by then', () => {
    const back = item('Back', 2, 'Commute', null, { title: 'Back to Old Hotel', details: { back: true } });
    const rows = [hotel, item('Market', 2, 'Food', 13.8), item('Tip', 2, 'Note', null), back];
    expect(dayEnds(rows, days, 2).end).toBeNull();
    expect(backTo(back, rows, days)).toMatchObject({ title: 'Back to Hotel', sub: expect.stringMatching(/^Taxi or tuk-tuk, 7\.\d km, about \d+ min/), mapUrl: expect.stringContaining('google.com/maps') });
    expect(backTo(back, [back], days)).toEqual({ title: 'Back to your stay', sub: '', mapUrl: '' });
    expect(bestSlot([rows[1], back], { title: 'New', lat: 13.76, lng: 100.5 }, days[1], hotel, hotel)).toBeLessThan(2);
  });
  it('goes back to the old stay until they check in at the new one', () => {
    const resort = item('Resort', 3, 'Stay', 8.01, { details: { nights: 1 } });
    const [early, late] = ['Early', 'Late'].map((id) => item(id, 3, 'Commute', null, { details: { back: true } }));
    const rows = [hotel, item('Market', 3, 'Food', 13.8), early, resort, item('Beach', 3, 'Sight', 8), late];
    expect([early, late].map((row) => stayBehind(rows, days, row)?.id)).toEqual(['Hotel', 'Resort']);
    expect(staysOn(rows, days, 3)).toEqual({ woke: { itemId: 'Hotel', title: 'Hotel' }, sleeps: { itemId: 'Resort', title: 'Resort' } });
    // The last day has only the one they leave, and a day after it none.
    expect(stayBehind(rows, days, { id: '', day: 4 })?.id).toBe('Resort');
    expect(staysOn(rows, days, 5)).toEqual({ woke: null, sleeps: null });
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
