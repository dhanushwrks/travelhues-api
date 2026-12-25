import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { GeminiClient } from '../reels/gemini.client.js';
import { PlacesSearch } from '../reels/places-search.js';
import { askText, daysAsked, readWishes, type AskTrip } from './trip-ai.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-niya-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-niya-files-'));
process.env.GOOGLE_MAPS_SERVER_KEY = 'made-up';
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const user = { id: '00000000-0000-4000-8000-0000000000b2', displayName: 'Dev Rao' };
/** Latitudes in Bangkok; everything is on one line, so distances are easy to see. */
const known: Record<string, number> = { 'Temple One': 13.76, 'Temple Two': 13.9, Museum: 13.77, 'Night Market': 13.8, 'Riverside Hotel': 13.75 };
const spot = (title: string, time = '', kind = 'Sight') => ({ time, kind, title, sub: '' });
const answers = { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-08', who: 'Couple', travellers: 2, budget: 'Comfort', pace: 'Balanced', interests: ['Culture'], brief: 'Vegetarian, no early mornings' };

describe('Niya plans, checks and acts', () => {
  let app: INestApplication;
  let base = '';
  const asked: { system: string; text: string }[] = [];
  let replies: unknown[] = [];
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };

  beforeAll(async () => {
    const guard = { canActivate: (context: ExecutionContext) => !!(context.switchToHttp().getRequest().user = user) };
    const gemini = {
      configured: () => true,
      generate: async (input: { system: string; parts: { text: string }[] }) => {
        // Place guides are written behind an added item; they are not what is tested here.
        if (input.system.startsWith('You brief')) throw new Error('no guide');
        asked.push({ system: input.system, text: input.parts[0].text });
        const value = replies.shift();
        if (!value) throw new Error('nothing to say');
        return { value, tokens: 0, model: 'made-up' };
      },
    };
    const places = {
      search: async (words: string) => {
        const name = words.split(', ')[0];
        return known[name] ? [{ googlePlaceId: `g-${name}`, name, lat: known[name], lng: 100.5, address: '', mapsUrl: '', photoName: '', country: 'TH' }] : [];
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard)
      .overrideProvider(GeminiClient).useValue(gemini).overrideProvider(PlacesSearch).useValue(places)
      .compile();
    app = moduleRef.createNestApplication({ bodyParser: true });
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  beforeEach(() => {
    asked.length = 0;
    replies = [];
  });
  afterAll(() => app.close());

  const day = (items: object[]) => ({ place: 'Bangkok', country: 'Thailand', overnight: false, dayTrip: '', items });

  it('says what it understood, and has a day with a problem written again', async () => {
    replies = [
      {
        wishes: [{ wish: 'Vegetarian food', kind: 'food' }, { wish: 'No early mornings', kind: 'time' }],
        checks: [{ met: 'yes', items: ['Night Market'], note: 'Stalls with vegetarian food' }, { met: 'yes', items: [], note: 'Nothing before 10' }],
        question: { ask: 'Temples or beaches first?', options: ['Temples', 'Beaches'] },
        summary: 'A calm trip.',
        days: [day([spot('Night Market', '18:00', 'Food')]), day([spot('Museum', '10:00'), spot('Temple Two', '10:20'), spot('Temple One', '15:00')]), day([spot('Nowhere Cafe', '', 'Food')])],
      },
      { days: [{ n: 2, items: [spot('Museum', '10:00'), spot('Temple One', '10:10'), spot('Temple Two', '15:00')] }] },
    ];
    const draft = (await call('POST', '/planner/drafts', { answers })).body;
    expect(draft.wishes.map((row: any) => [row.wish, row.met])).toEqual([['Vegetarian food', 'yes'], ['No early mornings', 'yes']]);
    expect(draft.question.options).toEqual(['Temples', 'Beaches']);
    // Only the days with a problem went out again.
    expect(asked).toHaveLength(2);
    expect(asked[1].text).toContain('back and forth');
    expect(asked[1].text).not.toContain('Day 1, Bangkok');
    const items = draft.days[1].items;
    expect(items.map((row: any) => row.title)).toEqual(['Museum', 'Temple One', 'Temple Two']);
    expect(items[1].time).toBe('11:15');
    expect(items[1].way).toMatch(/^Walk, 1\.4 km/);
    expect(draft.days[2].items[0]).toMatchObject({ title: 'Nowhere Cafe', unsure: true });
  });

  it('keeps the plan when the second try fails', async () => {
    replies = [{ wishes: [], checks: [], question: { ask: '', options: [] }, summary: 'Fine.', days: [day([]), day([spot('Museum'), spot('Temple Two'), spot('Temple One')]), day([])] }];
    const draft = (await call('POST', '/planner/drafts', { answers })).body;
    expect(draft).toMatchObject({ source: 'ai', question: null, wishes: [] });
    expect(draft.days[1].items).toHaveLength(3);
  });

  it('does not ask again only because Google knows a place by another name', async () => {
    replies = [{ wishes: [], checks: [], question: { ask: '', options: [] }, summary: 'Fine.', days: [day([spot('Nowhere Cafe', '', 'Food')]), day([spot('Museum')]), day([])] }];
    const draft = (await call('POST', '/planner/drafts', { answers })).body;
    expect(asked).toHaveLength(1);
    expect(draft.days[0].items[0].unsure).toBe(true);
  });

  it('acts on a saved trip: swaps in one step, avoids bookings and finds the best spot', async () => {
    const at = (title: string) => ({ placeId: `g-${title.replace(" ", "-")}`, lat: known[title], lng: 100.5 });
    const plan = (await call('POST', '/plans', { mode: 'self', answers, items: [
      { day: 1, kind: 'Stay', title: 'Riverside Hotel', booking: 'attached', details: { nights: 2 }, place: at('Riverside Hotel') },
      { day: 2, kind: 'Activity', title: 'Museum', time: '10:00', booking: 'attached', place: at('Museum') },
      { day: 2, kind: 'Sight', title: 'Temple Two', place: at('Temple Two') },
    ] })).body;
    expect(plan.message).toBeUndefined();
    expect(plan.days[1].start).toMatchObject({ title: 'Riverside Hotel', booked: true });
    expect(plan.days[1].end.title).toBe('Riverside Hotel');
    expect(plan.days.map((day: any) => day.checkOut?.title ?? '')).toEqual(['', '', 'Riverside Hotel']);

    replies = [{ answer: 'Here is a market on the way.', changes: [{ type: 'add', day: 2, time: '10:30', kind: 'Food', title: 'Night Market' }, { type: 'swap', item: 'a3', kind: 'Sight', title: 'Temple One' }] }];
    const { changes } = (await call('POST', `/plans/${plan.id}/ask`, { message: 'Add food on day 2 and swap the far temple', day: 2 })).body;
    expect(changes.map((row: any) => row.type)).toEqual(['add', 'remove', 'add']);
    expect(changes[0]).toMatchObject({ time: '', unsure: false });
    expect(changes[0].way).toMatch(/km, about .* from Museum$/);
    expect(changes[2]).toMatchObject({ day: 2, title: 'Temple One' });
    expect(asked[0].text).toContain('(from Riverside Hotel (booked)');

    // On the way back to the stay: no detour at all.
    const done = (await call('POST', `/plans/${plan.id}/changes`, { changes: [changes[0]] })).body;
    expect(done.days[1].items.map((row: any) => row.title)).toEqual(['Museum', 'Temple Two', 'Night Market']);
  });
});

describe('what Niya is told', () => {
  const trip = {
    answers: { ...answers, places: [], adults: 2, children: 0, infants: 0, month: 'Mar 2027', days: 8, lengthLabel: '' },
    route: '[s1] Bangkok, Thailand, 7 nights',
    days: Array.from({ length: 8 }, (_, i) => ({ n: i + 1, label: `${['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]} ${i + 6} Mar`, place: 'Bangkok', items: [`[a${i + 1}] Place ${i + 1}`], from: 'Hotel', to: 'Hotel', road: '40 min on the road' })),
    open: ['stay in Bangkok, 7 nights from day 1'],
    entry: 'You need a visa.',
  } as unknown as AskTrip;

  it('knows which days a message is about', () => {
    expect(daysAsked('Move it from day 2 to day 5', 0, trip.days)).toEqual([2, 5]);
    expect(daysAsked('Days 2 to 4 are too full', 0, trip.days)).toEqual([2, 3, 4]);
    expect(daysAsked('Something slower on Tuesday', 0, trip.days)).toEqual([4]);
    expect(daysAsked('Make this day slower', 3, trip.days)).toEqual([3]);
    expect(daysAsked('More food', 0, trip.days)).toEqual([]);
  });
  it('leaves out what the question does not need, but never an item', () => {
    const text = askText(trip, 'Make day 3 slower', [], 3);
    expect(text.match(/on the road/g)).toHaveLength(1);
    expect(text).not.toContain('visa');
    expect(text).toContain('[a8]');
    expect(askText(trip, 'Do I need a visa?', [], 0)).toContain('You need a visa.');
    expect(askText(trip, 'What is still to sort?', [], 0)).toContain('stay in Bangkok');
  });
  it('does not take a yes at its word', () => {
    const root = { wishes: [{ wish: 'See Phi Phi', kind: 'must' }], checks: [{ met: 'yes', items: ['Phi Phi boat'], note: '' }] };
    expect(readWishes(root, [])[0].met).toBe('partly');
  });
});
