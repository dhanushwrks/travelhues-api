import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { addDays } from './plan-builder.js';
import { PlannerStore } from './planner.store.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-mode-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-mode-files-'));
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; displayName: string }> = {
  dev: { id: '00000000-0000-4000-8000-0000000000b1', displayName: 'Dev Rao' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', displayName: 'Meera Iyer' },
  zoya: { id: '00000000-0000-4000-8000-0000000000e1', displayName: 'Zoya K' },
};

describe('during a trip', () => {
  let app: INestApplication;
  let base = '';
  let store: PlannerStore;
  const today = new Date().toISOString().slice(0, 10);

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    const said = await response.text();
    return { status: response.status, body: (said ? JSON.parse(said) : null) as any };
  };

  /** Four days in Bangkok that began `ago` days ago, with things to do on them. */
  const trip = async (ago: number) => {
    const start = addDays(today, 5);
    const made = await call('dev', 'POST', '/plans', {
      mode: 'self',
      answers: { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate: start, endDate: addDays(start, 3), who: 'Couple' },
      items: [
        { day: 1, time: '09:00', kind: 'Sight', title: 'Wat Pho' },
        { day: 1, time: '13:00', kind: 'Food', title: 'Chinatown' },
        { day: 1, time: '17:00', kind: 'Activity', title: 'River cruise' },
        { day: 2, time: '10:00', kind: 'Sight', title: 'Grand Palace' },
      ],
    });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    await store.put('plans', { ...store.find('plans', (row) => row.id === id)!, startDate: addDays(today, -ago) });
    return id;
  };
  const idOf = (body: any, title: string) => body.days.flatMap((d: any) => d.items).find((i: any) => i.title === title).id as string;
  const item = (body: any, title: string) => body.days.flatMap((d: any) => d.items).find((i: any) => i.title === title);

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
    store = app.get(PlannerStore);
    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) draft.profiles.push({ ...person, username: person.displayName, email: '', role: 'traveler', headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
    });
  });
  afterAll(() => app.close());

  it('starts from the day before, once, and can be taken back', async () => {
    const early = await trip(-5);
    expect((await call('dev', 'PUT', `/plans/${early}/start`)).status).toBe(400);
    const id = await trip(-1);
    const started = await call('dev', 'PUT', `/plans/${id}/start`);
    expect(started.body.progress.startedAt).not.toBe('');
    expect((await call('dev', 'PUT', `/plans/${id}/start`)).body.progress).toEqual(started.body.progress);
    expect((await call('dev', 'GET', '/me/plans')).body.find((row: any) => row.id === id).progress.startedAt).not.toBe('');
    expect((await call('dev', 'DELETE', `/plans/${id}/start`)).body.progress).toEqual({ startedAt: '', endedAt: '' });
  });

  it('needs dates to start', async () => {
    const made = await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'flexible', days: 4, month: 'Mar 2027', who: 'Couple' } });
    expect((await call('dev', 'PUT', `/plans/${made.body.id}/start`)).body.message).toMatch(/dates/);
  });

  it('ticks a place, skips it and clears it, only while the trip is on', async () => {
    const id = await trip(0);
    const wat = idOf((await call('dev', 'GET', `/plans/${id}`)).body, 'Wat Pho');
    expect((await call('dev', 'PUT', `/plans/${id}/items/${wat}/visit`, { state: 'visited' })).status).toBe(400);
    await call('dev', 'PUT', `/plans/${id}/start`);
    for (const state of ['visited', 'skipped', '']) expect(item((await call('dev', 'PUT', `/plans/${id}/items/${wat}/visit`, { state })).body, 'Wat Pho').visit).toBe(state);
    expect((await call('dev', 'PUT', `/plans/${id}/items/${wat}/visit`, { state: 'lost' })).status).toBe(400);
    expect((await call('dev', 'PUT', `/plans/${id}/items/nope/visit`, { state: 'visited' })).status).toBe(404);
  });

  it('closes a day, moves what was missed, and can be sent twice', async () => {
    const id = await trip(0);
    const plan = (await call('dev', 'PUT', `/plans/${id}/start`)).body;
    const body = { line: 'Best noodles so far', visited: [idOf(plan, 'Wat Pho')], skipped: [idOf(plan, 'Chinatown')], moved: [{ id: idOf(plan, 'River cruise'), day: 2 }] };
    const closed = await call('dev', 'PUT', `/plans/${id}/days/1/close`, body);
    expect(closed.status).toBe(200);
    expect(closed.body.days[0]).toMatchObject({ line: 'Best noodles so far' });
    expect(closed.body.days[0].closedAt).not.toBe('');
    expect(closed.body.days[1].closedAt).toBe('');
    expect(item(closed.body, 'Wat Pho').visit).toBe('visited');
    expect(item(closed.body, 'Chinatown').visit).toBe('skipped');
    expect(closed.body.days[1].items.map((i: any) => i.title).slice(0, 2)).toEqual(['Grand Palace', 'River cruise']);
    expect((await call('dev', 'PUT', `/plans/${id}/days/1/close`, body)).status).toBe(200);
    const open = await call('dev', 'DELETE', `/plans/${id}/days/1/close`);
    expect(open.body.days[0].closedAt).toBe('');
    expect(item(open.body, 'Wat Pho').visit).toBe('visited');
  });

  it('refuses a day that has not come, stays that move, and stops of other days', async () => {
    const id = await trip(0);
    const plan = (await call('dev', 'PUT', `/plans/${id}/start`)).body;
    expect((await call('dev', 'PUT', `/plans/${id}/days/4/close`, {})).status).toBe(400);
    expect((await call('dev', 'PUT', `/plans/${id}/days/9/close`, {})).status).toBe(404);
    expect((await call('dev', 'PUT', `/plans/${id}/days/1/close`, { visited: [idOf(plan, 'Grand Palace')] })).status).toBe(409);
    expect((await call('dev', 'PUT', `/plans/${id}/days/1/close`, { moved: [{ id: idOf(plan, 'Wat Pho'), day: 9 }] })).status).toBe(400);
    const flown = (await call('dev', 'POST', `/plans/${id}/items`, { day: 1, kind: 'Train', title: 'Night train' })).body;
    expect((await call('dev', 'PUT', `/plans/${id}/days/1/close`, { moved: [{ id: idOf(flown, 'Night train'), day: 2 }] })).status).toBe(400);
    const twice = idOf(plan, 'Wat Pho');
    expect((await call('dev', 'PUT', `/plans/${id}/days/1/close`, { visited: [twice], skipped: [twice] })).status).toBe(400);
  });

  it('finishes with the last day, also when an earlier one was forgotten, and opens again', async () => {
    const id = await trip(3);
    await call('dev', 'PUT', `/plans/${id}/start`);
    const done = await call('dev', 'PUT', `/plans/${id}/days/4/close`, {});
    expect(done.body.progress.endedAt).not.toBe('');
    expect((await call('dev', 'PUT', `/plans/${id}/days/2/close`, { line: 'Late' })).body.days[1].line).toBe('Late');
    expect((await call('dev', 'DELETE', `/plans/${id}/days/4/close`)).body.progress.endedAt).toBe('');
  });

  it('lets editors run the day, and people who look see it without the words', async () => {
    const id = await trip(0);
    const plan = (await call('dev', 'PUT', `/plans/${id}/start`)).body;
    const now = new Date().toISOString();
    await store.put('members', [
      { id: `${id}-m`, planId: id, userId: people.meera.id, role: 'editor', createdAt: now },
      { id: `${id}-z`, planId: id, userId: people.zoya.id, role: 'viewer', createdAt: now },
    ]);
    expect((await call('meera', 'PUT', `/plans/${id}/days/1/close`, { line: 'Ours', visited: [idOf(plan, 'Wat Pho')] })).status).toBe(200);
    const seen = (await call('zoya', 'GET', `/plans/${id}`)).body;
    expect(seen.days[0].line).toBe('');
    expect(seen.days[0].closedAt).not.toBe('');
    for (const [method, path] of [['PUT', 'start'], ['DELETE', 'start'], ['PUT', 'days/1/close'], ['DELETE', 'days/1/close'], ['PUT', `items/${idOf(plan, 'Wat Pho')}/visit`]]) expect((await call('zoya', method, `/plans/${id}/${path}`, { state: '' })).status).toBe(403);
  });

  it('keeps closed days with their day when dates move, and forgets everything with the trip', async () => {
    const id = await trip(0);
    const plan = (await call('dev', 'PUT', `/plans/${id}/start`)).body;
    await call('dev', 'PUT', `/plans/${id}/days/1/close`, { line: 'One', visited: [idOf(plan, 'Wat Pho')] });
    const near = (await call('dev', 'PUT', `/plans/${id}/dates`, { startDate: addDays(today, 1) })).body;
    expect(near.days[0].line).toBe('One');
    expect(near.progress.startedAt).not.toBe('');
    const far = (await call('dev', 'PUT', `/plans/${id}/dates`, { startDate: addDays(today, 30) })).body;
    expect(far.days[0].line).toBe('One');
    expect(far.progress.startedAt).toBe('');
    await call('dev', 'DELETE', `/plans/${id}/items/${idOf(plan, 'Wat Pho')}`);
    expect(store.filter('visits', (row) => row.planId === id)).toEqual([]);
    await call('dev', 'DELETE', `/plans/${id}`);
    expect([...store.filter('dayLogs', (row) => row.planId === id), ...store.filter('progress', (row) => row.planId === id)]).toEqual([]);
  });
});
