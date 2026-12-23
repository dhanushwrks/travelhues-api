import { describe, expect, it } from 'vitest';
import { inIndia, isTicket, legChoice, legItem, modesTo, waysFor, withTickets } from './getting-there.js';
import { readTrip } from './trip-ai.js';
import type { Answers, PlanItem } from './planner.types.js';

const item = (row: Partial<PlanItem>) => ({ id: 'x', day: 1, time: '', kind: 'Sight', title: 'A', booking: 'none', source: 'search', details: {}, position: 0, ...row }) as PlanItem;

describe('getting there and back', () => {
  it('knows which places are in India', () => {
    for (const name of ['Kerala', 'Andaman', 'goa', 'Coorg', 'Manali, Himachal Pradesh', 'Leh and Ladakh', 'North India', 'Jammu and Kashmir']) expect(inIndia(name), name).toBe(true);
    for (const name of ['Thailand', 'Indiana', 'Indonesia', 'Goalpara Street', 'Punjab Kitchen', 'Lehi', '']) expect(inIndia(name), name).toBe(false);
  });

  it('offers the road and the rails only inside India, and only a flight to the islands', () => {
    expect(modesTo('Kerala', true)).toEqual(['Flight', 'Train', 'Bus', 'Drive', 'Taxi']);
    expect(modesTo('Andaman', true)).toEqual(['Flight']);
    expect(modesTo('Vietnam', false)).toEqual(['Flight']);
  });

  it('keeps every way, with what the AI knows of it', () => {
    const modes = modesTo('Goa', true);
    const ways = waysFor(modes, [{ mode: 'Train', about: 'About 12 h.' }, { mode: 'Taxi', about: '' }]);
    expect(ways.map((row) => row.mode)).toEqual(modes);
    expect([ways[1].about, ways[4].about]).toEqual(['About 12 h', 'Agree the fare and the return before you go']);
    // Abroad the AI cannot add a train.
    expect(waysFor(['Flight'], [{ mode: 'Train', about: 'Days' }]).map((row) => row.mode)).toEqual(['Flight']);
    expect(legChoice(waysFor(modes, []), '', 'Bus').mode).toBe('Bus');
    expect(legChoice(waysFor(modes, []), 'Drive', 'Bus').mode).toBe('Drive');
  });

  it('says it plainly', () => {
    const way = { mode: 'Train' as const, about: 'About 11 h, overnight' };
    expect(legItem('there', way, { from: 'Bengaluru', place: 'Kochi', part: 'Morning' })).toEqual({ mode: 'Train', kind: 'Train', title: 'Bengaluru to Kochi by train', sub: 'About 11 h, overnight, arrive in the morning' });
    expect(legItem('home', way, { from: '', place: 'Kochi', part: '' }).title).toBe('Train home');
  });

  it('gives way to a ticket, and starts and ends the day', () => {
    const there = item({ id: 'there', kind: 'Train', position: 5, details: { leg: 'there', mode: 'Train', ways: [{ mode: 'Flight', about: '' }, { mode: 'Train', about: '' }] } });
    const home = item({ id: 'home', day: 3, position: 0, details: { leg: 'home', mode: 'Flight', ways: [{ mode: 'Flight', about: '' }] }, kind: 'Flight' });
    const fort = item({ id: 'fort', position: 1 });
    const cafe = item({ id: 'cafe', day: 3, position: 4 });
    expect(withTickets([fort, there, home, cafe]).map((row) => row.id)).toEqual(['there', 'fort', 'cafe', 'home']);
    const train = item({ id: 'ticket', kind: 'Train', position: 2, booking: 'attached' });
    expect(withTickets([fort, there, train]).map((row) => row.id)).toEqual(['fort', 'ticket']);
    // Abroad, the train into town is not the flight.
    expect(withTickets([item({ ...home, day: 1 }), train]).map((row) => row.id)).toEqual(['ticket', 'home']);
    expect(isTicket(item({ kind: 'Commute', title: 'Airport bus', booking: 'attached' }), true)).toBe(false);
    expect(isTicket(item({ kind: 'Commute', title: 'KSRTC bus to Munnar', booking: 'attached' }), true)).toBe(true);
  });

  it('reads the journey next to the days, once', () => {
    const answers = { areas: ['Kochi'], days: 2 } as unknown as Answers;
    const day = (kind: string, title: string) => ({ place: 'Kochi', items: [{ time: '', kind, title, sub: '' }, { time: '', kind: 'Sight', title: `See ${title}`, sub: '' }] });
    const raw = { summary: 'S', days: [day('Flight', 'Fly in'), day('Flight', 'Fly out')], inIndia: true, there: { best: 'Train', ways: [{ mode: 'Train', about: 'About 11 h' }, { mode: 'Rocket', about: '' }, { mode: 'Train', about: 'again' }] }, home: null };
    const getting = { from: 'Bengaluru', mode: '' as const, arrive: 'Evening' as const, leave: 'Morning' as const };
    const anyTime = { ...getting, arrive: '' as const, leave: '' as const };
    const trip = readTrip(raw, answers, false, anyTime);
    expect(trip.days.map((rows) => rows.map((row) => row.kind))).toEqual([['Sight'], ['Sight']]);
    expect(trip.travel).toEqual({ india: true, there: { best: 'Train', ways: [{ mode: 'Train', about: 'About 11 h' }] }, home: { best: '', ways: [] } });
    expect(readTrip(raw, answers).days[0]).toHaveLength(2);

    // Nothing before the arrival or after the departure, and no drive from home inside the day.
    const at = (time: string, kind: string, title: string) => ({ time, kind, title, sub: '' });
    const busy = { ...raw, days: [{ place: 'Kochi', items: [at('08:00', 'Commute', 'Bengaluru to Kochi by car'), at('11:00', 'Sight', 'Fort'), at('19:30', 'Food', 'Dinner')] }, { place: 'Kochi', items: [at('09:00', 'Sight', 'Market'), at('', 'Commute', 'Drive home')] }] };
    const titles = (rows: { title: string }[][]) => rows.map((row) => row.map((item) => item.title));
    expect(titles(readTrip(busy, answers, false, getting).days)).toEqual([['Dinner'], []]);
    // A night train does not arrive in the evening.
    const night = { ...raw, there: { best: 'Train', ways: [{ mode: 'Train', about: 'About 11 h overnight to Ernakulam' }] } };
    expect(readTrip(night, answers, false, getting).travel?.there.ways[0].about).toBe('About 11 h to Ernakulam');
    expect(readTrip(night, answers, false, anyTime).travel?.there.ways[0].about).toBe('About 11 h overnight to Ernakulam');
    // They asked to have it back: it stays.
    expect(titles(readTrip(busy, answers, true, getting).days)).toEqual([['Fort', 'Dinner'], ['Market']]);
  });
});
