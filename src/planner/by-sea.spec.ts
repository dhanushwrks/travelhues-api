import { airportWays } from './airport-ride.js';
import { overWhat } from './by-sea.js';
import { waysTo, type CheckedItem } from './plan-check.js';
import { areas, hopBetween, streetMinutes } from './planner.areas.js';

const komodo = { name: 'Komodo National Park', lat: -8.5277, lng: 119.4833 };
const labuanBajo = { name: 'Le Pirate Restaurant', lat: -8.4923, lng: 119.8769 };
const modes = (from: typeof komodo, to: typeof komodo) => hopBetween(from, to, 'Indonesia').map((row) => row.mode);
const spot = (country: string, name: string) => areas[country].find((row) => row.name === name)!;

describe('places with water in between', () => {
  it('sends nobody from Komodo to Labuan Bajo by taxi', () => {
    const [boat, ...rest] = hopBetween(komodo, labuanBajo, 'Indonesia');
    expect(rest).toEqual([]);
    expect(boat).toMatchObject({ mode: 'Boat', kind: 'Ferry', title: 'Boat to Le Pirate Restaurant' });
    expect(boat.sub).toMatch(/^5\d km, check the times/);
    const row = ({ name, lat, lng }: typeof komodo): CheckedItem => ({ time: '09:00', kind: 'Sight', title: name, sub: '', lat, lng });
    expect(waysTo([row(komodo), row(labuanBajo)], 'Indonesia')[1]).toMatch(/^Boat, 5\d km/);
    // Slower than the road, with a wait at the pier.
    expect(streetMinutes(komodo, labuanBajo)).toBeGreaterThan(120);
  });

  it('knows the usual crossings', () => {
    for (const [country, from, to] of [
      ['Thailand', 'Krabi', 'Phi Phi'], ['Thailand', 'Phi Phi', 'Phuket'], ['Thailand', 'Koh Samui', 'Koh Phangan'], ['Thailand', 'Koh Phangan', 'Koh Tao'],
      ['Indonesia', 'Seminyak', 'Nusa Penida'], ['Indonesia', 'Amed', 'Gili Trawangan'], ['Indonesia', 'Gili Trawangan', 'Kuta Lombok'],
      ['Andaman', 'Port Blair', 'Havelock'], ['Andaman', 'Havelock', 'Neil island'], ['Maldives', 'Malé', 'Maafushi'], ['Philippines', 'Cebu', 'Bohol'], ['Fiji', 'Nadi', 'Mamanuca Islands'],
    ]) expect(overWhat(spot(country, from), spot(country, to), 50), `${from} to ${to}`).toBe('boat');
  });

  it('keeps the road where there is one', () => {
    for (const [country, from, to] of [
      ['Indonesia', 'Ubud', 'Uluwatu'], ['Indonesia', 'Canggu', 'Amed'], ['Indonesia', 'Jakarta', 'Yogyakarta'], ['Thailand', 'Krabi', 'Phuket'], ['Thailand', 'Krabi', 'Koh Lanta'],
      ['Malaysia', 'Ipoh', 'Penang'], ['Hong Kong', 'Kowloon', 'Hong Kong Island'], ['Hong Kong', 'Kowloon', 'Lantau'], ['Macao', 'Macao Peninsula', 'Taipa'], ['Mauritius', 'Grand Baie', 'Le Morne'], ['Fiji', 'Nadi', 'Suva'], ['Vietnam', 'Da Nang', 'Hoi An'],
    ]) expect(overWhat(spot(country, from), spot(country, to), 50), `${from} to ${to}`).toBe('road');
  });

  it('has no taxi where no car drives, and no boat halfway across a country', () => {
    const gili = { name: 'Harbour', lat: -8.351, lng: 116.042 };
    expect(modes(gili, { name: 'Sunset point', lat: -8.358, lng: 116.03 })).toEqual(['Walk']);
    expect(modes(gili, { name: 'Gili Meno', lat: -8.35, lng: 116.057 })).toEqual(['Boat']);
    expect(modes({ name: 'Ubud Palace', lat: -8.5069, lng: 115.2625 }, komodo)).toEqual([]);
  });

  it('takes a boat from an airport on other land', () => {
    expect(airportWays('LBJ', komodo).map((row) => row.mode)).toEqual(['Boat']);
    expect(airportWays('DPS', { name: 'Kelingking', lat: -8.7502, lng: 115.4745 }).map((row) => row.mode)).toEqual(['Boat']);
    expect(airportWays('LBJ', labuanBajo).map((row) => row.mode)).toEqual(['Taxi', 'Public transport']);
    expect(airportWays('BKK', { name: 'Wat Pho', lat: 13.7465, lng: 100.493 }).map((row) => row.mode)).toEqual(['Taxi', 'Public transport']);
  });
});
