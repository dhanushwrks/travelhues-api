import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { ControlsService } from '../controls/controls.service.js';
import { GeminiClient } from '../reels/gemini.client.js';
import { StoreService } from '../store/store.service.js';
import { CreatorDays, openDays } from './creator-days.js';
import { DayVectors, type DayKey, type DayRow } from './day-vectors.js';
import { parseAnswers } from './planner.parse.js';
import { PlannerService } from './planner.service.js';
import { PlannerStore } from './planner.store.js';
import type { TripTemplate } from './planner.types.js';
import { ProService } from './pro.service.js';
import { TripAi } from './trip-ai.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-days-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const dev = { id: '00000000-0000-4000-8000-0000000000b1', username: 'dev', displayName: 'Dev', email: 'd@x.test', role: 'traveler' as const };
const nila = { id: '00000000-0000-4000-8000-0000000000a1', username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc' as const };
const trip = (id: string, over: Partial<TripTemplate> = {}): TripTemplate => ({
  id, creatorId: nila.id, slug: id, title: `Trip ${id}`, country: 'Thailand', places: ['Bangkok'], cover: 'dunes', mood: 'Food', who: 'Couple', styles: ['Slow'], pricePaise: 0, freeDays: 1, stops: [],
  dayPlan: ['Old town', 'Secret day'].map((title, i) => ({ title, sub: '', place: 'Bangkok', stay: '', items: [{ kind: 'Food', name: `${id} place ${i + 1}`, sub: 'Go <early>' }] })) as TripTemplate['dayPlan'],
  reels: [], addOns: [], status: 'live', views: 0, buyers: 0, rating: null, saves: 0, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...over,
});
const answers = { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-07', who: 'Couple', travellers: 2, budget: 'Comfort', pace: 'Balanced', interests: ['Food'], brief: 'street food' };

/** Holds rows like the table does; every day is equally alike unless a test says so. */
class FakeVectors {
  rows: DayRow[] = [];
  embedded: string[][] = [];
  asked: { countries: string[]; places: string[] }[] = [];
  score = 0.9;
  down = false;
  configured = () => true;
  embed = async (texts: string[]) => {
    if (this.down) throw new Error('embed is down');
    this.embedded.push(texts);
    return texts.map(() => [1]);
  };
  keys = async (): Promise<DayKey[]> => this.rows.map(({ templateId, day, hash }) => ({ templateId, day, hash }));
  save = async (rows: DayRow[]) => void (this.rows = [...this.rows.filter((old) => !rows.some((row) => row.templateId === old.templateId && row.day === old.day)), ...rows]);
  remove = async (key: DayKey) => void (this.rows = this.rows.filter((row) => row.templateId !== key.templateId || row.day !== key.day));
  match = async (_: number[], countries: string[], places: string[], take: number) => {
    this.asked.push({ countries, places });
    return this.rows.filter((row) => countries.includes(row.country) && places.includes(row.place)).slice(0, take).map((row) => ({ ...row, score: this.score }));
  };
}

describe("creators' days and Pro", () => {
  let app: INestApplication;
  let base = '';
  const vectors = new FakeVectors();
  const sent: { system: string; text: string; schema: any }[] = [];
  let used: number[] = [];
  const call = async (method: string, path: string, body?: unknown, who = 'dev') => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(who === 'admin' ? { authorization: 'Bearer test-admin' } : { 'x-user': who }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const draft = async (who = 'dev') => (await call('POST', '/planner/drafts', { answers }, who)).body;
  const sync = () => app.get(CreatorDays).sync(() => app.get(PlannerService).liveTemplates());

  beforeAll(async () => {
    const guard = { canActivate: (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      if (request.header('x-user') === 'dev') request.user = dev;
      return true;
    } };
    const gemini = { configured: () => true, generate: async (input: any) => {
      sent.push({ system: input.system, text: input.parts[0].text, schema: input.schema });
      const day = (title: string) => ({ place: 'Bangkok', country: 'Thailand', overnight: false, dayTrip: '', items: [{ time: '', kind: 'Food', title, sub: '' }] });
      return { value: { wishes: [], checks: [], question: { ask: '', options: [] }, summary: 'Fine.', days: [day('Somewhere'), day('Else')], used }, tokens: 0, model: 'made-up' };
    } };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard)
      .overrideProvider(GeminiClient).useValue(gemini).overrideProvider(DayVectors).useValue(vectors)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    await app.get(StoreService).updateCommunity((data) => {
      for (const row of [dev, nila]) if (!data.profiles.some((item) => item.id === row.id)) data.profiles.push({ bio: '', country: 'IN', avatarUrl: '', socials: {}, disabled: false, ...row } as never);
    });
    await app.get(PlannerStore).put('templates', [trip('free'), trip('paid', { pricePaise: 9900 }), trip('draft', { status: 'draft' })]);
    await sync();
  });
  beforeEach(() => {
    sent.length = 0;
    used = [];
    vectors.score = 0.9;
    vectors.down = false;
  });
  afterAll(() => app.close());

  it('stores open days of live trips only, and works again only on what changed', async () => {
    const keys = () => vectors.rows.map((row) => `${row.templateId}:${row.day}`).sort();
    expect(keys()).toEqual(['free:1', 'free:2', 'paid:1']);
    expect(openDays(trip('free'))[0].text).toBe('Bangkok, Thailand. For: Couple, Food, Slow. Old town. Food: free place 1 (Go early)');
    expect(openDays(trip('x', { dayPlan: trip('x').dayPlan.map((day) => ({ ...day, items: [{ kind: 'Tip', name: 'Leave early', sub: '' }] })) as never }))).toEqual([]);
    const before = vectors.embedded.length;
    await sync();
    expect(vectors.embedded).toHaveLength(before);
    const store = app.get(PlannerStore);
    await store.put('templates', trip('free', { styles: ['Fast'], dayPlan: trip('free').dayPlan.slice(0, 1) }));
    await sync();
    expect(keys()).toEqual(['free:1', 'paid:1']);
    expect(vectors.embedded.at(-1)).toHaveLength(1);
    await store.put('templates', trip('free'));
    await sync();
  });

  it('leaves everybody without Pro, and guests, with the plan they had', async () => {
    expect((await call('GET', '/me/pro')).body).toEqual({
      active: false, endsAt: null, priceInr: 299, onSale: false, waiting: false,
      features: ['creatorDays', 'moreNiya', 'noAds'].map((key) => expect.objectContaining({ key, allowed: false })),
    });
    vectors.asked = [];
    for (const who of ['dev', 'guest']) expect(await draft(who)).toMatchObject({ source: 'ai', inspiredBy: [] });
    expect(vectors.asked).toEqual([]);
    expect(sent[0].text).not.toContain('creator_days');
    expect(sent[0].schema.required).not.toContain('used');
  });

  it('remembers who waits for Pro, which opens nothing, and gives Pro twice the questions', async () => {
    const left = async () => (await call('GET', '/planner/ai-allowance')).body.limit;
    const before = await left();
    const view = (await call('POST', '/me/pro/wait')).body;
    expect(view).toMatchObject({ active: false, waiting: true });
    expect(view.features.some((row: any) => row.allowed)).toBe(false);
    expect(await left()).toBe(before);
    expect((await call('PUT', `/admin/desk/people/${dev.id}/pro`, { days: 1 }, 'admin')).body).toMatchObject({ active: true, waiting: false });
    expect(await left()).toBe(before * 2);
    // Asking again never takes Pro away.
    expect((await call('POST', '/me/pro/wait')).body.active).toBe(true);
    await call('DELETE', `/admin/desk/people/${dev.id}/pro`, undefined, 'admin');
  });

  it('gives Pro on the admin desk, plans with creators\' days and thanks the ones used', async () => {
    const given = await call('PUT', `/admin/desk/people/${dev.id}/pro`, { days: 30 }, 'admin');
    expect(given.body.active).toBe(true);
    expect((await call('GET', '/admin/desk/people?q=dev', undefined, 'admin')).body.people[0].pro.endsAt).toBe(given.body.endsAt);
    used = [1, 99];
    const plan = await draft();
    expect(vectors.asked.at(-1)).toEqual({ countries: ['thailand'], places: ['bangkok'] });
    expect(sent[0].system).toContain('<creator_days>');
    expect(sent[0].text).toMatch(/<creator_days>\n1\. Bangkok, Thailand/);
    expect(sent[0].text).not.toContain('paid place 2');
    expect(plan.inspiredBy).toHaveLength(1);
    expect(plan.inspiredBy[0]).toMatchObject({ creator: { username: 'nila' } });
    used = [];
    expect((await draft()).inspiredBy).toEqual([]);
  });

  it('plans without examples when none are alike, a trip is down, or the search fails', async () => {
    vectors.score = 0.5;
    const like = await app.get(CreatorDays).near({ destination: 'Thailand', areas: ['Bangkok'], interests: [], brief: '' } as never, () => app.get(PlannerService).liveTemplates());
    expect(like).toEqual([]);
    vectors.score = 0.9;
    await app.get(ControlsService).change(null, (data) => { data.takenDown.trips.free = { reason: 'x', at: '' }; });
    await draft();
    // Still stored until the next round, but not used.
    expect(vectors.rows.some((row) => row.templateId === 'free')).toBe(true);
    expect(sent[0].text).not.toContain('free place');
    expect(sent[0].text).toContain('paid place 1');
    vectors.down = true;
    expect((await call('POST', '/planner/drafts', { answers }, 'dev')).body.source).toBe('ai');
    expect(sent[1].text).not.toContain('creator_days');
  });

  it('fills up with days from a town close by, says how far it is, and asks nothing when there are none', async () => {
    const near = (more: object) => app.get(CreatorDays).near({ destination: 'Thailand', areas: [], interests: [], brief: '', ...more } as never, () => app.get(PlannerService).liveTemplates());
    await app.get(PlannerStore).put('templates', trip('ruins', { dayPlan: [{ title: 'Ruins', sub: '', place: 'Ayutthaya', stay: '', items: [{ kind: 'Sight', name: 'Wat Mahathat', sub: '' }] }] as never }));
    await sync();
    // 'free' is taken down, so one Bangkok day is left.
    expect((await near({ areas: ['Bangkok'] })).map((row) => [row.place, row.near])).toEqual([['Bangkok', undefined], ['Ayutthaya', { to: 'Bangkok', km: 67 }]]);
    // Not a town we hold: the map says where it is. When the map is slow or down, the plan goes on.
    const asked: string[] = [];
    const typed = (find: (place: string) => Promise<{ lat: number; lng: number } | null>) => app.get(CreatorDays).near({ ...answers, areas: ['Lopburi'] } as never, () => app.get(PlannerService).liveTemplates(), (place) => (asked.push(place), find(place)));
    const like = await typed(async () => ({ lat: 14.7995, lng: 100.6534 }));
    expect(like.map((row) => `${row.place} ${row.near?.km} km from ${row.near?.to}`).sort()).toEqual(['Ayutthaya 50 km from Lopburi', 'Bangkok 117 km from Lopburi']);
    expect(asked).toEqual(['Lopburi']);
    expect(await typed(async () => Promise.reject(new Error('down')))).toEqual([]);
    const began = Date.now();
    expect(await typed(() => new Promise(() => {}))).toEqual([]);
    expect(Date.now() - began).toBeLessThan(3_000);
    await app.get(TripAi).trip(parseAnswers({ ...answers, areas: ['Lopburi'] }), undefined, null, like);
    expect(sent[0].text).toMatch(/\d\. Nearby, about \d+ km from Lopburi: Ayutthaya, Thailand/);
    expect(sent[0].system).toContain('A day marked Nearby is in another town');
    const embedded = vectors.embedded.length;
    expect(await near({ destination: 'Nepal' })).toEqual([]);
    expect(vectors.embedded).toHaveLength(embedded);
  });

  it('ends Pro when it is taken back or runs out', async () => {
    const pro = app.get(ProService);
    expect((await call('DELETE', `/admin/desk/people/${dev.id}/pro`, undefined, 'admin')).body.active).toBe(false);
    expect(() => pro.need(dev.id, 'creatorDays')).toThrow('Travelhues Pro');
    await app.get(PlannerStore).put('passes', { userId: dev.id, source: 'gift', startsAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-02-01T00:00:00.000Z', createdAt: '', updatedAt: '' });
    expect(pro.pass(dev.id)).toBeUndefined();
    expect((await call('PUT', `/admin/desk/people/${dev.id}/pro`, { days: 0 }, 'admin')).status).toBe(400);
    expect((await call('PUT', `/admin/desk/people/${dev.id}/pro`, {}, 'dev')).status).toBe(401);
  });
});
