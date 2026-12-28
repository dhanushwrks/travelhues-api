import { describe, expect, it } from 'vitest';
import { withCar } from './day-base.js';
import { allTariffs } from './local-rides.js';
import { hopBetween } from './planner.areas.js';

const at = (lat: number, lng: number, name = 'there') => ({ name, lat, lng });
const ways = (from: ReturnType<typeof at>, to: ReturnType<typeof at>, country: string, car = false) => hopBetween(from, to, country, car);
const modes = (...args: Parameters<typeof ways>) => ways(...args).map((row) => row.mode);
const costs = (...args: Parameters<typeof ways>) => Object.fromEntries(ways(...args).filter((row) => row.cost || row.tip).map((row) => [row.mode, row.cost ?? row.tip]));

const oceanPearl = at(12.8745, 74.8420);
const kadri = at(12.8855, 74.8552);

describe('ways around town', () => {
  it('offers a taxi, a tuk tuk, driving, a walk and public transport in Mangaluru, with what they cost', () => {
    const rows = ways(oceanPearl, kadri, 'India');
    expect(rows.map((row) => row.mode)).toEqual(['Taxi', 'Tuk tuk', 'Drive', 'Public transport', 'Walk']);
    expect(rows[0]).toMatchObject({ cost: '₹100 to ₹145', costFrom: 'the official fares in Karnataka' });
    expect(rows[1].cost).toMatch(/^₹\d+ to ₹\d+$/);
    expect(rows[1].costFrom).toBe('the official fares in Dakshina Kannada');
    expect(rows[2].cost).toBeUndefined();
    // The same place, whatever the trip calls its country.
    expect(costs(oceanPearl, kadri, 'Mangaluru')).toEqual(costs(oceanPearl, kadri, 'India'));
  });

  it('puts their own car first when they came in it', () => {
    expect(modes(oceanPearl, kadri, 'India', true)[0]).toBe('Drive');
    expect(ways(oceanPearl, kadri, 'India', true)[0].tip).toBeUndefined();
    expect(withCar([{ details: { leg: 'there', mode: 'Drive' } }] as never)).toBe(true);
    expect(withCar([{ details: { leg: 'there', mode: 'Train' } }] as never)).toBe(false);
  });

  it('follows the state the ride starts in', () => {
    const from = (lat: number, lng: number) => ways(at(lat, lng), at(lat + 0.04, lng), 'India').find((row) => row.mode === 'Tuk tuk')?.costFrom;
    expect(from(9.97, 76.28)).toBe('the official fares in Kerala');
    expect(from(13.05, 80.25)).toBe('the official fares in Tamil Nadu');
    expect(from(12.95, 77.6)).toBe('the official fares in Bengaluru');
    expect(from(19.1, 72.86)).toBe('the official fares around Mumbai');
    expect(from(26.9, 75.8)).toBe('official fares in other parts of India');
    // No autos in the old part of Mumbai, nor in Leh.
    expect(from(18.92, 72.83)).toBeUndefined();
    expect(from(34.16, 77.58)).toBeUndefined();
    // Goa: no official fare for an auto.
    expect(costs(at(15.5, 73.83), at(15.53, 73.8), 'India')).toMatchObject({ Taxi: expect.stringMatching(/^₹430 to/), 'Tuk tuk': 'Agree on the price before you get in' });
  });

  it('adds rupees abroad, and gives no number where nobody sets the fare', () => {
    const bangkok = costs(at(13.7465, 100.493), at(13.7437, 100.5489), 'Thailand');
    expect(bangkok.Taxi).toMatch(/^฿\d+ to ฿\d+, around ₹\d+ to ₹\d+$/);
    expect(bangkok['Tuk tuk']).toBe('Agree on the price before you get in');
    expect(costs(at(7.89, 98.3), at(7.84, 98.34), 'Thailand').Taxi).toBe('See the price in Grab first');
    expect(costs(at(6.93, 79.85), at(6.9, 79.86), 'Sri Lanka')).toMatchObject({ Taxi: 'See the price in PickMe first', 'Tuk tuk': expect.stringMatching(/^Rs /) });
    expect(costs(at(-8.51, 115.26), at(-8.55, 115.2), 'Bali').Taxi).toBe('See the price in Grab first');
    expect(costs(at(27.47, 89.64), at(27.5, 89.6), 'Bhutan').Taxi).toBe('Ask the price before you get in');
    expect(modes(at(31.23, 121.47), at(31.2, 121.43), 'China')).not.toContain('Drive');
  });

  it('offers a train only where one could run', () => {
    expect(modes(oceanPearl, kadri, 'India')).not.toContain('Train');
    // Mangaluru to Udupi, across Bangkok, and Krabi to Khao Lak, which has no railway.
    expect(modes(oceanPearl, at(13.34, 74.75), 'India')).toEqual(['Taxi', 'Drive', 'Train', 'Bus']);
    expect(modes(at(13.7465, 100.493), at(13.7437, 100.5489), 'Thailand')).toEqual(['Taxi', 'Tuk tuk', 'Drive', 'Metro or train', 'Bus']);
    expect(modes(at(8.09, 98.9), at(8.64, 98.25), 'Thailand')).toEqual(['Taxi', 'Drive', 'Public transport']);
    expect(modes(at(-8.51, 115.26), at(-8.83, 115.08), 'Bali')).not.toContain('Train');
  });

  it('never gets cheaper with the distance, and a high fare is not below the low one', () => {
    const low = (text = '') => Number(/[\d,]+/.exec(text)![0].replace(/,/g, ''));
    for (const [lat, lng, country] of [[12.87, 74.84, 'India'], [15.5, 73.9, 'India'], [13.75, 100.5, 'Thailand'], [35.68, 139.75, 'Japan'], [22.32, 114.17, 'Hong Kong'], [10.78, 106.7, 'Vietnam'], [-6.2, 106.83, 'Indonesia']] as const) {
      let before = 0;
      for (const far of [0.01, 0.03, 0.06, 0.1, 0.15]) {
        const { cost } = ways(at(lat, lng), at(lat + far, lng), country).find((row) => row.mode === 'Taxi')!;
        expect(low(cost), `${country} ${far}`).toBeGreaterThanOrEqual(before);
        const [a, b] = cost!.split(', around')[0].split(' to ');
        if (b) expect(low(b)).toBeGreaterThan(low(a));
        before = low(cost);
      }
    }
  });

  it('says whose fares they are', () => {
    for (const row of allTariffs) expect(row.from).toMatch(/fares/);
    expect(allTariffs.filter((row) => row.page).every((row) => row.page.startsWith('https://'))).toBe(true);
  });
});
