import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { GeminiClient } from '../reels/gemini.client.js';
import { StoreService } from '../store/store.service.js';
import { factsOf, plainLine } from './journal-writer.js';
import { addDays } from './plan-builder.js';
import { PlannerStore } from './planner.store.js';
import { TripAi } from './trip-ai.js';

const folder = mkdtempSync(join(tmpdir(), 'th-value-'));
process.env.STORE_PATH = join(folder, 'store.json');
process.env.TRIP_FILES_DIR = join(folder, 'files');
process.env.MEDIA_DIR = join(folder, 'media');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const person = (n: number, username: string, role: 'tcc' | 'traveler') => ({ id: `00000000-0000-4000-8000-0000000000c${n}`, username, displayName: username, email: `${username}@x.test`, role });
const people = { nila: person(1, 'nila', 'tcc'), omar: person(2, 'omar', 'tcc'), dev: person(3, 'dev', 'traveler') };
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 1, 1]), Buffer.from('pixels'), Buffer.from([0xff, 0xd9])]);
const dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

describe('what a trip that is over is good for', () => {
  let app: INestApplication;
  let base = '';
  const today = new Date().toISOString().slice(0, 10);
  const from = addDays(today, -100);
  const call = async (who: keyof typeof people, method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-who': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };
  const items = [
    { day: 1, kind: 'Flight', title: 'BLR to BKK', time: '06:00', details: { from: 'BLR', to: 'BKK', number: 'TG326' }, booking: 'attached', confirmation: 'SECRET1' },
    { day: 1, time: '15:00', kind: 'Sight', title: 'Wat Pho' },
    { day: 1, kind: 'Stay', title: 'Riverside Hotel', details: { nights: 2, url: 'https://hotel.test/manage?x=SECRET2' }, booking: 'attached', confirmation: 'SECRET3', note: 'room 12', price: 9000 },
    { day: 2, kind: 'Food', title: 'Jay Fai' },
    { day: 2, kind: 'Note', title: 'Carry cash for the market' },
    { day: 3, kind: 'Train', title: 'Night train to Krabi', confirmation: 'SECRET4', booking: 'attached' },
    { day: 5, kind: 'Flight', title: 'KBV to BLR', details: { from: 'KBV', to: 'BLR' }, booking: 'attached' },
  ];
  const make = async (who: keyof typeof people = 'nila', startDate = from) =>
    (await call(who, 'POST', '/plans', { mode: 'self', answers: { destination: 'Thailand', dateMode: 'specific', startDate, endDate: addDays(startDate, 4), who: 'Couple', interests: ['Food'] }, route: [{ place: 'Bangkok', nights: 2 }, { place: 'Krabi', nights: 2 }], items })).body;
  const titles = (plan: any) => plan.days.map((day: any) => day.items.map((row: any) => row.title));
  const share = async (plan: string, who: keyof typeof people, role: string) => {
    const shared = await call('nila', 'PUT', `/plans/${plan}/invite`, { on: true, role });
    expect((await call(who, 'POST', `/plan-invites/${shared.body.share.invite.code}/join`)).status).toBeLessThan(300);
  };

  beforeAll(async () => {
    const guard = { canActivate: (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      request.user = people[request.headers['x-who'] as keyof typeof people];
      return true;
    } };
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    await app.get(StoreService).updateCommunity((data) => {
      for (const row of Object.values(people)) data.profiles.push({ bio: '', country: 'IN', avatarUrl: '', socials: {}, disabled: false, ...row } as never);
    });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => app.close());

  it('says what is not written down, apart from what is to do', async () => {
    const plan = await make();
    expect(plan.todo).toEqual([]);
    expect(plan.missing.map((row: any) => [row.kind, row.place, row.day, row.nights])).toEqual([['Stay', 'Krabi', 3, 2]]);
    const added = (await call('nila', 'POST', `/plans/${plan.id}/items`, { day: 3, kind: 'Stay', title: 'Beach hut', details: { nights: 2 }, booking: 'attached' })).body;
    expect(added.missing).toEqual([]);
    expect(added.bookings).toMatchObject({ total: 5, done: 5 });
    // Nothing sells anything on the way.
    expect(JSON.stringify(plan.missing)).not.toContain('bookAt');
    const coming = await make('nila', addDays(today, 60));
    expect(coming.missing).toEqual([]);
    await share(plan.id, 'dev', 'viewer');
    expect((await call('dev', 'GET', `/plans/${plan.id}`)).body.missing).toEqual([]);
  });

  it('writes only the days without words, from what is on them, and keeps nothing', async () => {
    const plan = await make();
    await call('nila', 'PUT', `/plans/${plan.id}/days/1/close`, { line: 'Mine stays' });
    const plain = (await call('nila', 'POST', `/plans/${plan.id}/journal/write`, {})).body;
    expect(plain).toEqual({ source: 'builtin', days: [{ n: 2, line: 'Bangkok: Jay Fai. Slept at Riverside Hotel.' }, { n: 3, line: 'Night train to Krabi.' }, { n: 5, line: 'KBV to BLR.' }], empty: [4] });
    expect((await call('nila', 'GET', `/plans/${plan.id}`)).body.days[1].line).toBe('');

    const ai = app.get(TripAi);
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    const generate = vi.spyOn((ai as unknown as { gemini: GeminiClient }).gemini, 'generate').mockResolvedValue({ value: { days: [{ n: 1, line: 'Not asked for' }, { n: 2, line: 'We ate at Jay Fai.  See https://x.test/a' }, { n: 4, line: 'We rested.' }] } } as never);
    const written = (await call('nila', 'POST', `/plans/${plan.id}/journal/write`, { memories: 'We rested on the fourth day' })).body;
    expect(written).toEqual({ source: 'ai', days: [{ n: 2, line: 'We ate at Jay Fai. See' }, { n: 4, line: 'We rested.' }], empty: [] });
    const said = JSON.stringify(generate.mock.calls[0][0]);
    expect(said).toContain('Mine stays');
    expect(said).not.toMatch(/SECRET|room 12|9000|TG326/);

    // It fails: the plain sentences, and the day's allowance is not touched.
    generate.mockRejectedValue(new Error('busy'));
    expect((await call('nila', 'POST', `/plans/${plan.id}/journal/write`, {})).body.source).toBe('builtin');
    expect((await call('dev', 'POST', `/plans/${plan.id}/journal/write`, {})).status).toBeGreaterThanOrEqual(403);
    const coming = await make('nila', addDays(today, 60));
    expect((await call('nila', 'POST', `/plans/${coming.id}/journal/write`, {})).status).toBe(400);
  });

  it('leaves out what they skipped, and what they did not tick once they ticked', () => {
    const row = (id: string, kind: string) => ({ id, day: 1, kind, title: id }) as never;
    const day = { n: 1, label: 'Sat 1 Mar', place: 'Goa' };
    const rows = [row('Fort', 'Sight'), row('Lunch', 'Food'), row('https://x.test/reel', 'Note')];
    expect(factsOf(day, rows, new Map([['Fort', 'visited']]), '', []).did).toEqual(['Fort']);
    expect(factsOf(day, rows, new Map([['Fort', 'skipped']]), '', [])).toMatchObject({ did: ['Lunch'], notes: [] });
    expect(plainLine(factsOf(day, [], new Map(), '', ['The last ferry.']))).toBe('The last ferry.');
  });

  it('becomes a new trip for anyone who can see it, without what was booked', async () => {
    const plan = await make();
    await call('nila', 'PUT', `/plans/${plan.id}/days/2/title`, { title: 'Eating day' });
    expect((await call('dev', 'POST', `/plans/${plan.id}/copy`, {})).status).toBeGreaterThanOrEqual(403);
    await share(plan.id, 'dev', 'viewer');
    const start = addDays(today, 40);
    const made = await call('dev', 'POST', `/plans/${plan.id}/copy`, { startDate: start });
    expect(made.status).toBe(201);
    const copy = made.body;
    expect(copy).toMatchObject({ startDate: start, share: { role: 'owner', people: [{ name: 'dev' }] } });
    expect(titles(copy)).toEqual([['Riverside Hotel', 'Wat Pho'], ['Jay Fai', 'Carry cash for the market'], ['Night train to Krabi'], [], []]);
    expect(copy.days[1].title).toBe('Eating day');
    expect(copy.days[0].items[0]).toMatchObject({ booking: 'to_book', details: { nights: 2 }, price: 0 });
    expect(JSON.stringify(copy)).not.toMatch(/SECRET|room 12/);
    expect(copy.todo.map((row: any) => row.kind)).toEqual(['Flight', 'Stay', 'Flight']);
    // Theirs to change; the first one stays as it was.
    await call('dev', 'DELETE', `/plans/${copy.id}`);
    expect(titles((await call('nila', 'GET', `/plans/${plan.id}`)).body)[0]).toHaveLength(3);
    const open = (await call('nila', 'POST', `/plans/${plan.id}/copy`, { month: 'May 2027' })).body;
    expect([open.dateMode, open.month, open.days[0].date]).toEqual(['flexible', 'May 2027', '']);
  });

  it('does not pass on what a creator sells', async () => {
    const plan = await make();
    const store = app.get(PlannerStore);
    const sold = (await call('nila', 'POST', '/me/studio/trips/from-plan', { planId: plan.id })).body.buildsTripId;
    await store.put('templates', { ...store.find('templates', (row) => row.id === sold)!, status: 'live', pricePaise: 49900 });
    const theirs = await make('omar');
    await store.put('plans', { ...store.find('plans', (row) => row.id === theirs.id)!, templateId: sold });
    const invite = (await call('omar', 'PUT', `/plans/${theirs.id}/invite`, { on: true, role: 'viewer' })).body.share.invite.code;
    await call('dev', 'POST', `/plan-invites/${invite}/join`);
    expect((await call('dev', 'POST', `/plans/${theirs.id}/copy`, {})).status).toBe(403);
    expect((await call('omar', 'POST', `/plans/${theirs.id}/copy`, {})).status).toBe(201);
    expect((await call('omar', 'POST', '/me/studio/trips/from-plan', { planId: theirs.id })).body.message).toContain("another creator's");
  });

  it('becomes a draft a creator can sell, with its story and the photos they picked', async () => {
    const plan = await make();
    await call('nila', 'PUT', `/plans/${plan.id}/days/1/close`, { line: 'Hot and golden' });
    await share(plan.id, 'omar', 'editor');
    await call('omar', 'PUT', `/plans/${plan.id}/days/2/close`, { line: 'Omar wrote this' });
    const mine = (await call('nila', 'POST', `/plans/${plan.id}/photos`, { day: 1, dataUrl })).body.photos[0].id;
    const his = (await call('omar', 'POST', `/plans/${plan.id}/photos`, { day: 2, dataUrl })).body.photos.find((row: any) => row.day === 2).id;
    const sell = (who: keyof typeof people, body: object) => call(who, 'POST', '/me/studio/trips/from-plan', { planId: plan.id, ...body });
    expect((await sell('dev', {})).status).toBe(403);
    expect((await sell('omar', {})).status).toBe(403);
    expect((await sell('nila', { photos: [his] })).status).toBe(400);

    const made = await sell('nila', { photos: [mine] });
    expect(made.status).toBe(201);
    const trip = (await call('nila', 'GET', `/me/studio/trips/${made.body.buildsTripId}`)).body;
    expect(trip).toMatchObject({ status: 'draft', places: ['Bangkok', 'Krabi'], who: 'Couples' });
    expect(trip.days[0]).toMatchObject({ stay: 'Riverside Hotel', items: [{ name: 'Wat Pho' }] });
    expect(trip.days[1].items.map((row: any) => row.kind)).toEqual(['Food', 'Tip']);
    expect(trip.notes).toMatchObject([{ kind: 'Story', text: 'Day 1, Bangkok\nHot and golden' }]);
    expect(trip.notes[0].title).toMatch(/^How it went, [A-Z][a-z]{2} \d{4}$/);
    expect(trip.pictures).toEqual(trip.notes[0].photos);
    expect((await fetch(`${base}${trip.pictures[0]}`)).status).toBe(200);
    expect(JSON.stringify(trip)).not.toMatch(/SECRET|room 12|BLR|Omar wrote/);
    // Not seen until it is published, and their own trip stays a trip.
    expect((await call('dev', 'GET', `/planner/templates/${trip.id}`)).status).toBe(404);
    expect((await call('nila', 'GET', '/me/plans')).body.some((row: any) => row.id === plan.id)).toBe(true);
    const live = await call('nila', 'POST', `/me/studio/trips/${trip.id}/publish`, { title: 'Bangkok by train', price: 499, cover: trip.pictures[0], status: 'live' });
    expect(live.body).toMatchObject({ status: 'live', title: 'Bangkok by train', cover: trip.pictures[0] });
    const coming = await make('nila', addDays(today, 60));
    expect((await call('nila', 'POST', '/me/studio/trips/from-plan', { planId: coming.id })).body.message).toContain('once you are back');
  });
});
