import { describe, expect, it } from 'vitest';
import { airportRide, flightAirports, homeAirportOf, startAirport, townOf } from './airport-ride.js';
import type { PlanItem } from './planner.types.js';

const item = (row: Partial<PlanItem>) => ({ kind: 'Flight', title: 'Flight', time: '', booking: 'attached', details: {}, id: 'f', ...row }) as PlanItem;
const trip = { homeAirport: 'BLR', first: true, last: false, there: 'BKK', back: 'KBV' };
const about = { stay: 'Ao Nang Resort', country: 'Thailand', date: '2027-03-09', people: { adults: 2, children: 0, infants: 0 } };

describe('the airport a flight leaves from', () => {
  it('reads the ticket first, then the title, then the trip', () => {
    expect(flightAirports(item({ title: 'BLR to BKK', details: { from: 'BOM', to: 'DMK' } }), trip)).toEqual({ from: 'BOM', to: 'DMK', sure: true });
    expect(flightAirports(item({ title: 'HYD to SIN' }), trip)).toEqual({ from: 'HYD', to: 'SIN', sure: true });
    expect(flightAirports(item({ title: 'Mumbai to Phuket, 6E 1057' }), trip)).toEqual({ from: 'BOM', to: 'HKT', sure: true });
    expect(flightAirports(item({ title: '6E 1057' }), trip)).toEqual({ from: 'BLR', to: 'BKK', sure: false });
    expect(flightAirports(item({ title: 'Flight home' }), { ...trip, first: false, last: true })).toEqual({ from: 'KBV', to: 'BLR', sure: false });
    // Two airports in one city: only the ticket knows.
    expect(flightAirports(item({ title: 'Bangkok to Krabi' }), { ...trip, first: false })).toMatchObject({ from: 'BKK', to: 'KBV', sure: false });
    expect(flightAirports(item({ title: 'Somewhere to Nowhere' }), { ...trip, first: false }).from).toBe('');
  });
});

describe('the ride there', () => {
  it('leaves three hours before a flight abroad and two inside a country', () => {
    const out = item({ time: '12:30' });
    expect(airportRide(out, [out], { from: 'BLR', to: 'BKK', sure: true }, about)).toMatchObject({ airport: { code: 'BLR', name: 'Bengaluru' }, hoursBefore: 3, beThereBy: '09:30', dayBefore: false, itemId: null });
    expect(airportRide(out, [out], { from: 'BKK', to: 'KBV', sure: true }, about)).toMatchObject({ hoursBefore: 2, beThereBy: '10:30' });
    const early = item({ time: '01:15' });
    expect(airportRide(early, [early], { from: 'BLR', to: 'BKK', sure: true }, about)).toMatchObject({ beThereBy: '22:15', dayBefore: true });
    const open = item({ time: '' });
    expect(airportRide(open, [open], { from: 'BLR', to: '', sure: false }, about)).toMatchObject({ hoursBefore: 3, beThereBy: '', dayBefore: false, sure: false });
    expect(airportRide(open, [open], { from: 'XXX', to: '', sure: true }, about)).toBeNull();
  });

  it('starts from where you are at home, and from your stay on the way back', () => {
    const flight = item({});
    const there = new URL(airportRide(flight, [flight], { from: 'BLR', to: 'BKK', sure: true }, about)!.url).searchParams;
    expect([there.get('origin'), there.get('destination')]).toEqual([null, 'Bengaluru airport (BLR)']);
    const back = new URL(airportRide(flight, [flight], { from: 'KBV', to: 'BLR', sure: true }, about)!.url).searchParams;
    expect([back.get('origin'), back.get('destination')]).toEqual(['Ao Nang Resort, Thailand', 'Krabi airport (KBV)']);
  });

  it('finds the ride already on the day, and stops selling once it is booked', () => {
    const flight = item({});
    const taxi = item({ id: 't', kind: 'Commute', title: 'Ride to Bengaluru airport', booking: 'none', details: { to: 'BLR' } });
    const airports = { from: 'BLR', to: 'BKK', sure: true };
    const planned = airportRide(flight, [taxi, flight], airports, about)!;
    expect([planned.itemId, planned.bookAt.map((row) => row.partner)]).toEqual(['t', ['Savaari', 'Booking.com Taxi']]);
    expect(planned.bookAt[0]).toMatchObject({ affiliate: false, go: { partner: 'savaari', vertical: 'transfer', from: 'BLR', place: 'Bengaluru', adults: 2 } });
    expect(airportRide(flight, [{ ...taxi, booking: 'booked' }, flight], airports, about)!.bookAt).toEqual([]);
    // A pickup after landing is another ride.
    expect(airportRide(flight, [flight, { ...taxi, title: 'Airport pickup' }], airports, about)!.itemId).toBeNull();
    expect(airportRide(flight, [flight], { from: 'BKK', to: 'BLR', sure: true }, about)!.bookAt.map((row) => row.partner)).toEqual(['Booking.com Taxi']);
  });
});

describe('where a trip starts', () => {
  it('is the airport they chose when they start from home', () => {
    const me = { homeAirport: 'BLR', homeCity: 'Mysuru' };
    expect(startAirport('mysuru', me)).toBe('BLR');
    expect(startAirport('Mysuru')).toBe('MYQ');
    expect(startAirport('Delhi', me)).toBe('DEL');
    expect(startAirport('Udupi', { homeAirport: 'IXE', homeCity: 'Udupi' })).toBe('IXE');
    expect(startAirport('', me)).toBe('BLR');
    expect(startAirport('')).toBe('BLR');
  });

  it('knows the smaller towns of India, and none abroad', () => {
    expect([homeAirportOf('Jaipur'), homeAirportOf('Bangkok')]).toEqual(['JAI', '']);
    expect([townOf('VTZ'), townOf('BKK')]).toEqual(['Visakhapatnam', '']);
    const out = item({ time: '12:30' });
    expect(airportRide(out, [out], { from: 'JAI', to: 'BLR', sure: true }, about)).toMatchObject({ airport: { name: 'Jaipur' }, hoursBefore: 2 });
  });
});
