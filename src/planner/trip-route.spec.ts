import { daysFromStops } from './plan-builder.js';
import { parseAnswers } from './planner.parse.js';
import { countedAsSaid, readTrip, readWish, readWishText, schedule } from './trip-ai.js';
import { countriesIn, countryOf, joinStops, nightsIn, routeProblem, splitCountries, turnNight, visitsOf } from './trip-route.js';

const who = { who: 'Couple', budget: 'Comfort', pace: 'Balanced', interests: [] };
const ask = (more: object) => parseAnswers({ days: 8, month: 'May 2027', ...who, ...more });
const day = (place: string, more: object = {}) => ({ place, country: '', overnight: false, dayTrip: '', items: [{ time: '10:00', kind: 'Sight', title: `Look around ${place}`, sub: '' }], ...more });
const read = (answers: ReturnType<typeof ask>, days: object[], getting?: object) => readTrip({ summary: 'Ok', days, there: { best: 'Flight', ways: [] }, home: { best: 'Flight', ways: [] } }, answers, false, (getting ?? null) as never);

describe('routes', () => {
  it('reads countries the way people type them', () => {
    expect(splitCountries('korea-Hongkong-macau')).toEqual(['Korea', 'Hong Kong', 'Macao']);
    expect(splitCountries('Thailand then Viet Nam')).toEqual(['Thailand', 'Vietnam']);
    expect(splitCountries('Trinidad and Tobago')).toEqual(['Trinidad and Tobago']);
    expect(splitCountries('Goa')).toEqual(['Goa']);
    expect(countryOf('Taipa', '', ['Korea', 'Macao'])).toBe('Macao');
    expect(countryOf('Hong Kong', '', ['Korea'])).toBe('Hong Kong');
    // A town we do not hold stays in the first country rather than hopping to a namesake.
    expect(countryOf('Suwon', '', ['Korea', 'Macao'])).toBe('Korea');
  });

  it('counts nights, and turns one into a journey and back', () => {
    const stops = [{ place: 'Bangkok', nights: 3 }, { place: 'Chiang Mai', nights: 2 }];
    const night = turnNight(stops, 1, true);
    expect(night).toEqual({ free: 'before', stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2, overnight: true }] });
    expect([nightsIn(stops), nightsIn(night.stops)]).toEqual([5, 5]);
    expect(turnNight(night.stops, 1, false).stops.map((row) => row.nights)).toEqual([3, 2]);
    expect(turnNight(stops, 0, true)).toMatchObject({ free: 'here', stops: [{ nights: 2, overnight: true }, { nights: 2 }] });
    // One night there is kept: the trip gets a day longer.
    expect(turnNight([{ place: 'Seoul', nights: 1 }], 0, true)).toEqual({ free: null, stops: [{ place: 'Seoul', nights: 1, overnight: true }] });
    expect(routeProblem([{ place: 'Macao', nights: 0 }])).toContain('at least one night');
  });

  it('puts several day trips on days of their own, and a stop on the way on the day they leave', () => {
    const row = (place: string, nights: number, overnight = false) => ({ place, nights, overnight, stayName: '', country: '' });
    const trips = daysFromStops([row('Kowloon', 4), row('Macao', 0), row('Lantau', 0), row('Seoul', 1)], '');
    expect(trips.map((d) => d.trips.map((t) => t.place))).toEqual([[], [], ['Macao'], ['Lantau'], [], []]);
    const through = daysFromStops([row('Hanoi', 2), row('Hue', 0), row('Hoi An', 1, true)], '');
    expect(through.map((d) => [d.place, d.overnight])).toEqual([['Hanoi', ''], ['Hanoi', ''], ['Hue', 'Hoi An'], ['Hoi An', ''], ['Hoi An', '']]);
    // Two hotels a creator picked in one town stay two stops.
    expect(joinStops([{ ...row('Bali', 2), stayName: 'A' }, { ...row('Bali', 1), stayName: 'B' }, row('Bali', 1)]).stops.map((r) => r.nights)).toEqual([2, 2]);
  });

  it('counts entries to a country, with one for all of the Schengen area', () => {
    const visits = (...rows: [string, string, number][]) => visitsOf(daysFromStops(rows.map(([place, country, nights]) => ({ place, country, nights, stayName: '' })), '')).map((v) => [v.code, v.entries.length, v.names.length]);
    expect(visits(['Paris', 'France', 2], ['Rome', 'Italy', 2])).toEqual([['EU', 1, 2]]);
    expect(visits(['Paris', 'France', 2], ['London', 'United Kingdom', 2], ['Rome', 'Italy', 1])).toEqual([['EU', 2, 2], ['GB', 1, 1]]);
  });
});

