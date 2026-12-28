import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { addDays } from './plan-builder.js';
import { TripAi } from './trip-ai.js';
import { copyItems } from './trip-copy.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-night-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-night-files-'));
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; displayName: string }> = { dev: { id: '00000000-0000-4000-8000-0000000000b1', displayName: 'Dev Rao' } };

describe('a way home that leaves after midnight', () => {
  let app: INestApplication;
  let base = '';
  const today = new Date().toISOString().slice(0, 10);
  const soon = addDays(today, 60);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': 'dev' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const said = await response.text();
    return { status: response.status, body: (said ? JSON.parse(said) : null) as any };
  };
  /** From the 1st day of `start` to `nights` later, in Bangkok. */
  const make = async (nights: number, start = soon, items: object[] = []) =>
    (await call('POST', '/plans', { mode: 'self', answers: { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate: start, endDate: addDays(start, nights), who: 'Couple' }, items })).body;
  const home = (date: string, time = '02:00', more: object = {}) => ({ kind: 'Flight', title: 'BKK to BLR', time, date, confirmation: 'AB12CD', details: { from: 'BKK', to: 'BLR', arrive: '04:30' }, ...more });
  const book = (id: string, ...bookings: object[]) => call('POST', `/plans/${id}/bookings`, { bookings });
  const stays = (rows: any[]) => rows.filter((row) => row.kind === 'Stay').map((row) => [row.day, row.nights]);

  beforeAll(async () => {
    const guard = {
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        request.user = people[request.header('x-user') ?? ''];
        return !!request.user;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => app.close());

  it('goes on the day after the trip, with no hotel for that night', async () => {
    const trip = await make(5);
    expect([trip.days.length, stays(trip.todo)]).toEqual([6, [[1, 5]]]);
    const { status, body } = await book(trip.id, home(addDays(soon, 5 + 1)));
    expect(status).toBe(201);
    expect(body.days).toHaveLength(7);
    expect(body.days[5]).toMatchObject({ last: true, homeward: false, leaves: { time: '02:00', title: 'BKK to BLR' } });
    expect(body.days[6]).toMatchObject({ homeward: true, date: addDays(soon, 6), leaves: null });
    expect(body.days[6].items).toMatchObject([{ title: 'BKK to BLR', time: '02:00', booking: 'attached', confirmation: 'AB12CD' }]);
    // The same nights as before, and no way home still to book.
    expect(stays(body.todo)).toEqual([[1, 5]]);
    expect(body.todo.some((row: any) => row.leg === 'home')).toBe(false);
    expect(body.days.flatMap((day: any) => day.items).some((row: any) => row.details.leg === 'home')).toBe(false);
    expect(body.endDate).toBe(addDays(soon, 6));
    // Undo takes the day away again.
    const back = (await call('POST', `/plans/${trip.id}/undo`, { token: body.undo })).body;
    expect([back.days.length, stays(back.todo)]).toEqual([6, [[1, 5]]]);
  });

  it('is gone with the flight, and what was on that day comes back to the last one', async () => {
    const trip = await make(5);
    await book(trip.id, home(addDays(soon, 6)));
    const cab = (await call('POST', `/plans/${trip.id}/items`, { day: 7, kind: 'Commute', title: 'Cab home' })).body;
    const flight = cab.days[6].items.find((row: any) => row.kind === 'Flight');
    // It says it already: nothing to switch on, and nothing to switch off by hand.
    expect((await call('PUT', `/plans/${trip.id}/home-night`, { on: true })).body.days[5].items).toEqual(cab.days[5].items);
    expect((await call('PUT', `/plans/${trip.id}/home-night`, { on: false })).status).toBe(400);
    // One night more: both go along.
    const longer = (await call('PUT', `/plans/${trip.id}/route`, { stops: [{ id: trip.stops[0].id, place: 'Bangkok', nights: 6 }] })).body;
    expect(longer.days[7]).toMatchObject({ homeward: true, items: [{ kind: 'Flight' }, { title: 'Cab home' }] });
    await call('PUT', `/plans/${trip.id}/route`, { stops: [{ id: trip.stops[0].id, place: 'Bangkok', nights: 5 }] });
    const gone = (await call('DELETE', `/plans/${trip.id}/items/${flight.id}`)).body;
    expect(gone.days).toHaveLength(6);
    expect(gone.days[5].items.map((row: any) => row.title)).toContain('Cab home');
  });

  it('needs no hotel for the last night when the trip was made one day longer', async () => {
    const trip = await make(6);
    expect(stays(trip.todo)).toEqual([[1, 6]]);
    const { body } = await book(trip.id, home(addDays(soon, 6)));
    expect(body.days).toHaveLength(7);
    expect(stays(body.todo)).toEqual([[1, 5]]);
    expect(body.days[5]).toMatchObject({ last: false, stay: '', leaves: { time: '02:00' } });
    // A later flight, and they sleep there after all.
    const flight = body.days[6].items[0];
    const late = (await call('PATCH', `/plans/${trip.id}/items/${flight.id}`, { time: '10:00' })).body;
    expect([stays(late.todo), late.days[5].leaves]).toEqual([[[1, 6]], null]);
  });

  it('keeps the hotel of that night when they booked one', async () => {
    const long = { kind: 'Stay', title: 'Riverside', details: { nights: 6 }, date: soon };
    const six = (await book((await make(6)).id, long, home(addDays(soon, 6)))).body;
    expect(six.days[5]).toMatchObject({ stay: 'Riverside', checkOut: null });
    expect(six.days[6].checkOut).toMatchObject({ title: 'Riverside' });
    // The same on a trip that ends the day before.
    const five = (await book((await make(5)).id, long, home(addDays(soon, 6)))).body;
    expect(five.days[5]).toMatchObject({ last: true, stay: 'Riverside', checkOut: null, stays: { sleeps: { title: 'Riverside' } } });
    expect(five.days[6].checkOut).toMatchObject({ title: 'Riverside' });
    expect(stays(five.todo)).toEqual([]);
  });

  it('makes the trip a day longer when it leaves later that day', async () => {
    const trip = await make(5, soon, [{ day: 6, time: '11:00', kind: 'Sight', title: 'Wat Pho' }]);
    const { body } = await book(trip.id, home(addDays(soon, 6), '10:00', { details: { arrive: '12:30' } }));
    expect(body.days).toHaveLength(7);
    expect(body.days[6]).toMatchObject({ last: true, homeward: false, items: [{ title: 'BKK to BLR' }] });
    // What they do on the old last day stays on its date, and that night needs a hotel.
    expect(body.days[5].items.map((row: any) => row.title)).toEqual(['Wat Pho']);
    expect(stays(body.todo)).toEqual([[1, 6]]);
    const back = (await call('POST', `/plans/${trip.id}/undo`, { token: body.undo })).body;
    expect(back.days).toHaveLength(6);
    expect(back.days[5].items.map((row: any) => row.title)).toContain('Wat Pho');
  });

  it('follows a flight that was moved to the next day', async () => {
    const trip = await make(5);
    const old = (await book(trip.id, home(addDays(soon, 5), '18:00'))).body.days[5].items.find((row: any) => row.kind === 'Flight');
    const { body } = await book(trip.id, { ...home(addDays(soon, 6), '10:00'), itemId: old.id });
    // One flight, and a night more: the old one does not count as their way home.
    expect(body.days.flatMap((day: any) => day.items).filter((row: any) => row.kind === 'Flight')).toMatchObject([{ id: old.id, day: 7, time: '10:00' }]);
    expect([body.days[6].last, stays(body.todo)]).toEqual([true, [[1, 6]]]);
  });

  it('is told to Niya, and its ride is not copied to somebody else', async () => {
    const ai = app.get(TripAi);
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    const ask = vi.spyOn(ai, 'ask').mockResolvedValue({ answer: 'Yes', changes: [] });
    const trip = await make(5);
    await book(trip.id, home(addDays(soon, 6)));
    await call('POST', `/plans/${trip.id}/ask`, { message: 'When do I leave?' });
    expect(ask.mock.calls[0][0].days[5].place).toContain('leaves that night for the flight at 02:00, no hotel needed');
    const row = (day: number, kind: string, title: string, more: object = {}) => ({ id: title, day, kind, title, time: '', ref: '', booking: 'none', source: 'search', details: {}, ...more }) as any;
    const copied = copyItems([row(5, 'Commute', 'Ride to the airport', { details: { to: 'BKK' } }), row(5, 'Sight', 'Wat Pho'), row(6, 'Flight', 'BKK to BLR', { time: '02:00' })], { planId: 'x', ownerId: 'y', last: 6, india: false, skipped: new Set(), now: '' });
    expect(copied.map((item) => item.title)).toEqual(['Wat Pho']);
  });

  it('takes the second flight of a way home on the next day without a night more', async () => {
    const trip = await make(5);
    const { body } = await book(trip.id, home(addDays(soon, 5), '18:00', { title: 'BKK to DEL', details: { arrive: '21:00' } }), home(addDays(soon, 6), '07:00', { title: 'DEL to BLR', details: { arrive: '09:45' } }));
    expect(body.days[5].items.map((row: any) => row.title)).toEqual(['BKK to DEL']);
    expect(body.days[6]).toMatchObject({ homeward: true, items: [{ title: 'DEL to BLR' }] });
    expect(stays(body.todo)).toEqual([[1, 5]]);
  });

  it('still refuses what is not a way home, or is later than that', async () => {
    const trip = await make(5);
    for (const row of [{ kind: 'Food', title: 'Dinner', date: addDays(soon, 6) }, { kind: 'Stay', title: 'Hotel', date: addDays(soon, 6) }, home(addDays(soon, 7))]) expect((await book(trip.id, row)).status).toBe(400);
    // Typed by hand it works the same.
    expect((await call('POST', `/plans/${trip.id}/items`, { day: 7, kind: 'Flight', title: 'BKK to BLR', time: '10:00' })).status).toBe(400);
    expect((await call('POST', `/plans/${trip.id}/items`, { day: 7, kind: 'Flight', title: 'BKK to BLR', time: '01:15' })).body.days[6]).toMatchObject({ homeward: true });
  });

  it('gets them to the airport on the evening before', async () => {
    const trip = await make(5, soon, [{ day: 6, time: '18:00', kind: 'Food', title: 'Chinatown' }]);
    const flight = (await book(trip.id, home(addDays(soon, 6)))).body.days[6].items[0];
    expect(flight.ride).toMatchObject({ airport: { code: 'BKK' }, beThereBy: '23:00', dayBefore: true, itemId: null, start: { kind: 'place', title: 'Chinatown' } });
    expect(JSON.stringify(flight.ride.bookAt)).toContain(addDays(soon, 5));
    const ride = (await call('POST', `/plans/${trip.id}/items`, { day: 6, kind: 'Commute', title: 'Ride to Bangkok airport', booking: 'to_book', details: { to: 'BKK' } })).body;
    expect(ride.days[6].items[0].ride.itemId).toBe(ride.days[5].items.at(-1).id);
  });

  it('needs no hotel before a night flight in the middle of a trip either', async () => {
    const trip = await make(5);
    const { body } = await book(trip.id, home(addDays(soon, 2), '01:30', { title: 'BKK to CNX', details: { arrive: '02:50' } }));
    expect(stays(body.todo)).toEqual([[1, 1], [3, 3]]);
  });

  it('works for a trip that is over', async () => {
    const start = addDays(today, -100);
    const trip = await make(5, start);
    expect(stays(trip.missing)).toEqual([[1, 5]]);
    const { body } = await book(trip.id, home(addDays(start, 6)));
    expect(body.days[6]).toMatchObject({ homeward: true, items: [{ title: 'BKK to BLR' }] });
    expect(stays(body.missing)).toEqual([[1, 5]]);
    expect(body.missing.some((row: any) => row.leg === 'home')).toBe(false);
    const six = await book((await make(6, start)).id, home(addDays(start, 6)));
    expect(stays(six.body.missing)).toEqual([[1, 5]]);
  });

  it('says where a ticket goes before it is saved', async () => {
    const ai = app.get(TripAi);
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    const blank = { reference: 'AB12CD', title: '', endDate: '', endTime: '', from: 'BKK', to: 'BLR', carrier: '', number: '', address: '' };
    const read = async (id: string, ...rows: object[]) => {
      vi.spyOn(ai, 'bookings').mockResolvedValue(rows.map((row) => ({ ...blank, kind: 'Flight', ...row })) as any);
      return (await call('POST', `/plans/${id}/read-bookings`, { text: 'Your booking' })).body.bookings.map((row: any) => [row.day, row.after ?? '']);
    };
    const { id } = await make(5);
    expect(await read(id, { date: addDays(soon, 6), time: '02:00' })).toEqual([[7, 'night']]);
    expect(await read(id, { date: addDays(soon, 6), time: '10:00' })).toEqual([[7, 'day']]);
    expect(await read(id, { date: addDays(soon, 5), time: '22:00' })).toEqual([[6, '']]);
    expect(await read(id, { date: addDays(soon, 8), time: '02:00' })).toEqual([[0, '']]);
  });
});
