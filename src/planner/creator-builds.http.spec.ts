import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { StoreService } from '../store/store.service.js';
import { PlannerStore } from './planner.store.js';

const folder = mkdtempSync(join(tmpdir(), 'th-builds-'));
process.env.STORE_PATH = join(folder, 'store.json');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const person = (n: number, username: string, role: 'tcc' | 'traveler') => ({ id: `00000000-0000-4000-8000-0000000000b${n}`, username, displayName: username, email: `${username}@x.test`, role });
const people = { nila: person(1, 'nila', 'tcc'), omar: person(2, 'omar', 'tcc'), dev: person(3, 'dev', 'traveler') };

describe('creators build a trip in the planner', () => {
  let app: INestApplication;
  let base = '';
  const call = async (who: keyof typeof people | '', method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-who': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };
  const answers = { destination: 'Thailand', dateMode: 'flexible', month: 'March 2027', days: 4, who: 'Family', adults: 2, children: 1, budget: 'Budget', pace: 'Relaxed', interests: ['Food', 'Beaches'] };
  const route = [{ place: 'Krabi', nights: 2 }, { place: 'Bangkok', nights: 1 }];
  const start = (who: 'nila' | 'omar' = 'nila', body: object = {}) => call(who, 'POST', '/me/studio/trips/build', { answers, mode: 'self', route, ...body });
  const add = (plan: string, item: object) => call('nila', 'POST', `/plans/${plan}/items`, item);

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
  afterAll(() => app.close());

  it('starts from the same questions, changes days in the planner, and publishes them', async () => {
    const made = await start('nila', { answers: { ...answers, getting: { from: 'Pune', mode: 'Flight', arrive: '', leave: '' } } });
    expect(made.status).toBe(201);
    const { id, buildsTripId: trip } = made.body;
    expect(made.body).toMatchObject({ title: '4 days in Thailand', dateRange: '4 days', share: { role: 'owner' } });
    // Nobody starts from the creator's home.
    expect(made.body.days.flatMap((day: any) => day.items)).toEqual([]);
    // Not a trip they are taking.
    expect((await call('nila', 'GET', '/me/plans')).body).toEqual([]);

    expect((await call('nila', 'POST', `/me/studio/trips/${trip}/publish`, { title: 'x' })).body.message).toContain('Add something');
    await add(id, { day: 1, kind: 'Stay', title: 'Beach hut', details: { nights: 2 }, booking: 'to_book' });
    await add(id, { day: 1, kind: 'Sight', title: 'Railay Beach', sub: 'Go early', time: '09:00' });
    await add(id, { day: 1, kind: 'Note', title: 'https://instagram.com/reel/abc', source: 'reel' });
    await add(id, { day: 2, kind: 'Note', title: 'Dry bag', source: 'partner' });
    await add(id, { day: 2, kind: 'Note', title: 'Bring cash' });
    await add(id, { day: 3, kind: 'Train', title: 'Night train to Bangkok', confirmation: 'SECRET1', note: 'seat 4' });

    const draft = (await call('nila', 'GET', `/me/studio/trips/${trip}`)).body;
    expect(draft).toMatchObject({ status: 'draft', places: ['Krabi', 'Bangkok'], who: 'Families', mood: 'Beaches', unpublished: false });
    expect((await call('dev', 'GET', `/planner/templates/${trip}`)).status).toBe(404);

    const live = await call('nila', 'POST', `/me/studio/trips/${trip}/publish`, { title: 'Krabi with kids', price: 0, freeDays: 1, who: 'Families', mood: 'Beaches', stays: [{ place: 'Krabi', url: 'https://stay.test/x?a=nila' }, { place: 'Bangkok', url: '' }] });
    expect(live.body).toMatchObject({ status: 'live', title: 'Krabi with kids', tally: { ownLinks: 1, toBuy: 1 }, unpublished: false });
    expect(live.body.days[0]).toEqual({ title: 'Railay Beach', sub: 'Stay: Beach hut', place: 'Krabi', stay: 'Beach hut', items: [{ name: 'Railay Beach', sub: 'Go early', kind: 'Place', time: '09:00' }, { name: 'https://instagram.com/reel/abc', sub: '', kind: 'Reel' }] });
    expect(live.body.days[1].items.map((row: any) => row.kind)).toEqual(['Buy', 'Tip']);

    const seen = await call('dev', 'GET', `/planner/templates/${trip}`);
    expect(seen.body.days).toHaveLength(4);
    expect(JSON.stringify(seen.body)).not.toMatch(/SECRET1|seat 4|Pune/);
    expect(seen.body.stops.map((row: any) => row.link?.store ?? '')).toEqual(['stay.test', '']);

    // Changes wait until the creator publishes again.
    await add(id, { day: 4, kind: 'Food', title: 'Boat noodles' });
    expect((await call('nila', 'GET', `/me/studio/trips/${trip}`)).body.unpublished).toBe(true);
    expect(JSON.stringify((await call('dev', 'GET', `/planner/templates/${trip}`)).body)).not.toContain('Boat noodles');
    const again = await call('nila', 'POST', `/me/studio/trips/${trip}/publish`, {});
    expect(again.body).toMatchObject({ title: 'Krabi with kids', unpublished: false, tally: { ownLinks: 1 } });

    // A traveller gets the days, times and tickets to buy as their own trip.
    const theirs = await call('dev', 'POST', '/plans', { answers: { destination: 'Thailand', dateMode: 'flexible', month: 'May 2027', days: 4, who: 'Couple' }, mode: 'creator', templateId: trip });
    const items = theirs.body.days.flatMap((day: any) => day.items);
    expect(items.map((row: any) => [row.title, row.time, row.booking])).toEqual(expect.arrayContaining([['Railay Beach', '09:00', 'none'], ['Night train to Bangkok', '', 'to_book'], ['Boat noodles', '', 'none']]));
    expect(theirs.body).toMatchObject({ templateId: trip, buildsTripId: '' });
    expect((await call('dev', 'GET', '/me/plans')).body).toHaveLength(1);

    // Deleting the working copy leaves the published trip.
    await call('nila', 'DELETE', `/plans/${id}`);
    expect((await call('dev', 'GET', `/planner/templates/${trip}`)).status).toBe(200);
  });

  it('opens a trip from the first builder in the planner, with nothing lost', async () => {
    const old = await call('nila', 'POST', '/me/studio/trips', {
      title: 'Old one', country: 'Thailand', status: 'live', stops: [{ place: 'Krabi', nights: 2, stayName: 'Hut', stayPick: 'own', affiliateUrl: 'https://stay.test/y', nightly: 0 }],
      days: [{ title: 'Beach', place: 'Krabi', stay: 'Hut', items: [{ name: 'Railay', kind: 'Place' }, { name: 'https://insta.test/r', kind: 'Reel' }, { name: 'Sunscreen', kind: 'Buy' }, { name: 'Go early', kind: 'Tip' }] }, { title: 'Krabi', place: 'Krabi', stay: 'Hut', items: [] }],
    });
    const id = old.body.id;
    const first = await call('nila', 'POST', `/me/studio/trips/${id}/plan`);
    expect(first.status).toBe(200);
    expect((await call('nila', 'POST', `/me/studio/trips/${id}/plan`)).body).toEqual(first.body);
    expect((await call('omar', 'POST', `/me/studio/trips/${id}/plan`)).status).toBe(403);
    const again = await call('nila', 'POST', `/me/studio/trips/${id}/publish`, {});
    expect(again.body.stops).toMatchObject([{ place: 'Krabi', nights: 2, stayName: 'Hut', stayPick: 'own', affiliateUrl: 'https://stay.test/y' }]);
    expect(again.body.days[0].items.map((row: any) => row.kind)).toEqual(['Place', 'Reel', 'Buy', 'Tip']);
    expect(again.body.days[1].items).toEqual([]);
  });

  it('leaves nothing behind when it cannot start, and a deleted draft is gone', async () => {
    const count = () => (['templates', 'plans'] as const).map((kind) => app.get(PlannerStore).all(kind).length);
    const before = count();
    expect((await start('omar', { items: [{ day: 9, kind: 'Sight', title: 'Too late' }] })).status).toBe(400);
    expect((await start('omar', { mode: 'creator', templateId: 'x' })).status).toBe(400);
    expect((await start('omar', { answers: { ...answers, dateMode: 'specific', startDate: '2027-03-01', endDate: '2027-03-04' } })).status).toBe(400);
    expect(count()).toEqual(before);
    const { id, buildsTripId } = (await start('omar')).body;
    await call('omar', 'DELETE', `/plans/${id}`);
    expect((await call('omar', 'GET', `/me/studio/trips/${buildsTripId}`)).status).toBe(404);
    expect((await call('dev', 'POST', '/me/studio/trips/build', { answers, mode: 'self', route })).status).toBe(403);
  });
});