describe('what Niya writes', () => {
  it('gets the route day by day once every place has its nights', () => {
    const places = [{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2, overnight: true }, { place: 'Pai', nights: 0 }];
    const said = schedule(ask({ destination: 'Thailand', places, days: 6 }), null);
    expect(said.split('\n').slice(3)).toEqual(['Day 1: Bangkok', 'Day 2: Bangkok', 'Day 3: Bangkok, overnight to Chiang Mai', 'Day 4: Chiang Mai', 'Day 5: Chiang Mai, day trip to Pai', 'Day 6: Chiang Mai']);
    // A whole country: the nights hold, the town is the AI's to pick.
    const lands = schedule(ask({ destination: 'Korea', countries: ['Korea', 'Hong Kong'], places: [{ place: 'Seoul', country: 'Korea', nights: 1 }, { place: 'Hong Kong', country: 'Hong Kong', nights: 1 }], days: 3 }), null);
    expect(lands.split('\n').slice(3)).toEqual(['Day 1: Seoul', 'Day 2: an area you choose in Hong Kong', 'Day 3: an area you choose in Hong Kong']);
    // Nights still open, or more days than nights: the AI shares them out.
    expect(schedule(ask({ destination: 'Thailand', places, days: 8 }), null)).toBe('');
    expect(schedule(ask({ destination: 'Thailand', places: [{ place: 'Bangkok' }], days: 6 }), null)).toBe('');
  });

  it('keeps a second visit apart from the first', () => {
    const answers = ask({ destination: 'Korea', places: [{ place: 'Seoul' }, { place: 'Busan' }, { place: 'Seoul' }] });
    const trip = read(answers, [day('Seoul'), day('Seoul'), day('Seoul'), day('busan'), day('Busan'), day('Seoul'), day('Seoul'), day('Seoul')]);
    expect(trip.route.map((r) => [r.place, r.nights, r.country])).toEqual([['Seoul', 3, 'Korea'], ['Busan', 2, 'Korea'], ['Seoul', 2, 'Korea']]);
  });

  it('takes the country of each area, and night trains without a night in a hotel', () => {
    const answers = ask({ destination: 'Korea', countries: ['Korea', 'Hong Kong'], days: 5 });
    const trip = read(answers, [day('Seoul', { country: 'Korea' }), day('Busan', { country: 'Korea', overnight: true }), day('Kowloon', { country: 'Hong Kong' }), day('Kowloon', { country: 'Hong Kong', dayTrip: '' }), day('Kowloon')]);
    expect(trip.route).toMatchObject([{ place: 'Seoul', nights: 1, country: 'Korea' }, { place: 'Busan', nights: 0 }, { place: 'Kowloon', nights: 2, country: 'Hong Kong', overnight: true }]);
    expect(nightsIn(trip.route)).toBe(4);
    expect(countriesIn(trip.route)).toEqual(['Korea', 'Hong Kong']);
  });

  it('knows a day trip they asked for from a thing to do', () => {
    const answers = ask({ destination: 'Hong Kong', countries: ['Hong Kong', 'Macao'], days: 4, places: [{ place: 'Kowloon', country: 'Hong Kong' }, { place: 'Taipa', country: 'Macao', nights: 0 }] });
    const trip = read(answers, [day('Kowloon'), day('Kowloon', { dayTrip: 'Taipa' }), day('Kowloon', { dayTrip: 'Lantau' }), day('Kowloon')]);
    expect(trip.route.map((r) => [r.place, r.nights])).toEqual([['Kowloon', 2], ['Taipa', 0], ['Kowloon', 1]]);
    expect(daysFromStops(trip.route.map((r) => ({ ...r, stayName: '' })), '').map((d) => d.trips.length)).toEqual([0, 1, 0, 0]);
  });

  it('leaves the evening at home empty when they travel overnight', () => {
    const answers = ask({ destination: 'Korea', days: 4, getting: { from: 'Bengaluru', mode: 'Flight', arrive: 'Night', leave: '', overnight: true } });
    const trip = read(answers, [day('Seoul'), day('Seoul'), day('Seoul'), day('Seoul')], { from: 'Bengaluru', mode: 'Flight', arrive: 'Night', leave: '', overnight: true });
    expect(trip.route).toMatchObject([{ place: 'Seoul', nights: 2, overnight: true }]);
    expect(trip.days[0]).toEqual([]);
    expect(nightsIn(trip.route)).toBe(3);
  });

  it('fills the form from a sentence with several countries, repeats and a night train', () => {
    const wish = readWish({ countries: ['South Korea', 'Hongkong', 'Macau'], places: [{ name: 'Seoul', country: 'Korea', nights: 3 }, { name: 'Busan', country: 'Korea', nights: 0, overnight: true }, { name: 'Seoul', country: 'Korea' }, { name: 'Hong Kong', country: 'Hong Kong' }, { name: 'Taipa', country: 'Macau', dayTrip: true }], overnight: true, days: 10 });
    expect(wish).toMatchObject({ destination: 'Korea', countries: ['Korea', 'Hong Kong', 'Macao'], areas: ['Seoul', 'Busan', 'Seoul', 'Taipa'], overnight: true });
    expect(wish.places).toEqual([
      { place: 'Seoul', country: 'Korea', nights: 3, overnight: false },
      { place: 'Busan', country: 'Korea', nights: null, overnight: true },
      { place: 'Seoul', country: 'Korea', nights: null, overnight: false },
      { place: 'Taipa', country: 'Macao', nights: 0, overnight: false },
    ]);
    // A country with nights of its own, or a day there, keeps them.
    const lands = readWish({ countries: ['Korea', 'Hong Kong', 'Macau'], places: [{ name: 'Seoul', country: 'Korea', nights: 3 }, { name: 'Hong Kong', country: 'Hong Kong', nights: 3 }, { name: 'Macau', country: 'Macau', dayTrip: true }] }, '2026-12-23');
    expect(lands.places.map((at) => [at.place, at.country, at.nights])).toEqual([['Seoul', 'Korea', 3], ['Hong Kong', 'Hong Kong', 3], ['Macao', 'Macao', 0]]);
    expect(readWishText('10 days in Korea, Hong Kong and Macau in May', ['Thailand', 'Korea', 'Hong Kong', 'Macao'], '2026-12-23').countries).toEqual(['Korea', 'Hong Kong', 'Macao']);
  });

  it('counts three days as three days, also when the AI reads them as nights', () => {
    const today = '2026-12-27';
    const bali = (days: number, nights: number) => readWish({ countries: ['Indonesia'], places: [{ name: 'Bali', country: 'Indonesia', nights }, { name: 'Komodo', country: 'Indonesia', dayTrip: true }], days }, today);
    const said = 'Three days in Bali in May. Sunset at Uluwatu temple, and a day trip to Komodo';
    const fixed = countedAsSaid(bali(4, 3), said);
    expect(fixed.days).toBe(3);
    expect(fixed.places.map((at) => at.nights)).toEqual([null, 0]);
    // Right already, or right days with a night too many.
    expect(countedAsSaid(bali(3, 2), said)).toEqual(bali(3, 2));
    expect(countedAsSaid(bali(3, 3), said).places[0].nights).toBeNull();
    // Nights, weeks, or a length for each place: the AI knows better.
    for (const other of ['3 nights in Bali', 'A week in Bali with 3 days in Ubud', '3 days in Ubud and 2 days in Amed', 'Bali in May, with a day trip to Komodo']) expect(countedAsSaid(bali(4, 3), other), other).toEqual(bali(4, 3));
    // A length that is nowhere near what they wrote is something else, such as the days until they leave.
    expect(countedAsSaid(bali(8, 0), 'Leaving in 3 days for Bali').days).toBe(8);
    expect(readWishText('Three days in Indonesia in May', ['Indonesia'], today).days).toBe(3);
    expect(readWishText('5 nights in Indonesia', ['Indonesia'], today).days).toBe(6);
  });
});
