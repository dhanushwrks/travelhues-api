import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { parseInviteAccount } from '../people/people.parse.js';
import type { Profile } from '../people/people.types.js';
import { systemTemplates } from './planner.catalog.js';
import { PlannerStore } from './planner.store.js';
import { PlacesSearch } from '../reels/places-search.js';
import { StoreService } from '../store/store.service.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-planner-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-plan-files-'));
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
process.env.ADMIN_TOKEN = 'test-admin';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

type Person = { id: string; username: string; displayName: string; email: string; role: 'traveler' | 'tcc' };
const people: Record<string, Person> = {
  aarav: { id: '00000000-0000-4000-8000-0000000000a1', username: 'aarav', displayName: 'Aarav', email: 'a@x.test', role: 'tcc' },
  dev: { id: '00000000-0000-4000-8000-0000000000b1', username: 'dev', displayName: 'Dev', email: 'd@x.test', role: 'traveler' },
  nila: { id: '00000000-0000-4000-8000-0000000000d1', username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', username: 'meera', displayName: 'Meera', email: 'm@x.test', role: 'traveler' },
};

const answers = { destination: 'Vietnam', month: 'Mar 2027', lengthLabel: '5 to 7 days', who: 'Couple', travellers: 2, budget: 'Comfort', pace: 'Balanced', interests: ['Food'] };

describe('trip planner over HTTP', () => {
  let app: INestApplication;
  let base = '';

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who) headers['x-user'] = who;
    const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };

  beforeAll(async () => {
    const userFrom = (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      return { request, user: people[request.header('x-user') ?? ''] };
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const { request, user } = userFrom(context);
          if (!user) return false;
          request.user = user;
          return true;
        },
      })
      .overrideGuard(OptionalUserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const { request, user } = userFrom(context);
          if (user) request.user = user;
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) {
        draft.profiles.push({ ...person, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
      }
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('plans a trip myself: empty days, then bookings, places and ways around', async () => {
    const mine = { destination: 'Thailand', areas: ['Bangkok', 'Krabi'], dateMode: 'flexible', days: 5, month: 'Mar 2027', who: 'Family', adults: 2, infants: 1, budget: 'Luxury' };
    const created = await call('dev', 'POST', '/plans', {
      answers: mine,
      mode: 'self',
      items: [
        { key: 'out', day: 1, kind: 'Flight', title: 'BLR to BKK', time: '06:30', booking: 'attached', confirmation: 'AB12CD', details: { from: 'BLR', to: 'BKK', number: '6E 1057' } },
        { key: 'stay-0', day: 1, kind: 'Stay', title: 'Riverside', booking: 'attached', confirmation: '4821', details: { nights: 1 } },
      ],
    });
    expect(created.status).toBe(201);
    const plan = created.body;
    expect(plan).toMatchObject({ dateMode: 'flexible', startDate: '', dateRange: 'Mar 2027 · 5 days', travellers: 3 });
    expect(plan.answers).toMatchObject({ infants: 1, budget: 'Luxury', areas: ['Bangkok', 'Krabi'] });
    expect(plan.days.map((d: any) => d.label)).toEqual(['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5']);
    expect(plan.days[0].stay).toBe('Riverside');
    expect(plan.days[1].items).toEqual([]);
    expect(plan.days[0].items.find((i: any) => i.id === plan.created.out).confirmation).toBe('AB12CD');
    expect(plan.todo.map((t: any) => [t.kind, t.place, t.day, t.nights])).toEqual([
      ...(plan.stops[0].nights > 1 ? [['Stay', 'Bangkok', 2, plan.stops[0].nights - 1]] : []),
      ['Move', 'Krabi', plan.stops[0].nights + 1, 0],
      ['Stay', 'Krabi', plan.stops[0].nights + 1, plan.stops[1].nights],
      ['Flight', 'home', 5, 0],
    ]);
    expect(plan.checks.every((c: any) => c.dueOn === null)).toBe(true);

    // Someone else cannot read or change it.
    expect((await call('meera', 'GET', `/plans/${plan.id}`)).status).toBe(403);
    expect((await call('meera', 'POST', `/plans/${plan.id}/days/2/ideas`, {})).status).toBe(403);

    // Things with a time sit in time order; a free text note goes at the end.
    await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Food', title: 'Chinatown', time: '19:00' });
    await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Note', title: 'Carry cash', source: 'note' });
    let view = await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Sight', title: 'Wat Pho', time: '09:00' });
    expect(view.body.days[1].items.map((i: any) => i.title)).toEqual(['Wat Pho', 'Chinatown', 'Carry cash']);
    view = await call('dev', 'PATCH', `/plans/${plan.id}/items/${view.body.days[1].items[0].id}`, { time: '20:30' });
    expect(view.body.days[1].items.map((i: any) => i.title)).toEqual(['Chinatown', 'Wat Pho', 'Carry cash']);

    // Without the AI, ideas come from our own list and skip what is planned.
    const ideas = await call('dev', 'POST', `/plans/${plan.id}/days/2/ideas`, { ask: 'something calm' });
    expect(ideas.body.source).toBe('builtin');
    expect(ideas.body.ideas.map((i: any) => i.title)).not.toContain('Wat Pho');

    // Dragged within a day, then onto another one.
    const order = (day: number, ids: string[], moved: string, who = 'dev') => call(who, 'PUT', `/plans/${plan.id}/days/${day}/order`, { ids, moved });
    const on = (day: number) => view.body.days[day - 1].items as any[];
    const [china, pho, cash] = on(2);
    view = await order(2, [cash.id, china.id, pho.id], cash.id);
    expect(on(2).map((i) => [i.title, i.time])).toEqual([['Carry cash', ''], ['Chinatown', '19:00'], ['Wat Pho', '20:30']]);
    const three = on(3).map((i) => i.id);
    view = await order(3, [pho.id, ...three], pho.id);
    expect(on(2).map((i) => i.title)).toEqual(['Carry cash', 'Chinatown']);
    expect(on(3)[0]).toMatchObject({ id: pho.id, day: 3 });
    // A time that no longer fits is dropped, a booking's never.
    view = await order(3, [pho.id, china.id, ...three], china.id);
    expect(on(3).slice(0, 2).map((i) => [i.title, i.time])).toEqual([['Wat Pho', '20:30'], ['Chinatown', '']]);
    expect((await order(3, [cash.id], cash.id)).status).toBe(409);
    expect((await order(9, [cash.id], cash.id)).status).toBe(404);
    expect((await order(2, [cash.id], cash.id, 'meera')).status).toBe(403);
    // Back as it was, for the rest of this test.
    view = await order(2, [cash.id, pho.id], pho.id);
    view = await order(2, [china.id, pho.id, cash.id], china.id);
    expect(on(2).map((i) => i.title)).toEqual(['Chinatown', 'Wat Pho', 'Carry cash']);

    const move = plan.stops[0].nights + 1;
    const ways = await call('dev', 'GET', `/plans/${plan.id}/days/${move}/commutes`);
    expect(ways.body.groups[0]).toMatchObject({ from: 'Bangkok', to: 'Krabi' });
    expect(ways.body.groups[0].options[0].url).toContain('https://www.google.com/maps/dir/');

    // Edit the route: swap the places and add one. The trip grows by its nights.
    const [bangkok, krabi] = plan.stops;
    const route = await call('dev', 'PUT', `/plans/${plan.id}/route`, { stops: [{ id: krabi.id, place: 'Krabi', nights: 2 }, { id: bangkok.id, place: 'Bangkok', nights: 2 }, { place: 'Pai', nights: 1 }] });
    expect(route.status).toBe(200);
    expect(route.body.stops.map((s: any) => s.place)).toEqual(['Krabi', 'Bangkok', 'Pai']);
    expect(route.body.days).toHaveLength(6);
    expect((await call('dev', 'PUT', `/plans/${plan.id}/route`, { stops: [] })).status).toBe(400);

    // Fix the dates: the same days get dates.
    const dated = await call('dev', 'PUT', `/plans/${plan.id}/dates`, { startDate: '2027-03-20' });
    expect(dated.body).toMatchObject({ dateMode: 'specific', startDate: '2027-03-20', endDate: '2027-03-25' });
    expect(dated.body.days[0].label).toBe('Sat 20 Mar');
    expect((await call('dev', 'PUT', `/plans/${plan.id}/dates`, { startDate: '2002-01-01' })).status).toBe(400);

    const list = await call('dev', 'GET', '/me/plans');
    expect(list.body).toHaveLength(1);
    expect((await call('dev', 'DELETE', `/plans/${plan.id}`)).status).toBe(200);
  });

  it('puts notes between stops, says how to get along, and swaps a stay nobody booked', async () => {
    const plan = (await call('dev', 'POST', '/plans', { answers: { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'flexible', days: 3, month: 'Mar 2027', who: 'Couple' }, mode: 'self' })).body;
    const add = (item: object, who = 'dev') => call(who, 'POST', `/plans/${plan.id}/items`, { day: 1, ...item });
    const pin = (placeId: string, lat: number, lng: number) => ({ placeId, lat, lng, address: 'Bangkok', mapsUrl: '', photoName: '' });
    await add({ kind: 'Sight', title: 'Wat Pho', place: pin('pho', 13.7465, 100.4927) });
    let view = await add({ kind: 'Sight', title: 'Wat Arun', place: pin('arun', 13.7437, 100.4889) });
    const titles = () => view.body.days[0].items.map((i: any) => i.title);
    const [pho, arun] = view.body.days[0].items;
    // Close by: walking comes first.
    expect(view.body.days[0].hops).toEqual([{ from: pho.id, to: arun.id, options: ['Walk', 'Taxi', 'Tuk tuk', 'Drive'].map((mode) => expect.objectContaining({ mode })) }]);

    // A note between the two does not break the way from one to the other.
    view = await add({ kind: 'Note', title: 'Cover your knees', source: 'note', at: 1 });
    expect(titles()).toEqual(['Wat Pho', 'Cover your knees', 'Wat Arun']);
    expect(view.body.days[0].hops).toHaveLength(1);
    expect((await add({ kind: 'Note', title: 'Cover your knees', source: 'note' })).status).toBe(201);
    expect((await add({ kind: 'Sight', title: 'Wat Arun' })).status).toBe(400);
    // Their own way of getting there takes the place of ours.
    view = await add({ kind: 'Commute', title: 'Ferry across the river', at: 2 });
    expect(titles().slice(0, 4)).toEqual(['Wat Pho', 'Cover your knees', 'Ferry across the river', 'Wat Arun']);
    expect(view.body.days[0].hops).toEqual([]);
    expect((await add({ kind: 'Note', title: 'x', at: -1 })).status).toBe(400);

    // A stay from the cards covers its nights, and another one can take its place.
    const stay = (title: string, more = {}) => add({ kind: 'Stay', title, booking: 'to_book', details: { nights: 2 }, place: pin('hotel', 13.74, 100.51), ...more });
    view = await stay('Riverside');
    expect(view.body.todo.filter((t: any) => t.kind === 'Stay')).toEqual([]);
    const first = view.body.days[0].items.find((i: any) => i.title === 'Riverside');
    expect(first.bookAt[0].note).toContain('Riverside');
    view = await stay('Old town house', { replaces: first.id });
    expect(titles()).not.toContain('Riverside');
    expect(view.body.days.map((d: any) => d.stay)).toEqual(['Old town house', 'Old town house', 'None, flying home']);
    const second = view.body.days[0].items.find((i: any) => i.kind === 'Stay');
    await call('dev', 'PATCH', `/plans/${plan.id}/items/${second.id}`, { booking: 'attached', confirmation: '88' });
    expect((await stay('Third', { replaces: second.id })).status).toBe(400);
    expect((await stay('Third', { replaces: pho.id })).status).toBe(400);
    expect((await add({ kind: 'Note', title: 'Mine' }, 'meera')).status).toBe(403);
    await call('dev', 'DELETE', `/plans/${plan.id}`);
  });

  it('goes back to the stay at the end of a day, and says when to check out', async () => {
    const pin = (n: number) => ({ placeId: `g-${n}`, lat: 13.7 + n / 100, lng: 100.5 });
    const trip = { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'flexible', days: 3, month: 'Mar 2027', who: 'Solo' };
    const made = (await call('dev', 'POST', '/plans', { answers: trip, mode: 'self', items: [
      { key: 'stay-0', day: 1, kind: 'Stay', title: 'Riverside', booking: 'attached', details: { nights: 2 }, place: pin(1) },
      { day: 2, kind: 'Sight', title: 'Temple', place: pin(3) },
    ] })).body;
    const path = `/plans/${made.id}`;
    const back = { day: 2, kind: 'Commute', title: 'Back to Riverside', details: { back: true } };
    const added = (await call('dev', 'POST', `${path}/items`, back)).body;
    expect(added.days[1].end).toBeNull();
    expect(added.days[1].items.at(-1)).toMatchObject({ title: 'Back to Riverside', sub: expect.stringContaining('min'), details: { back: true } });
    // Once is enough at the end of a day.
    expect((await call('dev', 'POST', `${path}/items`, back)).status).toBe(400);
    expect((await call('dev', 'POST', `${path}/items`, { ...back, day: 1, kind: 'Sight' })).status).toBe(400);
    // What comes later still goes before the way back.
    for (const [title, more] of [['Market', { place: pin(5) }], ['Dinner', { time: '20:00' }], ['Bring cash', { kind: 'Note' }]] as const) {
      const { days } = (await call('dev', 'POST', `${path}/items`, { day: 2, kind: 'Food', title, ...more })).body;
      expect(days[1].items.at(-1).details.back, title).toBe(true);
    }
    const stay = made.days[0].items.find((row: any) => row.kind === 'Stay');
    const checkOut = async (time: string) => (await call('dev', 'PATCH', `${path}/items/${stay.id}`, { details: { checkOut: time } })).body.days[2].checkOut;
    expect(await checkOut('11:00')).toEqual({ itemId: stay.id, title: 'Riverside', time: '11:00', booked: true });
    // The nights stay as they are, and the time can go again.
    expect((await call('dev', 'GET', path)).body.days[0].items.find((row: any) => row.kind === 'Stay').details.nights).toBe(2);
    expect((await checkOut('')).time).toBe('');
    expect((await call('dev', 'PATCH', `${path}/items/${stay.id}`, { details: { checkOut: '25:00' } })).status).toBe(400);
  });

  it('goes back to the stay in the middle of a day and out again, also on the last day', async () => {
    const pin = (n: number) => ({ placeId: `g-${n}`, lat: 13.7 + n / 100, lng: 100.5 });
    const trip = { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'flexible', days: 3, month: 'Mar 2027', who: 'Solo' };
    const made = (await call('dev', 'POST', '/plans', { answers: trip, mode: 'self', items: [
      { key: 'stay-0', day: 1, kind: 'Stay', title: 'Riverside', booking: 'attached', details: { nights: 2 }, place: pin(1) },
      { day: 2, kind: 'Sight', title: 'Temple', place: pin(3) },
      { day: 3, kind: 'Food', title: 'Last breakfast', place: pin(4) },
    ] })).body;
    const path = `/plans/${made.id}`;
    const add = (body: object) => call('dev', 'POST', `${path}/items`, body);
    const back = (day: number, more = {}) => add({ day, kind: 'Commute', title: 'Back to Riverside', details: { back: true }, ...more });
    expect(made.days[1].stays).toMatchObject({ woke: { title: 'Riverside' }, sleeps: { title: 'Riverside' } });

    // Temple, back to freshen up, then dinner: the ride to dinner starts at the stay.
    await back(2);
    const out = (await add({ day: 2, kind: 'Food', title: 'Dinner', place: pin(6), at: 2 })).body.days[1];
    expect(out.items.map((row: any) => row.title)).toEqual(['Temple', 'Back to Riverside', 'Dinner']);
    expect(out.hops).toEqual([{ from: out.items[1].id, to: out.items[2].id, options: expect.arrayContaining([expect.objectContaining({ title: expect.stringContaining('to Dinner'), sub: expect.stringContaining('7.2 km') })]) }]);
    // And they still sleep there, so the way back is offered again.
    expect(out.end).toMatchObject({ title: 'Riverside', placeId: out.items[2].id });
    expect((await back(2, { at: 2 })).status).toBe(400);
    const twice = (await back(2)).body.days[1];
    expect(twice.items.map((row: any) => !!row.details.back)).toEqual([false, true, false, true]);
    expect(twice.end).toBeNull();

    // The last day: breakfast, back for the bags, then on.
    const last = (await back(3)).body.days[2];
    expect(last.items.at(-1)).toMatchObject({ title: 'Back to Riverside', sub: expect.stringContaining('km') });
    expect(last.stays).toMatchObject({ woke: { title: 'Riverside' }, sleeps: null });
    const on = (await add({ day: 3, kind: 'Sight', title: 'One more temple', place: pin(8), at: 2 })).body.days[2];
    expect(on.items.map((row: any) => row.title)).toEqual(['Last breakfast', 'Back to Riverside', 'One more temple']);
    expect(on.hops[0]).toMatchObject({ from: on.items[1].id, to: on.items[2].id });
    // Without a stay there is nothing to go back to.
    await call('dev', 'DELETE', `${path}/items/${made.days[0].items.find((row: any) => row.kind === 'Stay').id}`);
    expect((await back(2, { at: 0 })).status).toBe(400);
    await call('dev', 'DELETE', path);
  });

  it('shows the airport of a flight with the way to and from it', async () => {
    const google = app.get(PlacesSearch);
    const airports: Record<string, [number, number]> = { BKK: [13.69, 100.75], BLR: [13.2, 77.7] };
    const search = vi.spyOn(google, 'search').mockImplementation(async (query) => {
      const code = query.slice(-3);
      const at = airports[code];
      return (at ? [{ googlePlaceId: `g-${code}`, name: `${code} International Airport`, address: '', lat: at[0], lng: at[1], country: '', mapsUrl: '', photoName: '', types: [] }] : []) as never;
    });
    process.env.GOOGLE_MAPS_SERVER_KEY = 'test-maps';
    try {
      const pin = (n: number) => ({ placeId: `g-${n}`, lat: 13.7 + n / 100, lng: 100.5 });
      const answers = { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-11', who: 'Solo' };
      const made = (await call('dev', 'POST', '/plans', { answers, mode: 'self', items: [{ key: 'stay-0', day: 1, kind: 'Stay', title: 'Riverside', booking: 'attached', details: { nights: 2 }, place: pin(1) }, { day: 3, kind: 'Food', title: 'Last lunch', place: pin(4) }] })).body;
      const path = `/plans/${made.id}`;
      await call('dev', 'POST', `${path}/items`, { day: 1, kind: 'Flight', title: 'BLR to BKK', time: '09:00', booking: 'attached', details: { arrive: '14:20' } });
      await call('dev', 'POST', `${path}/items`, { day: 3, kind: 'Flight', title: 'BKK to BLR', time: '18:00', booking: 'attached', details: { arrive: '20:30' } });
      const { days } = (await call('dev', 'GET', path)).body;
      const [there, home] = [days[0], days[2]].map((day: any) => day.items.find((row: any) => row.kind === 'Flight'));
      expect(there).toMatchObject({ leaves: { code: 'BLR', name: 'Bengaluru airport', through: false }, lands: { code: 'BKK', time: '14:20' } });
      // From home, and nobody else is told where that is.
      expect(there.ride).toMatchObject({ beThereBy: '06:00', start: { kind: 'home', title: '' }, options: [] });
      // The flight out comes before the hotel, whatever was added first, and the flight home stays last.
      expect(days[0].items.map((row: any) => row.kind)).toEqual(['Flight', 'Stay']);
      const lunch = (await call('dev', 'POST', `${path}/items`, { day: 3, kind: 'Sight', title: 'A last temple' })).body.days[2].items;
      expect(lunch.map((row: any) => row.title)).toEqual(['Last lunch', 'A last temple', 'BKK to BLR']);
      const bags = (await call('dev', 'POST', `${path}/items`, { day: 3, kind: 'Commute', title: 'Back to Riverside', details: { back: true } })).body.days[2].items;
      expect(bags.map((row: any) => row.title)).toEqual(['Last lunch', 'A last temple', 'Back to Riverside', 'BKK to BLR']);
      expect(bags[3].ride.start).toEqual({ kind: 'stay', title: 'Riverside' });
      // From the airport to the first place, with how far it is.
      expect(days[0].hops[0]).toMatchObject({ from: there.id, options: expect.arrayContaining([expect.objectContaining({ mode: 'Taxi', sub: expect.stringMatching(/^\d+ km, about \d+ min/) })]) });
      // Going home: from the last place of the day.
      expect(home.ride).toMatchObject({ start: { kind: 'place', title: 'Last lunch' }, options: expect.arrayContaining([expect.objectContaining({ mode: 'Taxi', sub: expect.stringContaining('km') })]) });
      expect(home).toMatchObject({ lands: { code: 'BLR', time: '20:30' } });

      // Landing the morning after: that day starts at the airport.
      await call('dev', 'PATCH', `${path}/items/${there.id}`, { time: '23:30', details: { arrive: '05:10' } });
      await call('dev', 'POST', `${path}/items`, { day: 2, kind: 'Sight', title: 'Temple', place: pin(3) });
      await call('dev', 'DELETE', `${path}/items/${days[0].items.find((row: any) => row.kind === 'Stay').id}`);
      const night = (await call('dev', 'GET', path)).body.days[1];
      expect(night.arrivals).toMatchObject([{ time: '05:10', airport: expect.stringContaining('Bangkok') }]);
      expect(night.start).toMatchObject({ itemId: there.id, title: expect.stringContaining('Bangkok'), options: expect.arrayContaining([expect.objectContaining({ sub: expect.stringContaining('km') })]) });
      await call('dev', 'DELETE', path);
    } finally {
      search.mockRestore();
      delete process.env.GOOGLE_MAPS_SERVER_KEY;
    }
  });

  it('puts a flight they booked before what was already on day 1', async () => {
    const answers = { destination: 'Sri Lanka', areas: ['Colombo'], dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-11', who: 'Solo' };
    const made = (await call('dev', 'POST', '/plans', { answers, mode: 'self', items: [] })).body;
    const path = `/plans/${made.id}`;
    const day1 = (body: any) => body.days[0].items.map((row: any) => row.title);
    await call('dev', 'POST', `${path}/items`, { day: 1, kind: 'Sight', title: 'Colombo National Museum' });
    const booked = await call('dev', 'POST', `${path}/bookings`, { bookings: [{ day: 1, kind: 'Flight', title: 'BLR to CMB' }] });
    expect(day1(booked.body)).toEqual(['BLR to CMB', 'Colombo National Museum']);
    // Its time comes later: it is still the way there.
    const flight = booked.body.days[0].items[0];
    expect(day1((await call('dev', 'PATCH', `${path}/items/${flight.id}`, { time: '09:00' })).body)).toEqual(['BLR to CMB', 'Colombo National Museum']);
    // What they booked for the day they get home has a day too.
    await call('dev', 'PUT', `${path}/home-night`, { on: true });
    const cab = await call('dev', 'POST', `${path}/bookings`, { bookings: [{ day: 4, kind: 'Commute', title: 'Cab home' }] });
    expect(cab.body.days[3].items.map((row: any) => row.title)).toEqual(['Cab home']);
    expect((await call('dev', 'POST', `${path}/bookings`, { bookings: [{ day: 5, kind: 'Commute', title: 'Cab' }] })).status).toBe(400);
    await call('dev', 'DELETE', path);
  });

  it('adds a day to get home on, and takes a name for the trip', async () => {
    const answers = { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-11', who: 'Solo' };
    const made = (await call('dev', 'POST', '/plans', { answers, mode: 'self', items: [] })).body;
    const path = `/plans/${made.id}`;
    const night = async (on: unknown, who = 'dev') => call(who, 'PUT', `${path}/home-night`, { on });
    expect(made.days.map((day: any) => day.homeward)).toEqual([false, false, false]);
    const long = (await night(true)).body;
    expect(long.days.map((day: any) => [day.n, day.last, day.homeward])).toEqual([[1, false, false], [2, false, false], [3, true, false], [4, false, true]]);
    expect(long.days[3]).toMatchObject({ date: '2027-03-12', place: 'Home', stay: '', items: [], checkOut: null });
    expect(long.dateRange).toContain('12');
    expect(long.days[2].items.at(-1)).toMatchObject({ details: { leg: 'home', part: 'Night' }, sub: expect.stringContaining('home the next day') });
    // No hotel is missing for the night they travel.
    expect(long.todo.filter((row: any) => row.kind === 'Stay')).toEqual(made.todo.filter((row: any) => row.kind === 'Stay'));
    // Something for that day, and it survives a change of the route.
    const note = (await call('dev', 'POST', `${path}/items`, { day: 4, kind: 'Note', title: 'Taxi from the airport' })).body;
    expect(note.days[3].items).toHaveLength(1);
    const more = (await call('dev', 'PUT', `${path}/route`, { stops: [{ id: made.stops[0].id, place: 'Bangkok', nights: 3 }] })).body;
    expect(more.days).toHaveLength(5);
    expect(more.days[4]).toMatchObject({ homeward: true, items: [{ title: 'Taxi from the airport' }] });
    // Home the same day after all: nothing is lost.
    const short = (await night(false)).body;
    expect(short.days).toHaveLength(4);
    expect(short.days[3].items.map((row: any) => row.title)).toContain('Taxi from the airport');
    // A ticket says it too.
    const ticket = (await call('dev', 'POST', `${path}/items`, { day: 4, kind: 'Flight', title: 'BKK to BLR', time: '23:50', booking: 'attached', details: { arrive: '02:10' } })).body;
    expect(ticket.days.at(-1)).toMatchObject({ n: 5, homeward: true });
    expect((await night('yes')).status).toBe(400);
    expect((await night(true, 'meera')).status).toBe(403);

    const named = (await call('dev', 'PUT', `${path}/title`, { title: '  Mum turns sixty  ' })).body;
    expect(named.title).toBe('Mum turns sixty');
    // It stays when the route changes, and goes back to the country when it is emptied.
    expect((await call('dev', 'PUT', `${path}/route`, { stops: [{ id: made.stops[0].id, place: 'Bangkok', nights: 2 }] })).body.title).toBe('Mum turns sixty');
    expect((await call('dev', 'PUT', `${path}/title`, { title: '' })).body.title).toBe('Thailand trip');
    expect((await call('dev', 'PUT', `${path}/title`, { title: 'x'.repeat(81) })).status).toBe(400);
    expect((await call('meera', 'PUT', `${path}/title`, { title: 'Mine' })).status).toBe(403);
    await call('dev', 'DELETE', path);
  });

  it('searches food on its own, and things to do with where to book them', async () => {
    const answers = { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'flexible', days: 3, month: 'Mar 2027', who: 'Solo' };
    const made = (await call('dev', 'POST', '/plans', { answers, mode: 'self', items: [] })).body;
    const find = async (query: string) => (await call('dev', 'GET', `/plans/${made.id}/places?day=1&${query}`)).body;
    const eat = await find('want=eat&q=');
    expect(eat.results.length).toBeGreaterThan(0);
    expect(new Set(eat.results.map((row: any) => row.kind))).toEqual(new Set(['Food']));
    expect(eat.bookAt).toEqual([]);
    const activity = await find('want=do&q=cooking%20class');
    expect(activity.bookAt.map((row: any) => row.partner)).toEqual(expect.arrayContaining(['GetYourGuide', 'Klook']));
    expect(JSON.stringify(activity.bookAt)).toContain('cooking class');
    expect((await find('want=do&q=')).bookAt).toEqual([]);
    expect((await find('q=temple')).bookAt).toBeUndefined();
    await call('dev', 'DELETE', `/plans/${made.id}`);
  });

  it('plans China, Georgia, Armenia and Azerbaijan with their own places, visa and help', async () => {
    const offered = (await call(null, 'GET', '/planner/destinations')).body;
    for (const [name, first, cover] of [['China', 'Beijing', 'china'], ['Georgia', 'Tbilisi', 'georgia'], ['Armenia', 'Yerevan', 'armenia'], ['Azerbaijan', 'Baku', 'azerbaijan']]) {
      expect(JSON.stringify(offered), name).toContain(`"name":"${name}"`);
      const page = await call(null, 'GET', `/planner/guide/countries/${name.toLowerCase()}`);
      expect(page.body).toMatchObject({ country: name, cover });
      expect(page.body.places.length).toBeGreaterThan(3);
      const made = await call('dev', 'POST', '/plans', { answers: { destination: name, areas: [first], dateMode: 'specific', startDate: '2027-04-10', endDate: '2027-04-14', who: 'Couple', budget: 'Comfort' }, mode: 'self' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const view = JSON.stringify(made.body);
      expect(view).toContain(first);
      expect(view).toMatch(/isa needed before you fly/);
      // The mission in Tbilisi could not be read, so Georgia has the emergency number only.
      expect(view.includes('Embassy of India')).toBe(name !== 'Georgia');
    }
  });

  it('plans Sri Lanka with its free ETA, its own places and help', async () => {
    const offered = (await call(null, 'GET', '/planner/destinations')).body;
    expect(offered.find((row: any) => row.name === 'Sri Lanka')).toMatchObject({ cover: 'srilanka', visaFree: { label: 'Free ETA online', days: 30 }, budget: { days: 8 } });
    const page = (await call(null, 'GET', '/planner/guide/countries/sri-lanka')).body;
    expect(page).toMatchObject({ country: 'Sri Lanka', cover: 'srilanka', best: 'January to March' });
    expect(page.places).toHaveLength(10);
    // Two coasts, two seasons.
    const best = async (id: string) => (await call(null, 'GET', `/planner/guide/places/${id}`)).body.months;
    const [south, east] = [await best('mirissa'), await best('trincomalee')];
    expect([south[0], south[10], east[6], east[10]]).toEqual(['best', expect.stringMatching(/fair|poor/), 'best', 'poor']);
    const made = await call('dev', 'POST', '/plans', { answers: { destination: 'Sri Lanka', areas: ['Sigiriya', 'Kandy', 'Ella', 'Galle'], dateMode: 'specific', startDate: '2027-02-10', endDate: '2027-02-17', who: 'Couple', budget: 'Comfort' }, mode: 'self' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.stops.map((row: any) => row.place)).toEqual(['Sigiriya', 'Kandy', 'Ella', 'Galle']);
    const view = JSON.stringify(made.body);
    expect(view).toContain('Free ETA needed before you fly');
    expect(view).toContain('High Commission of India, Colombo');
  });

  it('offers whole islands beside their towns, and counts the ride between two places', async () => {
    const names = async (country: string) => (await call('', 'GET', `/planner/areas?destination=${country}`)).body.areas.map((row: any) => row.name);
    const indonesia = await names('Indonesia');
    expect(indonesia.slice(0, 2)).toEqual(['Bali', 'Ubud']);
    expect(indonesia.indexOf('Lombok')).toBe(indonesia.indexOf('Gili Trawangan') - 1);
    expect(await names('Bali')).not.toContain('Bali');

    const route = [{ place: 'Bali', nights: 2 }, { place: 'Lombok', nights: 2 }];
    const plan = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination: 'Indonesia', areas: route.map((row) => row.place), dateMode: 'flexible', days: 5, month: 'May 2027', who: 'Couple', budget: 'Comfort' }, items: [] })).body;
    expect(plan.stops.map((row: any) => [row.place, row.page.id, row.lat])).toEqual([['Bali', 'bali', -8.42], ['Lombok', 'lombok', -8.65]]);
    // Two flights, two stays and the way across: what is listed is what is counted.
    expect(plan.todo.map((row: any) => row.kind)).toEqual(['Flight', 'Stay', 'Move', 'Stay', 'Flight']);
    expect(plan.bookings).toMatchObject({ done: 0, total: 5, text: '0 of 5 booked' });
    // A boat they just take needs no booking, so it is off the list and out of the count.
    const across = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 3, kind: 'Commute', title: 'Boat to Lombok' })).body;
    expect(across.todo.map((row: any) => row.kind)).toEqual(['Flight', 'Stay', 'Stay', 'Flight']);
    expect(across.bookings.total).toBe(4);
    await call('dev', 'DELETE', `/plans/${plan.id}`);
  });

  it('answers guests before they sign in, and reads bookings only after', async () => {
    const areas = await call('', 'GET', '/planner/areas?destination=thailand');
    expect(areas.body.areas.map((a: any) => a.name)).toEqual(expect.arrayContaining(['Bangkok', 'Chiang Mai', 'Koh Samui']));
    expect((await call('', 'GET', '/planner/areas?destination=Italy')).body.areas).toEqual([]);
    const when = { destination: 'Thailand', areas: ['Phuket'], dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-09', who: 'Couple' };
    const draft = await call('', 'POST', '/planner/drafts', { answers: { ...when, brief: 'Slow mornings' } });
    expect(draft.status).toBe(200);
    expect(draft.body).toMatchObject({ source: 'builtin', stops: [{ place: 'Phuket', nights: 3 }] });
    expect(draft.body.days[0].label).toBe('Sat 6 Mar');
    // A change needs the AI: say so instead of returning a different draft.
    const change = await call('', 'POST', '/planner/drafts', { answers: when, change: 'More food', previous: [{ place: 'Phuket', items: [] }] });
    expect(change.status).toBe(503);
    expect((await call('', 'POST', '/planner/flight-options', { answers: when, from: 'BOM' })).body).toMatchObject({ from: 'BOM', to: 'HKT', options: [] });
    expect((await call('', 'POST', '/planner/stay-options', { answers: when, place: 'Phuket', checkIn: '2027-03-06', nights: 3 })).body.links).toHaveLength(2);
    expect((await call('', 'GET', '/planner/search?destination=Thailand&place=Phuket&q=old')).body.source).toBe('catalog');
    expect((await call('', 'POST', '/planner/read-booking', { kind: 'flight', text: 'PNR: AB12CD' })).status).toBe(403);
    expect((await call('dev', 'POST', '/planner/read-booking', { kind: 'flight', text: 'PNR: AB12CD' })).body).toMatchObject({ source: 'text', booking: { reference: 'AB12CD' } });
    expect((await call('dev', 'POST', '/planner/read-booking', { kind: 'flight' })).status).toBe(400);
  });

  it('plans Thailand with entry rules, Google places and booking files', async () => {
    const thai = { ...answers, destination: 'Thailand', startDate: '2027-03-10' };
    const entry = await call('dev', 'GET', '/planner/entry?destination=Thailand');
    expect(entry.body.passport).toBe('IN');
    expect(entry.body.maxVisaFreeDays).toBe(30);
    expect(entry.body.sources.some((s: any) => s.url.includes('tdac.immigration.go.th'))).toBe(true);
    expect((await call('', 'GET', '/planner/entry?destination=Thailand&passport=GB')).body.specific).toBe(false);
    // Before there is a trip: who can help with the visa, and where to get the apps.
    const japan = (await call('', 'GET', '/planner/entry?destination=Japan&passport=IN')).body.rules;
    const rule = (rules: any[], key: string) => rules.find((row) => row.key === key);
    expect(rule(japan, 'visa')).toMatchObject({ partnersTitle: 'Get visa support', partners: [{ partner: 'Atlys', affiliate: false }] });
    expect(rule(japan, 'apps').apps.map((app: any) => app.android || app.ios).every((url: string) => url.startsWith('https://'))).toBe(true);
    expect(rule(entry.body.rules, 'visa').partners).toEqual([]);
    expect((await call('', 'GET', '/planner/entry?destination=Kerala')).body.headline).toBe('No visa needed');

    const created = await call('dev', 'POST', '/plans', { answers: thai, mode: 'ai' });
    expect(created.status).toBe(201);
    const plan = created.body;
    expect(plan.entry.headline).toBe('No visa for up to 30 days');
    const keys = plan.checks.map((c: any) => c.key);
    expect(keys).toEqual(expect.arrayContaining(['visa', 'passport', 'tdac', 'funds', 'flights', 'stay']));
    const tdac = plan.checks.find((c: any) => c.key === 'tdac');
    expect(tdac.dueOn).toBe(plan.startDate);
    expect(tdac.steps.length).toBeGreaterThan(2);

    const ticked = await call('dev', 'PATCH', `/plans/${plan.id}/checks/tdac`, { done: true });
    expect(ticked.body.checks.find((c: any) => c.key === 'tdac').done).toBe(true);
    expect((await call('dev', 'PATCH', `/plans/${plan.id}/checks/nope`, { done: true })).status).toBe(404);

    // Without a Google key the search falls back to the built-in list.
    const search = await call('dev', 'GET', `/plans/${plan.id}/places?day=2&q=wat`);
    expect(search.status).toBe(200);
    expect(search.body.place).toBe('Bangkok');
    expect(search.body.source).toBe('catalog');

    const added = await call('dev', 'POST', `/plans/${plan.id}/items`, {
      day: 2,
      kind: 'Sight',
      title: 'Wat Arun',
      source: 'search',
      place: { placeId: 'ChIJabc123', lat: 13.7437, lng: 100.4889, address: 'Bangkok Yai, Bangkok', mapsUrl: 'https://maps.google.com/?cid=1', photoName: 'bad photo' },
    });
    const watArun = added.body.days[1].items.find((i: any) => i.title === 'Wat Arun');
    expect(watArun.place.lat).toBeCloseTo(13.7437);
    expect(watArun.place.photoName).toBe('');

    // Google's photo names have no fixed length; a long one must not block the add.
    const longPhoto = `places/ChIJlong/photos/${'A'.repeat(700)}`;
    const popular = await call('dev', 'POST', `/plans/${plan.id}/items`, {
      day: 2,
      kind: 'Sight',
      title: 'Popular place',
      source: 'search',
      place: { placeId: 'ChIJlong', lat: 13.7, lng: 100.5, address: 'Bangkok', mapsUrl: `https://maps.google.com/?${'q'.repeat(3000)}`, photoName: longPhoto },
    });
    expect(popular.status).toBe(201);
    const popularItem = popular.body.days[1].items.find((i: any) => i.title === 'Popular place');
    expect(popularItem.place.photoName).toBe(longPhoto);
    expect(popularItem.place.mapsUrl).toBe('');

    // Attach my own ticket to a free item: it becomes my booking.
    const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 ticket').toString('base64')}`;
    expect((await call('dev', 'POST', `/plans/${plan.id}/items/${watArun.id}/files`, { fileName: 'fake.pdf', dataUrl: 'data:application/pdf;base64,aGVsbG8=' })).status).toBe(400);
    const withFile = await call('dev', 'POST', `/plans/${plan.id}/items/${watArun.id}/files`, { fileName: 'wat-arun.pdf', dataUrl: pdf });
    expect(withFile.status).toBe(201);
    const item = withFile.body.days[1].items.find((i: any) => i.id === watArun.id);
    expect(item.booking).toBe('attached');
    expect(item.files).toHaveLength(1);
    const noted = await call('dev', 'PATCH', `/plans/${plan.id}/items/${watArun.id}`, { confirmation: 'TKT-42', note: 'Gate 2' });
    expect(noted.body.days[1].items.find((i: any) => i.id === watArun.id).note).toBe('Gate 2');

    expect((await call('meera', 'GET', `/plans/${plan.id}/files/${item.files[0].id}/link`)).status).toBe(403);
    const link = await call('dev', 'GET', `/plans/${plan.id}/files/${item.files[0].id}/link`);
    const opened = await fetch(`${base}${link.body.url}`);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('content-type')).toBe('application/pdf');
    expect((await fetch(`${base}${link.body.url.replace(/sig=.*/, 'sig=x')}`)).status).toBe(404);

    const removed = await call('dev', 'DELETE', `/plans/${plan.id}/items/${watArun.id}/files/${item.files[0].id}`);
    expect(removed.body.days[1].items.find((i: any) => i.id === watArun.id).files).toHaveLength(0);
    expect((await fetch(`${base}${link.body.url}`)).status).toBe(404);
    expect((await call('dev', 'DELETE', `/plans/${plan.id}`)).status).toBe(200);
  });

  it('lets a creator build a trip that travelers unlock and plan from', async () => {
    expect((await call('dev', 'GET', '/me/studio')).status).toBe(403);
    const built = await call('aarav', 'POST', '/me/studio/trips', {
      title: 'Vietnam, my way',
      country: 'Vietnam',
      price: 499,
      freeDays: 1,
      stops: [
        { place: 'Hanoi', nights: 2, stayName: 'Old Quarter boutique hotel', stayPick: 'a', nightly: 3200 },
        { place: 'Sapa', nights: 1, stayName: 'My linked stay', stayPick: 'own', affiliateUrl: 'https://example.com/stay' },
      ],
      days: [
        { title: 'Hanoi', place: 'Hanoi', items: [{ name: 'Street food lane', sub: 'Your pick', kind: 'Food' }] },
        { title: 'Hanoi', place: 'Hanoi', items: [] },
        { title: 'Sapa', place: 'Sapa', items: [{ name: 'eSIM', sub: 'Data partner A', kind: 'Buy' }] },
      ],
    });
    expect(built.status).toBe(201);
    expect(built.body.tally.ownLinks).toBe(1);

    const catalog = await call('', 'GET', '/planner/catalog?country=Vietnam&source=Creators');
    expect(catalog.body.map((t: any) => t.title)).toContain('Vietnam, my way');

    const locked = await call('dev', 'GET', `/planner/templates/${built.body.id}`);
    expect(locked.body.unlocked).toBe(false);
    expect(locked.body.days[1].locked).toBe(true);
    expect((await call('dev', 'POST', '/plans', { answers, mode: 'creator', templateId: built.body.id })).status).toBe(403);

    // Mock payments stay off in production unless switched on.
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    expect((await call('dev', 'POST', `/planner/templates/${built.body.id}/unlock`)).status).toBe(403);
    process.env.NODE_ENV = env;

    const open = await call('dev', 'POST', `/planner/templates/${built.body.id}/unlock`);
    expect(open.body.unlocked).toBe(true);
    expect((await call('dev', 'GET', '/me/bought-trips')).body).toMatchObject([{ id: built.body.id, creator: { username: 'aarav' }, boughtAt: expect.any(String) }]);
    expect((await call('meera', 'GET', '/me/bought-trips')).body).toEqual([]);
    const plan = await call('dev', 'POST', '/plans', { answers, mode: 'creator', templateId: built.body.id });
    expect(plan.status).toBe(201);
    expect(plan.body.days).toHaveLength(4);

    // The plan points to a creator's trip. Ours are not in that table, so a plan from one must not point to it.
    const saved = (id: string) => app.get(PlannerStore).find('plans', (row) => row.id === id)?.templateId;
    expect(saved(plan.body.id)).toBe(built.body.id);
    for (const ours of systemTemplates) {
      const own = await call('dev', 'POST', '/plans', { answers: { ...answers, destination: ours.country }, mode: 'creator', templateId: ours.id });
      expect(own.status).toBe(201);
      expect(saved(own.body.id)).toBeNull();
      await call('dev', 'DELETE', `/plans/${own.body.id}`);
    }

    // A creator's stay says how many nights it covers, and still does when the stop gets longer.
    const stays = (body: any) => body.days.flatMap((d: any) => d.items).filter((i: any) => i.kind === 'Stay').map((i: any) => [i.title, i.day, i.details.nights]);
    expect(stays(plan.body)).toEqual([['Old Quarter boutique hotel', 1, 2], ['My linked stay', 3, 1]]);
    const longer = await call('dev', 'PATCH', `/plans/${plan.body.id}/stops/${plan.body.stops[0].id}`, { nights: 3 });
    expect(stays(longer.body)).toEqual([['Old Quarter boutique hotel', 1, 3], ['My linked stay', 4, 1]]);
    // A booked one stays in the trip for its nights when its stop goes.
    const hotel = longer.body.days[0].items.find((i: any) => i.kind === 'Stay');
    await call('dev', 'PATCH', `/plans/${plan.body.id}/items/${hotel.id}`, { booking: 'attached', confirmation: '4821' });
    const sapa = longer.body.stops[1];
    const shorter = await call('dev', 'PUT', `/plans/${plan.body.id}/route`, { stops: [{ id: sapa.id, place: 'Sapa', nights: 4 }] });
    expect(stays(shorter.body)).toEqual(expect.arrayContaining([['Old Quarter boutique hotel', 1, 3], ['My linked stay', 1, 4]]));

    // Only someone who planned with the trip can review it, once.
    const reviews = (who: string, method = 'GET', body?: unknown) => call(who, method, `/planner/templates/${built.body.id}/review${method === 'GET' ? 's' : ''}`, body);
    expect((await reviews('')).body).toEqual({ rating: null, reviews: 0, items: [], mine: null, canReview: false });
    expect((await reviews('meera', 'PUT', { rating: 5 })).status).toBe(403);
    expect((await reviews('aarav', 'PUT', { rating: 5 })).status).toBe(403);
    expect((await reviews('dev')).body.canReview).toBe(true);
    expect((await reviews('dev', 'PUT', { rating: 6 })).status).toBe(400);
    expect((await reviews('dev', 'PUT', { rating: 5, text: 'Easy to follow' })).status).toBe(200);
    expect((await reviews('dev', 'PUT', { rating: 4, text: 'Easy to follow' })).body).toMatchObject({ rating: 4, reviews: 1, mine: { rating: 4 }, items: [{ by: 'Dev', text: 'Easy to follow' }] });
    expect((await call('', 'GET', `/planner/templates/${built.body.id}`)).body).toMatchObject({ rating: 4, reviews: 1 });
    const listed = async () => (await call('', 'GET', '/creators?limit=24')).body.items.find((row: any) => row.username === 'aarav');
    expect(await listed()).toMatchObject({ trips: 1, rating: 4, reviews: 1, instagram: '' });
    // TravelHues can take one off, and writing it again does not bring it back.
    const admin = (method: string, path = '', body?: unknown) =>
      fetch(`${base}/admin/trip-reviews${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.ADMIN_TOKEN}` }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json() as any);
    const [row] = await admin('GET');
    expect(row).toMatchObject({ by: 'de***', rating: 4 });
    await admin('PATCH', `/${row.id}`, { hidden: true });
    await reviews('dev', 'PUT', { rating: 5 });
    expect((await reviews('')).body.reviews).toBe(0);
    await admin('PATCH', `/${row.id}`, { hidden: false });
    expect((await reviews('dev', 'DELETE')).body).toMatchObject({ reviews: 0, mine: null });

    // Host it as a group trip; a traveler pays a deposit.
    const group = await call('aarav', 'POST', '/me/studio/groups', {
      templateId: built.body.id,
      title: 'Vietnam group',
      startsOn: '2027-03-07',
      endsOn: '2027-03-10',
      seats: 4,
      price: 32000,
      depositPct: 30,
      included: ['Stays for every night'],
    });
    expect(group.status).toBe(201);
    const joined = await call('meera', 'POST', `/group-trips/${group.body.slug}/join`, { seats: 2 });
    expect(joined.body.filled).toBe(2);
    const mine = await call('aarav', 'GET', `/me/studio/groups/${group.body.id}`);
    expect(mine.body.collected).toBe(19200);
    expect(mine.body.balancesDue).toBe(1);
    expect((await call('dev', 'POST', `/group-trips/${group.body.slug}/join`, { seats: 3 })).status).toBe(400);

    // Marketplace and storefront.
    const products = await call('aarav', 'POST', '/me/studio/products', { url: 'https://shop.example.com/cubes', category: 'Gear' });
    const boosted = await call('aarav', 'PATCH', `/me/studio/products/${products.body[0].id}`, { boost: true });
    expect(boosted.body[0].boosted).toBe(true);
    const offers = await call('aarav', 'GET', '/me/studio/offers');
    expect(offers.body).toHaveLength(2);
    await call('aarav', 'POST', `/me/studio/offers/${offers.body[0].id}/accept`);
    const layout = await call('aarav', 'PUT', '/me/studio/storefront', {
      sections: ['trips', 'feat', 'group', 'gear', 'help', 'reels'],
      hidden: ['reels'],
      featuredTemplateId: built.body.id,
      reelLinks: { 'reel-1': built.body.id },
    });
    expect(layout.status).toBe(200);
    const page = await call('', 'GET', '/creators/aarav/page');
    expect(page.body.sections).toEqual(['trips', 'feat', 'group', 'gear', 'help']);
    expect(page.body.featured.id).toBe(built.body.id);

    const home = await call('aarav', 'GET', '/me/studio');
    expect(home.body.stats.unlocks).toBe(1);
    expect(home.body.todos.some((t: any) => t.mark === 'GROUP')).toBe(true);
    expect(home.body.earnings.rows.find((r: any) => r.key === 'unlocks').amount).toBeCloseTo(424.15);
  });

  it('takes a new creator from an empty page to a paid DM, call and custom plan', async () => {
    expect(parseInviteAccount({ email: 'n@x.test', password: 'secret1', name: 'Nila', handle: 'nila', country: 'IN', dateOfBirth: '1995-02-01', socials: [{ platform: 'instagram', url: 'https://instagram.com/nila' }] }).bio).toBe('');

    const start = await call('nila', 'GET', '/me/studio/setup');
    expect(start.body.steps.map((s: any) => s.key)).toEqual(['page', 'services', 'promo', 'trip', 'live']);
    expect(start.body.done).toBe(0);
    expect((await call('nila', 'GET', '/me/studio')).body.todos).toEqual([]);

    // Nothing is bookable until the creator goes live, and calls need hours first.
    await call('nila', 'PUT', '/me/services/dm', { enabled: true, priceInr: 499 });
    await call('nila', 'PUT', '/me/services/call', { enabled: true, priceInr: 999 });
    await call('nila', 'PUT', '/me/services/custom_plan', { enabled: true, priceInr: 2999 });
    expect((await call('nila', 'GET', '/me/studio/setup')).body.steps.map((s: any) => s.key)).toContain('hours');
    // Never changed: trips before services.
    expect((await call('', 'GET', '/creators/nila/page')).body.sections).toEqual(['feat', 'trips', 'help', 'group', 'gear', 'reels']);
    expect((await call('', 'GET', '/creators/nila/page')).body.services).toEqual([]);
    expect((await call('dev', 'POST', '/orders', { kind: 'dm', creator: 'nila', details: { question: 'Hi?' } })).status).toBe(403);
    expect((await call('nila', 'PATCH', '/me/creator/settings', { status: 'live' })).status).toBe(400);
    const weekly = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [{ start: '09:00', end: '21:00' }]]));
    await call('nila', 'PUT', '/me/availability', { timezone: 'Asia/Kolkata', weekly });
    expect((await call('nila', 'PATCH', '/me/creator/settings', { status: 'live' })).status).toBe(200);
    const page = await call('', 'GET', '/creators/nila/page');
    expect(page.body.services.map((s: any) => s.kind)).toEqual(['dm', 'call', 'custom_plan']);
    expect(page.body.nextCall).toBeTruthy();

    // Promo item: tapping it counts a click and opens the creator's own link.
    expect((await call('nila', 'POST', '/me/studio/products', { url: 'http://127.0.0.1/x' })).status).toBe(400);
    const promo = await call('nila', 'POST', '/me/studio/products', { url: 'https://www.amazon.in/dp/x?tag=nila-21', title: 'Dry bag' });
    expect(promo.body[0].partner).toBe('Amazon');
    const tap = await fetch(`${base}/r/products/${promo.body[0].id}`, { redirect: 'manual' });
    expect(tap.status).toBe(302);
    expect(tap.headers.get('location')).toBe('https://www.amazon.in/dp/x?tag=nila-21');
    const renamed = await call('nila', 'PATCH', `/me/studio/products/${promo.body[0].id}`, { title: 'Dry bag, 10 L' });
    expect(renamed.body[0]).toMatchObject({ title: 'Dry bag, 10 L', clicks: 1, listed: true });

    // Priority DM: the first reply delivers it.
    const buy = async (body: unknown) => {
      const made = await call('dev', 'POST', '/orders', body);
      expect(made.status).toBe(201);
      await call('dev', 'POST', `/payments/mock/${made.body.order.id}/confirm`, { outcome: 'success' });
      return made.body.order.id as string;
    };
    const dm = await buy({ kind: 'dm', creator: 'nila', details: { question: 'Is Koh Lanta calm in July?' } });
    expect((await call('nila', 'GET', '/me/studio')).body.todos[0].title).toBe('1 Priority DM');
    await call('nila', 'POST', `/orders/${dm}/messages`, { body: 'Yes, with some rain.' });
    expect((await call('dev', 'GET', `/orders/${dm}`)).body.status).toBe('delivered');

    // Custom plan: the creator hands over a private draft that only this buyer can open.
    const trip = await call('nila', 'POST', '/me/studio/trips', { title: 'Lanta for Dev', country: 'Thailand', price: 0, freeDays: 1, status: 'draft', stops: [{ place: 'Koh Lanta', nights: 2, stayName: 'Beach hut', stayPick: 'a', nightly: 2000 }] });
    expect(trip.status).toBe(201);
    const plan = await buy({ kind: 'custom_plan', creator: 'nila', details: { brief: { destination: 'Koh Lanta', days: 3 } } });
    expect((await call('nila', 'POST', `/me/creator/orders/${plan}/deliver`, { tripId: trip.body.id })).body.message).toBe('Accept it first');
    expect((await call('nila', 'POST', `/me/creator/orders/${plan}/accept`)).status).toBe(200);
    expect((await call('nila', 'POST', `/me/creator/orders/${plan}/deliver`, {})).status).toBe(400);
    expect((await call('dev', 'GET', `/planner/templates/${trip.body.id}`)).status).toBe(404);
    expect((await call('dev', 'POST', '/plans', { answers, mode: 'creator', templateId: trip.body.id })).status).toBe(404);
    const done = await call('nila', 'POST', `/me/creator/orders/${plan}/deliver`, { tripId: trip.body.id, message: 'Here it is' });
    expect(done.body.details.deliverable).toEqual({ tripId: trip.body.id, title: 'Lanta for Dev' });
    expect((await call('dev', 'GET', `/planner/templates/${trip.body.id}`)).body.unlocked).toBe(true);
    expect((await call('meera', 'GET', `/planner/templates/${trip.body.id}`)).status).toBe(404);

    // No order, and no held call slot, while payments are closed.
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    expect((await call('', 'GET', '/creators/nila/page')).body.paymentsOpen).toBe(false);
    expect((await call('', 'GET', '/creators?ask=dm')).body.paymentsOpen).toBe(false);
    expect((await call('dev', 'POST', '/orders', { kind: 'dm', creator: 'nila', details: { question: 'Hi?' } })).status).toBe(403);
    process.env.NODE_ENV = env;

    // The list says who takes questions, and puts them first when asked to.
    const asked = (await call('', 'GET', '/creators?ask=dm&limit=24')).body;
    expect(asked.paymentsOpen).toBe(true);
    expect(asked.items[0]).toMatchObject({ username: 'nila', dm: { kind: 'dm', priceInr: expect.any(Number), slaHours: expect.any(Number) } });

    // Pausing takes the services off the page.
    await call('nila', 'PATCH', '/me/creator/settings', { status: 'paused' });
    expect((await call('', 'GET', '/creators?q=nila')).body.items[0].dm).toBeNull();
    expect((await call('', 'GET', '/creators/nila/page')).body.services).toEqual([]);
  });

  it('puts every place of a trip on the map, looking up typed ones once', async () => {
    const google = app.get(PlacesSearch);
    const seen: string[] = [];
    const search = vi.spyOn(google, 'search').mockImplementation(async (query) => {
      seen.push(query);
      if (query.startsWith('Nowhere')) return [];
      const name = query.split(',')[0];
      return [{ googlePlaceId: `g-${name}`, name, address: '', lat: 38.7, lng: -9.1, country: '', mapsUrl: '', photoName: '' }] as never;
    });
    process.env.GOOGLE_MAPS_SERVER_KEY = 'test-maps';
    try {
      const flexible = { dateMode: 'flexible', days: 6, month: 'Mar 2027', who: 'Solo', adults: 1, children: 0, infants: 0, budget: 'Comfort', pace: 'Balanced', interests: [], brief: '' };
      const known = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { ...flexible, destination: 'Thailand', areas: ['Bangkok', 'Krabi'] }, route: [{ place: 'Bangkok', nights: 2 }, { place: 'Krabi', nights: 3 }], items: [] })).body;
      expect(known.stops.map((st: any) => [st.lat, st.lng])).toEqual([[13.7563, 100.5018], [8.04, 98.82]]);
      // What to read about each stop.
      expect(known.stops.map((st: any) => st.page)).toEqual([{ kind: 'place', id: 'bangkok', name: 'Bangkok' }, { kind: 'place', id: 'krabi', name: 'Krabi' }]);
      expect(seen).toEqual([]);

      const typed = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { ...flexible, destination: 'Portugal', areas: ['Lisbon', 'Nowhere'] }, route: [{ place: 'Lisbon', nights: 2 }, { place: 'Nowhere', nights: 3 }], items: [] })).body;
      expect(typed.stops.map((st: any) => [st.place, st.lat, st.lng])).toEqual([['Lisbon', 38.7, -9.1], ['Nowhere', null, null]]);
      expect((await call('dev', 'GET', `/plans/${typed.id}`)).body.stops[0]).toMatchObject({ lat: 38.7, lng: -9.1, page: null });
      expect(seen).toEqual(['Lisbon, Portugal', 'Nowhere, Portugal']);
    } finally {
      search.mockRestore();
      delete process.env.GOOGLE_MAPS_SERVER_KEY;
    }
  });

  it('finds a picture of a place, and who took it', async () => {
    const google = app.get(PlacesSearch);
    const place = (id: string, name: string) => ({ googlePlaceId: id, name, address: '', city: '', country: 'TH', lat: 8, lng: 98, rating: null, ratingCount: null, mapsUrl: '', photoName: '', types: [] });
    const search = vi.spyOn(google, 'search').mockImplementation(async (words) => (words.startsWith('Hong islands, ') ? [place('hong', 'Hong Islands')] : [place('other', 'Somewhere Else')]));
    const details = vi.spyOn(google, 'details').mockResolvedValue({ photos: [{ name: 'places/hong/photos/a', authorAttributions: [{ displayName: 'Somchai', uri: '//maps.google.com/somchai' }] }] });
    const photo = async (name: string, more: object = {}) => (await call('', 'POST', '/planner/photo', { name, place: 'Krabi', destination: 'Thailand', kind: 'Activity', ...more })).body.photo;
    expect(await photo('Hong islands by speedboat')).toBeNull();
    process.env.GOOGLE_MAPS_SERVER_KEY = 'test';
    try {
      const found = { name: 'places/hong/photos/a', by: 'Somchai', byUrl: 'https://maps.google.com/somchai' };
      expect(await photo('Hong islands by speedboat')).toEqual(found);
      expect(await photo('Hong islands by speedboat')).toEqual(found);
      // Only the photos are asked for, once, and the same words are not searched again.
      expect(details.mock.calls).toEqual([['hong', 'photos']]);
      expect(search).toHaveBeenCalledTimes(2);
      // Lunch is nowhere in particular, and an unsure match shows nothing.
      expect(await photo('Lunch and a free afternoon')).toBeNull();
      expect(search).toHaveBeenCalledTimes(2);
      expect(await photo('Tiger Cave Temple')).toBeNull();
      search.mockImplementation(async (words) => [place('short', words.startsWith('Thipsamai') ? 'Thipsamai' : 'Krabi')]);
      expect(await photo('Thipsamai Pad Thai')).toEqual(found);
      expect(await photo('Krabi street food')).toBeNull();
      expect(await photo('Anything', { placeId: 'known' })).toEqual(found);
      // Google has none of Beijing itself: a sight there stands in. Other cities stay without.
      search.mockImplementation(async (words) => [{ ...place(words.startsWith('Forbidden City') ? 'palace' : 'city', words.split(',')[0]), country: 'CN' }]);
      details.mockImplementation(async (id) => (id === 'palace' ? { photos: [{ name: 'places/palace/photos/a' }] } : {}));
      expect(await photo('Beijing', { place: 'Beijing', destination: 'China' })).toMatchObject({ name: 'places/palace/photos/a' });
      expect(await photo('Suzhou', { place: 'Suzhou', destination: 'China' })).toBeNull();
      details.mockRejectedValue(new Error('down'));
      expect(await photo('Anything', { placeId: 'new' })).toBeNull();
    } finally {
      delete process.env.GOOGLE_MAPS_SERVER_KEY;
      search.mockRestore();
      details.mockRestore();
    }
  });

  it('shows stays and things to do around what is on screen', async () => {
    const google = app.get(PlacesSearch);
    const asked: { types: string[]; radius: number }[] = [];
    const place = (id: string, name: string, rating = 4.5, ratingCount = 900) => ({ googlePlaceId: id, name, address: 'Ao Nang', city: '', country: 'TH', lat: 8.03, lng: 98.83, rating, ratingCount, mapsUrl: 'https://maps.google.com/x', photoName: 'places/a/photos/b', photoBy: 'Somchai', types: [] });
    const nearby = vi.spyOn(google, 'nearby').mockImplementation(async (types, _center, radius) => {
      asked.push({ types, radius });
      if (types.includes('hostel')) return [place('h1', 'Only One Hostel')];
      return [place('me', 'Slumber Hostel'), place('s1', 'Centara Ao Nang'), place('s2', 'Tiny Rooms', 4.9, 3), place('s3', 'Sad Hotel', 2.1), place('s4', 'Railay Princess')];
    });
    try {
      const looking = { destination: 'Thailand', place: 'Krabi', name: 'Slumber Hostel', placeId: 'me', lat: 8.04, lng: 98.82, start: '2027-03-06', end: '2027-03-08', adults: 2 };
      const stays = (await call('', 'POST', '/planner/nearby', { ...looking, want: 'stay' })).body;
      // One hostel is not a choice, so it shows other stays and does not call them similar.
      expect(asked.map((row) => row.types[0])).toEqual(['hostel', 'lodging']);
      expect(stays).toMatchObject({ source: 'google', similar: false });
      expect(stays.items.map((row: any) => row.name)).toEqual(['Centara Ao Nang', 'Railay Princess']);
      expect(stays.items[0]).toMatchObject({ rating: 4.5, photoBy: 'Somchai', bookAt: [{ partner: 'Booking.com', go: { words: 'Centara Ao Nang', place: 'Krabi', start: '2027-03-06', end: '2027-03-08', adults: 2 } }, { partner: 'Trip.com' }] });
      expect(stays.items[0].distanceM).toBeGreaterThan(1000);
      expect(stays.items[0].distanceM).toBeLessThan(2000);
      expect(stays.items[0].price).toBeUndefined();
      const link = await call('', 'POST', '/bookings/redirect', { ...stays.items[0].bookAt[0].go, surface: 'nearby-stay' });
      expect(new URL(link.body.url).searchParams.get('ss')).toBe('Centara Ao Nang Krabi Thailand');

      const town = (await call('', 'POST', '/planner/nearby', { destination: 'Thailand', place: 'Krabi', want: 'do' })).body;
      expect(town.items[0]).toMatchObject({ name: 'Hong islands by speedboat', photoName: '' });
      expect(town.items[1]).toMatchObject({ distanceM: null, bookAt: [{ partner: 'Klook' }, { partner: 'GetYourGuide' }, { partner: 'Viator' }] });

      nearby.mockRejectedValue(new Error('down'));
      expect((await call('', 'POST', '/planner/nearby', { ...looking, want: 'stay' })).body.items).toEqual([]);
      const ours = (await call('', 'POST', '/planner/nearby', { ...looking, want: 'do' })).body;
      expect(ours.source).toBe('ours');
      expect(ours.items.length).toBeGreaterThan(1);
      expect((await call('', 'POST', '/planner/nearby', {})).status).toBe(400);
    } finally {
      nearby.mockRestore();
    }
  });

  it('shows where to book an activity until it is booked', async () => {
    const made = await call('dev', 'POST', '/plans', { mode: 'self', answers: { ...answers, destination: 'Thailand', areas: ['Bangkok'] } });
    const id = made.body.id;
    const added = await call('dev', 'POST', `/plans/${id}/items`, { day: 1, kind: 'Activity', title: 'Floating market morning trip', price: 4900, source: 'partner' });
    const find = (body: any) => body.days.flatMap((day: any) => day.items).find((row: any) => row.title === 'Floating market morning trip');
    const item = find(added.body);
    expect(item.bookAt.map((row: any) => row.partner)).toEqual(['Klook', 'GetYourGuide', 'Viator']);
    expect(item.bookAt[0]).toMatchObject({ affiliate: false, go: { partner: 'klook', words: 'Bangkok floating market' } });
    const booked = await call('dev', 'PATCH', `/plans/${id}/items/${item.id}`, { booking: 'attached', confirmation: 'KLK1' });
    expect(find(booked.body).bookAt).toBeUndefined();
    const offers = await call('dev', 'GET', `/plans/${id}/days/1/offers`);
    expect(offers.body.offers.find((row: any) => row.kind === 'Activity').bookAt).toHaveLength(3);
    expect(offers.body.offers.every((row: any) => row.price === 0)).toBe(true);
    const things = await call('', 'GET', '/planner/activities?destination=Thailand');
    expect(things.body.items[0]).toMatchObject({ place: 'Bangkok', title: 'Floating market morning trip' });
    expect(things.body.items.every((row: any) => row.bookAt.length === 3)).toBe(true);
  });

  it('settles the before-you-go list: files, links, choices, passports and tickets', async () => {
    const trip = { destination: 'Malaysia', areas: ['Kuala Lumpur'], dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-12', who: 'Couple', budget: 'Comfort' };
    const made = (await call('dev', 'POST', '/plans', { mode: 'self', answers: trip, items: [] })).body;
    const at = `/plans/${made.id}`;
    const line = (body: any, key: string) => body.checks.find((row: any) => row.key === key);
    expect(made.entry.headline).toBe('eVISA needed from 1 January 2027');
    const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 visa').toString('base64')}`;

    const visa = line((await call('dev', 'POST', `${at}/checks/visa/files`, { fileName: 'evisa.pdf', dataUrl: pdf })).body, 'visa');
    expect(visa).toMatchObject({ done: true, auto: false, urgent: false, files: [{ fileName: 'evisa.pdf' }], savedLinks: [] });
    const opened = await call('dev', 'GET', `${at}/files/${visa.files[0].id}/link`);
    expect((await fetch(`${base}${opened.body.url}`)).status).toBe(200);
    const linked = line((await call('dev', 'POST', `${at}/checks/insurance/links`, { url: 'https://insurer.example/p/1', label: 'Policy' })).body, 'insurance');
    expect(linked).toMatchObject({ done: true, choice: 'have', partners: [], savedLinks: [{ label: 'Policy', url: 'https://insurer.example/p/1' }] });
    expect((await call('dev', 'POST', `${at}/checks/insurance/links`, { url: 'http://insurer.example' })).status).toBe(400);
    expect((await call('dev', 'POST', `${at}/checks/passport/files`, { fileName: 'p.pdf', dataUrl: pdf })).status).toBe(400);
    expect((await call('dev', 'DELETE', `${at}/checks/visa/links/${linked.savedLinks[0].id}`)).status).toBe(404);
    expect(line((await call('dev', 'DELETE', `${at}/checks/insurance/links/${linked.savedLinks[0].id}`)).body, 'insurance')).toMatchObject({ done: true, savedLinks: [] });
    expect(line((await call('dev', 'DELETE', `${at}/checks/visa/files/${visa.files[0].id}`)).body, 'visa').files).toEqual([]);
    expect((await fetch(`${base}${opened.body.url}`)).status).toBe(404);

    expect(line((await call('dev', 'PATCH', `${at}/checks/esim`, { choice: 'airport' })).body, 'esim')).toMatchObject({ done: true, choice: 'airport' });
    expect(line((await call('dev', 'PATCH', `${at}/checks/esim`, { choice: '' })).body, 'esim')).toMatchObject({ done: false, choice: '' });
    expect((await call('dev', 'PATCH', `${at}/checks/esim`, { choice: 'pigeon' })).status).toBe(400);

    // Passports: two people travel, so one good passport is not enough.
    const me = (await call('dev', 'POST', '/me/travelers', { name: 'Dev', passportCountry: 'IN', passportExpiry: '2031-01-01', isMe: true })).body;
    const mum = (await call('dev', 'POST', '/me/travelers', { name: 'Mum', passportCountry: 'IN', passportExpiry: '2027-08-01' })).body;
    expect(line((await call('dev', 'GET', at)).body, 'passport')).toMatchObject({ done: false, sub: '1 of 2 travellers checked', passports: { neededUntil: '2027-09-09', people: 2, lines: [{ name: 'Dev', state: 'ok' }] } });
    expect(line((await call('dev', 'PUT', `${at}/travelers`, { ids: [me.id, mum.id] })).body, 'passport')).toMatchObject({ done: false, urgent: true, sub: "Mum's passport runs out too soon" });
    expect((await call('dev', 'PUT', `/me/travelers/${mum.id}`, { name: 'Mum', passportCountry: 'IN', passportExpiry: '2036-08-01' })).body.travelers).toHaveLength(2);
    expect(line((await call('dev', 'GET', at)).body, 'passport')).toMatchObject({ done: true, auto: true, urgent: false });
    expect((await call('meera', 'GET', '/me/travelers')).body.travelers).toEqual([]);
    expect((await call('meera', 'PUT', `/me/travelers/${mum.id}`, { name: 'X', passportCountry: 'IN' })).status).toBe(404);
    expect((await call('meera', 'DELETE', `/me/travelers/${mum.id}`)).status).toBe(404);

    // Visas they hold already. One that ends too soon stays open; an older app never wipes them.
    const visa1 = { country: 'MY', entries: 'multiple', validFrom: '2027-01-01', validUntil: '2027-03-10' };
    expect((await call('dev', 'PUT', `/me/travelers/${mum.id}`, { name: 'Mum', passportCountry: 'IN', passportExpiry: '2036-08-01', visas: [{ ...visa1, country: 'Malaysia' }] })).status).toBe(400);
    expect((await call('dev', 'PUT', `/me/travelers/${mum.id}`, { name: 'Mum', passportCountry: 'IN', passportExpiry: '2036-08-01', visas: [{ ...visa1, validUntil: '2026-01-01' }] })).status).toBe(400);
    await call('dev', 'PUT', `/me/travelers/${mum.id}`, { name: 'Mum', passportCountry: 'IN', passportExpiry: '2036-08-01', visas: [visa1, { country: 'EU', entries: 'single', validFrom: '', validUntil: '2028-01-01' }] });
    const kept = (await call('dev', 'PUT', `/me/travelers/${mum.id}`, { name: 'Mum', passportCountry: 'IN', passportExpiry: '2036-08-01' })).body.travelers.find((row: any) => row.id === mum.id);
    expect(kept.visas.map((row: any) => [row.country, row.validFrom])).toEqual([['EU', null], ['MY', '2027-01-01']]);
    expect(line((await call('dev', 'GET', at)).body, 'visa')).toMatchObject({ done: false, sub: "Mum's visa does not cover every day of this trip. It is valid until 10 March 2027.", visas: { country: 'MY', people: 2, lines: [{ name: 'Dev', state: 'none' }, { name: 'Mum', state: 'short' }] } });
    await call('dev', 'PUT', `/me/travelers/${mum.id}`, { name: 'Mum', passportCountry: 'IN', passportExpiry: '2036-08-01', visas: [{ ...visa1, validUntil: '2027-06-30' }] });
    await call('dev', 'PATCH', `${at}/checks/visa`, { done: false });
    expect(line((await call('dev', 'GET', at)).body, 'visa')).toMatchObject({ done: false, sub: '1 of 2 travellers have a visa saved' });
    await call('dev', 'PUT', `/me/travelers/${me.id}`, { name: 'Dev', passportCountry: 'IN', passportExpiry: '2031-01-01', isMe: true, visas: [{ ...visa1, validUntil: '2027-03-12' }] });
    expect(line((await call('dev', 'GET', at)).body, 'visa')).toMatchObject({ done: true, auto: true, partners: [], sub: 'All 2 visas cover this trip' });

    // Someone planning along adds their own; dates stay with the person who typed them.
    await app.get(PlannerStore).put('members', { id: '00000000-0000-4000-8000-00000000ab01', planId: made.id, userId: people.meera.id, role: 'editor', createdAt: new Date().toISOString() } as any);
    const hers = (await call('meera', 'POST', '/me/travelers', { name: 'Meera', passportCountry: 'IN', passportExpiry: '2033-01-01' })).body;
    expect((await call('meera', 'PUT', `${at}/travelers`, { ids: [mum.id] })).status).toBe(400);
    const both = line((await call('meera', 'PUT', `${at}/travelers`, { ids: [hers.id] })).body, 'passport').passports.lines;
    expect(both.map((row: any) => [row.name, row.mine, row.passportExpiry])).toEqual([['Dev', false, null], ['Mum', false, null], ['Meera', true, '2033-01-01']]);
    await app.get(PlannerStore).put('members', { id: '00000000-0000-4000-8000-00000000ab01', planId: made.id, userId: people.meera.id, role: 'viewer', createdAt: new Date().toISOString() } as any);
    const seen = (await call('meera', 'GET', at)).body;
    expect(line(seen, 'passport').passports).toBeUndefined();
    expect(seen.checks.every((row: any) => !row.files.length && !row.savedLinks.length && !row.choice)).toBe(true);
    expect((await call('meera', 'POST', `${at}/checks/visa/links`, { url: 'https://a.example' })).status).toBe(403);

    // Someone to get the visa for you, only where one is needed.
    expect(line(made, 'visa')).toMatchObject({ partnersTitle: 'Get visa support', partners: [{ partner: 'Atlys', affiliate: false, go: { vertical: 'visa', destination: 'Malaysia' } }] });
    expect(visa.partners).toEqual([]);
    expect(line(made, 'apps').apps.map((row: any) => row.name)).toContain('Grab');

    // Tickets: something to book until both flights are held.
    expect(line(made, 'flights')).toMatchObject({ done: false, partnersTitle: 'Book now' });
    expect(line(made, 'flights').partners[0].go).toMatchObject({ vertical: 'flight', to: 'KUL', start: '2027-03-09', end: '2027-03-12' });
    expect(line(made, 'stay').partners[0].go).toMatchObject({ vertical: 'stay', place: 'Kuala Lumpur', start: '2027-03-09', end: '2027-03-12' });
    const there = (await call('dev', 'POST', `${at}/items`, { day: 1, kind: 'Flight', title: 'BLR to KUL', booking: 'attached' })).body;
    expect(line(there, 'flights')).toMatchObject({ done: false, sub: 'The flight home is missing' });
    // And a way to the airport it leaves from.
    const out = there.days[0].items.find((row: any) => row.kind === 'Flight');
    expect(out.ride).toMatchObject({ airport: { code: 'BLR', name: 'Bengaluru' }, hoursBefore: 3, sure: true, itemId: null, bookAt: [{ partner: 'Savaari' }, { partner: 'Booking.com Taxi' }] });
    const riding = (await call('dev', 'POST', `${at}/items`, { day: 1, kind: 'Commute', title: 'Ride to Bengaluru airport', at: 0, booking: 'to_book', details: { to: 'BLR' } })).body.days[0].items;
    expect(riding[0]).toMatchObject({ kind: 'Commute', bookAt: [{ partner: 'Savaari' }, { partner: 'Booking.com Taxi' }] });
    expect(riding.find((row: any) => row.id === out.id).ride.itemId).toBe(riding[0].id);
    const back = (await call('dev', 'POST', `${at}/items`, { day: 4, kind: 'Flight', title: 'KUL to BLR', booking: 'to_book' })).body;
    expect(line(back, 'flights')).toMatchObject({ done: false, sub: '1 on your trip still to book' });
    const item = back.days[3].items.find((row: any) => row.title === 'KUL to BLR');
    const held = (await call('dev', 'POST', `${at}/items/${item.id}/links`, { url: 'https://air.example/t/1' })).body;
    expect(held.days[3].items.find((row: any) => row.id === item.id)).toMatchObject({ booking: 'attached', savedLinks: [{ label: 'air.example' }] });
    expect(line(held, 'flights')).toMatchObject({ done: true, auto: true, partners: [] });
    expect((await call('dev', 'DELETE', at)).status).toBe(200);
    expect(app.get(PlannerStore).all('links').filter((row) => row.planId === made.id)).toEqual([]);
  });

  it('offers Indonesia and Malaysia, and keeps Bali working', async () => {
    const names = (await call('', 'GET', '/planner/destinations')).body.map((row: any) => row.name);
    expect(names.slice(0, 3)).toEqual(['Thailand', 'Indonesia', 'Malaysia']);
    expect(names).not.toContain('Bali');
    const bali = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination: 'Bali', areas: ['Ubud'], dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-12', who: 'Solo', budget: 'Comfort' }, items: [] })).body;
    expect(bali.entry.countryName).toBe('Indonesia');
    expect(bali.checks.map((row: any) => row.key)).toContain('bali-levy');
    expect(bali.checks.find((row: any) => row.key === 'esim').partners[0].go.destination).toBe('Bali');
    expect((await call('dev', 'POST', '/plans', { mode: 'ai', answers: { destination: 'Indonesia', dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-15', who: 'Solo', budget: 'Comfort' } })).body.stops.map((row: any) => row.place)).toEqual(['Ubud', 'Gili Trawangan', 'Seminyak']);
  });

  it('starts a trip with the arrival and ends it with the way home', async () => {
    const answers = { destination: 'Kerala', areas: ['Kochi', 'Munnar'], dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-12', who: 'Couple', budget: 'Comfort' };
    const getting = { from: 'Bengaluru', mode: 'Train', arrive: 'Morning', leave: 'Evening' };
    expect((await call('', 'GET', '/planner/areas?destination=Kerala')).body.modes).toEqual(['Flight', 'Train', 'Bus', 'Drive', 'Taxi']);
    expect((await call('', 'GET', '/planner/areas?destination=Thailand')).body.modes).toEqual(['Flight']);
    // Apps that do not ask get the draft they know.
    expect((await call('', 'POST', '/planner/drafts', { answers })).body.there).toBeUndefined();
    const draft = (await call('', 'POST', '/planner/drafts', { answers: { ...answers, getting } })).body;
    expect(draft.there).toMatchObject({ mode: 'Train' });
    expect(draft.there.ways.map((row: any) => [row.mode, row.kind, row.title])).toEqual([
      ['Flight', 'Flight', 'Bengaluru to Kochi'], ['Train', 'Train', 'Bengaluru to Kochi by train'], ['Bus', 'Commute', 'Bengaluru to Kochi by bus'], ['Drive', 'Commute', 'Bengaluru to Kochi by car'], ['Taxi', 'Commute', 'Bengaluru to Kochi by taxi'],
    ]);
    expect(draft.home.ways[1]).toMatchObject({ title: 'Munnar to Bengaluru by train', sub: 'Look up trains and times before you book, leave in the evening' });
    const abroad = (await call('', 'POST', '/planner/drafts', { answers: { ...answers, destination: 'Thailand', areas: ['Bangkok'], getting } })).body;
    expect(abroad.there.ways.map((row: any) => row.title)).toEqual(['Bengaluru to Bangkok']);
    expect((await call('', 'POST', '/planner/drafts', { answers: { ...answers, getting: { mode: 'Rocket' } } })).status).toBe(400);

    const journey = { there: { mode: 'Train', ways: [{ mode: 'Train', about: 'About 11 h' }] }, home: { mode: 'Drive', ways: [] } };
    const plan = (await call('dev', 'POST', '/plans', { mode: 'ai', answers: { ...answers, getting }, route: draft.stops, journey, items: [{ day: 1, kind: 'Sight', title: 'Fort Kochi', source: 'ai' }, { day: 4, kind: 'Food', title: 'Last lunch', source: 'ai' }] })).body;
    const at = `/plans/${plan.id}`;
    const titles = (view: any, n: number) => view.days[n - 1].items.map((row: any) => row.title);
    expect(titles(plan, 1)).toEqual(['Bengaluru to Kochi by train', 'Fort Kochi']);
    expect(titles(plan, 4)).toEqual(['Last lunch', 'Munnar to Bengaluru by car']);
    expect(plan.days[0].items[0]).toMatchObject({ kind: 'Train', booking: 'none', sub: 'About 11 h, arrive in the morning', details: { leg: 'there', mode: 'Train' } });
    expect(plan.days[0].items[0].mapUrl).toContain('travelmode=transit');
    // The train is still to book; their own car is not.
    const travel = (view: any) => view.todo.filter((row: any) => row.kind === 'Flight').map((row: any) => [row.leg, row.mode, row.modes.length]);
    expect(travel(plan)).toEqual([['there', 'Train', 5]]);
    const open = plan.bookings.total;

    // Another way, then booked.
    const taxi = (await call('dev', 'PUT', `${at}/journey/there`, { mode: 'Taxi' })).body;
    expect(titles(taxi, 1)[0]).toBe('Bengaluru to Kochi by taxi');
    expect(taxi.days[0].items[0].bookAt).toMatchObject([{ partner: 'Savaari', go: { from: 'BLR', words: 'outstation' } }]);
    expect(taxi.bookings.total).toBe(open);
    const booked = (await call('dev', 'PUT', `${at}/journey/there`, { mode: 'Taxi', booked: true })).body;
    expect(travel(booked)).toEqual([]);
    expect(booked.bookings).toMatchObject({ total: open, done: 1 });
    expect(booked.checks.find((row: any) => row.key === 'flights')).toMatchObject({ done: true, sub: 'Sorted, there and back' });
    expect((await call('dev', 'PUT', `${at}/journey/there`, { mode: 'Bus' })).status).toBe(409);
    await call('dev', 'PATCH', `${at}/items/${booked.days[0].items[0].id}`, { booking: 'to_book' });
    expect(travel((await call('dev', 'PUT', `${at}/journey/there`, { mode: 'Train' })).body)).toEqual([['there', 'Train', 5]]);

    // The ticket takes its place, and removing it brings the plan back.
    const ticket = (await call('dev', 'POST', `${at}/items`, { day: 1, kind: 'Train', title: 'Kanyakumari Express', booking: 'attached' })).body;
    expect(titles(ticket, 1)).toEqual(['Fort Kochi', 'Kanyakumari Express']);
    expect(travel(ticket)).toEqual([]);
    const gone = (await call('dev', 'DELETE', `${at}/items/${ticket.days[0].items[1].id}`)).body;
    expect(titles(gone, 1)).toEqual(['Bengaluru to Kochi by train', 'Fort Kochi']);

    // Both follow the route.
    const [kochi, munnar] = gone.stops;
    const turned = (await call('dev', 'PUT', `${at}/route`, { stops: [munnar, { ...kochi, nights: kochi.nights + 1 }].map(({ id, place, nights }: any) => ({ id, place, nights })) })).body;
    expect(titles(turned, 1)[0]).toBe('Bengaluru to Munnar by train');
    expect(titles(turned, 5).at(-1)).toBe('Kochi to Bengaluru by car');
    expect((await call('meera', 'PUT', `${at}/journey/there`, { mode: 'Bus' })).status).toBe(403);
    expect((await call('dev', 'PUT', `${at}/journey/sideways`, { mode: 'Bus' })).status).toBe(404);

    // Filling the days themselves: only a way they picked goes on the trip, and it can be picked later.
    const empty = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { ...answers, getting: { from: 'Mumbai' } } })).body;
    expect(empty.homeAirport).toBe('BOM');
    expect(travel(empty)).toEqual([['there', '', 5], ['home', '', 5]]);
    const later = (await call('dev', 'PUT', `/plans/${empty.id}/journey/home`, { mode: 'Bus' })).body;
    expect(titles(later, 4)).toEqual([expect.stringMatching(/bus/i)]);
    const far = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { ...answers, destination: 'Thailand', areas: ['Bangkok'] } })).body;
    expect((await call('dev', 'PUT', `/plans/${far.id}/journey/there`, { mode: 'Drive' })).status).toBe(400);
    for (const row of [plan, empty, far]) await call('dev', 'DELETE', `/plans/${row.id}`);
  });

  it('gives a cost guide and the visa-free card with each destination', async () => {
    const rows = (await call('', 'GET', '/planner/destinations')).body;
    const of = (name: string) => rows.find((row: any) => row.name === name);
    expect(of('Japan')).toMatchObject({ visaFree: null, budget: { days: 8 } });
    expect(of('Kazakhstan')).toMatchObject({ sub: 'Almaty, Saty', visaFree: { label: 'No visa', days: 14 } });
  });

  it('counts the passport from the last day where the country does', async () => {
    const made = async (destination: string) => (await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination, dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-15', who: 'Solo', budget: 'Comfort' }, items: [] })).body;
    const until = (plan: any) => plan.checks.find((row: any) => row.key === 'passport').passports.neededUntil;
    const [there, thai] = [await made('Philippines'), await made('Thailand')];
    expect(until(there)).toBe('2027-09-15');
    expect(until(thai)).toBe('2027-09-09');
    // No visa to get is nothing to do; a longer trip is.
    const visa = (plan: any) => plan.checks.find((row: any) => row.key === 'visa');
    expect(visa(thai)).toMatchObject({ done: true, auto: true, partners: [] });
    const long = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination: 'Philippines', dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-29', who: 'Solo', budget: 'Comfort' }, items: [] })).body;
    expect(visa(long)).toMatchObject({ done: false, auto: false });
    for (const plan of [there, thai, long]) await call('dev', 'DELETE', `/plans/${plan.id}`);
  });

  it('counts the days to go by the date in India', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T19:00:00Z') });
    try {
      const plan = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination: 'Japan', dateMode: 'specific', startDate: '2027-01-12', endDate: '2027-01-15', who: 'Solo', budget: 'Comfort' }, items: [] })).body;
      expect(plan.daysToGo).toBe(1);
      await call('dev', 'DELETE', `/plans/${plan.id}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a packing list for each person', async () => {
    const make = async (destination: string) => (await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination, dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-12', who: 'Couple', budget: 'Comfort' }, items: [] })).body;
    const plan = await make('Thailand');
    const at = `/plans/${plan.id}/packing`;
    const empty = (await call('dev', 'GET', at)).body;
    expect(empty).toMatchObject({ items: [], others: [] });
    expect(empty.ideas.map((row: any) => row.title)).toEqual(expect.arrayContaining(['Passport', 'Tops (4)']));

    const added = (await call('dev', 'POST', at, { items: [{ title: ' passport ', group: 'Documents' }, { title: 'Camera' }, { title: 'camera' }] })).body;
    expect(added.items.map((row: any) => [row.title, row.group, row.packed])).toEqual([['passport', 'Documents', false], ['Camera', 'Other', false]]);
    expect(added.ideas.map((row: any) => row.title)).not.toContain('Passport');
    expect((await call('dev', 'POST', at, { items: [{ title: 'CAMERA' }] })).status).toBe(400);

    const [first, camera] = added.items;
    expect((await call('dev', 'PATCH', `${at}/${camera.id}`, { packed: true, title: 'Camera and charger' })).body.items[1]).toMatchObject({ title: 'Camera and charger', packed: true });
    expect((await call('dev', 'PATCH', `${at}/${camera.id}`, { title: 'Passport' })).status).toBe(400);
    expect((await call('dev', 'POST', `${at}/unpack`)).body.items.every((row: any) => !row.packed)).toBe(true);

    // Strangers cannot look. Someone who joins, even only to look, gets a list of their own.
    expect((await call('meera', 'GET', at)).status).toBe(403);
    const { code } = (await call('dev', 'PUT', `/plans/${plan.id}/invite`, { role: 'viewer' })).body.share.invite;
    expect((await call('meera', 'POST', `/plan-invites/${code}/join`)).status).toBe(200);
    expect((await call('meera', 'GET', at)).body.items).toEqual([]);
    expect((await call('meera', 'POST', at, { items: [{ title: 'Hat', group: 'Clothes' }] })).body.items).toHaveLength(1);
    expect((await call('meera', 'PATCH', `${at}/${first.id}`, { packed: true })).status).toBe(404);
    expect((await call('dev', 'GET', at)).body.items).toHaveLength(2);

    // The next trip can start from this list, but not from someone else's.
    const next = await make('Japan');
    const there = `/plans/${next.id}/packing`;
    expect((await call('dev', 'GET', there)).body.others).toEqual([{ planId: plan.id, title: plan.title, count: 2 }]);
    expect((await call('dev', 'POST', `${there}/copy`, { from: plan.id })).body.items.map((row: any) => [row.title, row.packed])).toEqual([['passport', false], ['Camera and charger', false]]);
    const hers = (await call('meera', 'POST', '/plans', { mode: 'self', answers: { destination: 'Japan', dateMode: 'specific', startDate: '2027-04-09', endDate: '2027-04-12', who: 'Solo', budget: 'Comfort' }, items: [] })).body;
    expect((await call('meera', 'POST', `/plans/${hers.id}/packing/copy`, { from: next.id })).status).toBe(404);

    expect((await call('dev', 'DELETE', `${at}/${camera.id}`)).body.items).toHaveLength(1);
    const store = app.get(PlannerStore);
    await call('meera', 'DELETE', `/plans/${plan.id}/people/${people.meera.id}`);
    expect(store.all('packing').filter((row) => row.planId === plan.id && row.ownerId === people.meera.id)).toEqual([]);
    for (const [who, id] of [['dev', plan.id], ['dev', next.id], ['meera', hers.id]]) expect((await call(who, 'DELETE', `/plans/${id}`)).status).toBe(200);
    expect(store.all('packing')).toEqual([]);
  });
});
