import { buildPlan, builtInDraft, daysFromStops, fitNights, routeFor, startFromMonth } from './plan-builder.js';
import { hopBetween, movesBetween } from './planner.areas.js';
import { parseAnswers } from './planner.parse.js';
import type { Answers } from './planner.types.js';
import { readBookingText, readLeg, readTrip } from './trip-ai.js';
import { flightOptions, stayOptions } from './travel-options.js';

const answers: Answers = {
  destination: 'Vietnam',
  areas: [],
  dateMode: 'flexible',
  month: 'Mar 2027',
  startDate: '2027-03-06',
  days: 7,
  lengthLabel: '7 days',
  who: 'Couple',
  travellers: 2,
  adults: 2,
  children: 0,
  infants: 0,
  budget: 'Comfort',
  pace: 'Balanced',
  interests: ['Food'],
  brief: '',
};

describe('plan builder', () => {
  it('fits nights to the trip length and keeps a night at each stop', () => {
    expect(fitNights([2, 1, 3], 6)).toEqual([2, 1, 3]);
    expect(fitNights([2, 1, 3], 9).reduce((a, b) => a + b, 0)).toBe(9);
    const short = fitNights([2, 1, 3], 3);
    expect(short.reduce((a, b) => a + b, 0)).toBe(3);
    expect(Math.min(...short)).toBe(1);
  });

  it('starts on the 6th of the picked month', () => {
    expect(startFromMonth('Mar 2027')).toBe('2027-03-06');
  });

  it('makes one day per night plus the day home, each with its stay', () => {
    const days = daysFromStops(
      [
        { place: 'Hanoi', nights: 2, stayName: 'Hotel A' },
        { place: 'Hoi An', nights: 1, stayName: 'Hotel B' },
      ],
      '2027-03-06',
    );
    expect(days.map((d) => d.place)).toEqual(['Hanoi', 'Hanoi', 'Hoi An', 'Hoi An']);
    expect(days[3].last).toBe(true);
    expect(days[3].stay).toBe('None, flying home');
    expect(days[0].label).toBe('Sat 6 Mar');
  });

  it('numbers the days of a flexible trip and dates the days of a fixed one', () => {
    const stops = [{ place: 'Hanoi', nights: 2, stayName: '' }];
    expect(daysFromStops(stops, '').map((d) => [d.label, d.date])).toEqual([['Day 1', ''], ['Day 2', ''], ['Day 3', '']]);
    expect(daysFromStops(stops, '2027-03-06').at(-1)!.date).toBe('2027-03-08');
  });

  it('reads the date, people and budget answers', () => {
    const fixed = parseAnswers({ destination: 'Thailand', dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-12', who: 'Family', adults: 2, children: 1, infants: 1, budget: 'Splurge' });
    expect(fixed).toMatchObject({ days: 7, month: 'Mar 2027', travellers: 4, budget: 'Luxury' });
    expect(parseAnswers({ destination: 'Thailand', dateMode: 'flexible', days: 5, month: 'Apr 2027', who: 'Solo', travellers: 6 })).toMatchObject({ days: 5, travellers: 1, dateMode: 'flexible' });
    // Apps from before this change.
    expect(parseAnswers({ destination: 'Thailand', month: 'Mar 2027', lengthLabel: '5 to 7 days' })).toMatchObject({ days: 7, dateMode: 'flexible' });
    expect(() => parseAnswers({ destination: 'Thailand', dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-06' })).toThrow('one night');
    expect(() => parseAnswers({ destination: 'Thailand', days: 3, month: 'Mar 2027', areas: ['Bangkok', 'Krabi', 'Phuket'] })).toThrow('Pick fewer places');
    expect(() => parseAnswers({ destination: 'Thailand', days: 5, who: 'Friends', adults: 10, infants: 3 })).toThrow('12 people');
  });

  it('spreads the days over the picked areas, in order', () => {
    const route = routeFor({ ...answers, destination: 'Thailand', areas: ['Bangkok', 'Chiang Mai'], days: 8 }, 'self');
    expect(route.map((r) => r.place)).toEqual(['Bangkok', 'Chiang Mai']);
    expect(route[0].nights + route[1].nights).toBe(7);
    expect(routeFor({ ...answers, days: 2 }, 'ai')).toHaveLength(1);
    expect(routeFor(answers, 'self')).toMatchObject([{ place: 'Vietnam', nights: 6, country: 'Vietnam', overnight: false }]);
  });

  it('starts a self plan with only what the traveler added', () => {
    const empty = buildPlan({ ownerId: 'u', answers, mode: 'self' });
    expect(empty.items).toEqual([]);
    const built = buildPlan({
      ownerId: 'u',
      answers,
      mode: 'self',
      items: [{ key: 'stay-a', day: 1, time: '', kind: 'Stay', title: 'My hotel', sub: '', pricePaise: 0, booking: 'attached', confirmation: 'HB1', details: { nights: 2 } }],
    });
    expect(built.items).toHaveLength(1);
    expect(built.keys['stay-a']).toBe(built.items[0].id);
  });

  it('saves the same built-in days the draft showed, without repeats', () => {
    const thai = { ...answers, destination: 'Thailand' };
    const draft = builtInDraft(thai);
    expect(draft.source).toBe('builtin');
    expect(draft.days).toHaveLength(7);
    const { items } = buildPlan({ ownerId: 'u1', answers: thai, mode: 'ai' });
    expect(items.map((row) => row.title)).toEqual(draft.days.flatMap((day) => day.items.map((row) => row.title)));
    const sights = items.filter((row) => row.kind === 'Sight' || row.kind === 'Food').map((row) => row.title);
    expect(new Set(sights).size).toBe(sights.length);
    expect(items.every((row) => row.pricePaise === 0)).toBe(true);
  });

  it('turns the AI answer into a route and drops what does not fit', () => {
    const day = (place: string, ...titles: string[]) => ({ place, items: titles.map((title) => ({ time: '9:00', kind: 'Sight', title, sub: '' })) });
    const raw = { summary: 'Ok', days: [day('bangkok', 'Wat Pho', 'Wat Pho'), day('Bangkok'), day('Krabi', 'Railay'), day('Krabi'), day('Krabi')] };
    const trip = readTrip(raw, { ...answers, areas: ['Bangkok', 'Krabi'], days: 4 });
    expect(trip.route).toMatchObject([{ place: 'Bangkok', nights: 2 }, { place: 'Krabi', nights: 1 }]);
    expect(trip.days).toHaveLength(4);
    expect(trip.days[0]).toEqual([{ time: '09:00', kind: 'Sight', title: 'Wat Pho', sub: '' }]);
    expect(() => readTrip(raw, { ...answers, days: 9 })).toThrow('instead of 9');
    expect(() => readTrip(null, answers)).toThrow();
  });

  it('hands the route, dates and people to the booking partners', () => {
    const fixed = { ...answers, destination: 'Thailand', areas: ['Bangkok', 'Phuket'], dateMode: 'specific' as const, infants: 1, travellers: 3 };
    const flights = flightOptions(fixed, 'DEL');
    expect(flights).toMatchObject({ to: 'BKK', back: 'HKT', options: [] });
    expect(flights.links.map((row) => row.partner)).toEqual(['Aviasales', 'Skyscanner', 'Trip.com']);
    // In at Bangkok and out from Phuket is two single tickets; one airport is a return.
    expect(flights.links[0].go).toMatchObject({ from: 'DEL', to: 'BKK', start: '2027-03-06', infants: 1 });
    expect(flights.links[0].go.end).toBeUndefined();
    expect(flightOptions(fixed, 'DEL', 'home').links[0].go).toMatchObject({ from: 'HKT', to: 'DEL', start: '2027-03-12' });
    expect(flightOptions({ ...fixed, areas: ['Bangkok'] }, 'DEL').links[0].go).toMatchObject({ from: 'DEL', to: 'BKK', start: '2027-03-06', end: '2027-03-12' });
    const open = flightOptions({ ...answers, destination: 'Thailand' }, 'DEL').links[0].go;
    expect(open).toMatchObject({ month: '2027-03' });
    expect(open.start).toBeUndefined();
    expect(stayOptions('Phuket', fixed, '2027-03-09', 3).links[0].go).toMatchObject({ partner: 'booking', place: 'Phuket', start: '2027-03-09', end: '2027-03-12' });
  });

  it('knows common routes and estimates short hops', () => {
    expect(movesBetween('Phi Phi', 'Krabi')[0]).toMatchObject({ kind: 'Ferry', title: 'Phi Phi to Krabi: ferry' });
    const hop = hopBetween({ name: 'Wat Pho', lat: 13.7465, lng: 100.493 }, { name: 'Wat Arun', lat: 13.7437, lng: 100.4889 });
    expect(hop.map((o) => o.mode)).toEqual(['Walk', 'Taxi', 'Tuk tuk', 'Drive']);
    expect(hopBetween({ name: 'a', lat: null, lng: null }, { name: 'b', lat: 1, lng: 1 })).toEqual([]);
  });

  it('finds a labelled booking code without the AI and guesses nothing else', () => {
    expect(readBookingText('flight', 'Your PNR: AB12CD. Flight 6E 1057 to Bangkok')).toMatchObject({ reference: 'AB12CD', out: { number: '6E 1057' } });
    expect(readBookingText('flight', 'Hello from the airline, see you soon')).toEqual({ reference: '', out: null, home: null });
    expect(readBookingText('stay', 'Booking number: 4821.993.112')).toMatchObject({ reference: '4821.993.112' });
  });

  it('keeps the airline code with the flight number', () => {
    const leg = { from: 'BLR', to: 'BKK', date: '2027-03-06', depart: '6:20', arrive: '11:40' };
    expect(readLeg({ ...leg, carrier: '6E', number: '1055' })).toMatchObject({ carrier: '', number: '6E 1055', depart: '06:20' });
    expect(readLeg({ ...leg, carrier: 'IndiGo', number: '6E 1055' })).toMatchObject({ carrier: 'IndiGo', number: '6E 1055' });
  });
});
