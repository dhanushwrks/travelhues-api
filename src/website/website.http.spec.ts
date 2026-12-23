import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import type { Itinerary, Spot, Story } from '../content/content.types.js';
import type { Profile } from '../people/people.types.js';
import { PlannerStore } from '../planner/planner.store.js';
import type { TripTemplate } from '../planner/planner.types.js';
import { StoreService } from '../store/store.service.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-website-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const nila = '00000000-0000-4000-8000-0000000000a1';

const template = (id: string, change: Partial<TripTemplate> = {}): TripTemplate => ({
  id, creatorId: nila, slug: `trip-${id}`, title: `Trip ${id}`, country: 'Vietnam', places: ['Hanoi', 'Hoi An'], cover: 'halong', mood: 'Food', who: 'Couple', styles: [],
  pricePaise: 0, freeDays: 1, stops: [{ place: 'Hanoi', nights: 1, stayName: '', stayPick: 'a', affiliateUrl: 'https://example.com/private', nightlyPaise: 0 }],
  dayPlan: [
    { title: 'Old quarter', sub: '', place: 'Hanoi', stay: 'Hotel', items: [{ name: 'Train street', sub: 'Go early', kind: 'Place' }] },
    { title: 'South', sub: '', place: 'Hoi An', stay: '', items: [] },
  ],
  reels: [], addOns: [], status: 'live', views: 0, buyers: 0, rating: null, saves: 0, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...change,
});

describe('trips picked for the website', () => {
  let app: INestApplication;
  let base = '';
  const call = async (method: string, path: string, body?: unknown, admin = true) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(admin ? { authorization: 'Bearer test-admin' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const shown = async () => {
    const { body } = await call('GET', '/website/trips', undefined, false);
    return [...body.trips.map((row: any) => row.slug), ...body.stories.flatMap((story: any) => story.itineraries.map((item: any) => `${story.slug}/${item.slug}`))].sort();
  };
  const pick = (id: string, on = true) => call('POST', '/admin/website-trips', { id, on });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    const plan = (slug: string, spots: string[], change: Partial<Itinerary> = {}): Itinerary => ({ slug, title: slug, summary: 's', coverUrl: '', days: spots.map((spotId) => ({ title: 'Day', blocks: [{ kind: 'spot', spotId, body: '' }] })), ...change });
    const spot = (id: string, lat: number) => ({ id, type: 'food', title: id, description: '', images: [], lat, lng: lat, address: '', avgMinutes: 0, avgCostThb: 0, tags: [] }) as unknown as Spot;
    await app.get(StoreService).update((draft) => {
      draft.profiles.push({ id: nila, username: 'nila', displayName: 'Nila', role: 'tcc', email: 'n@x.test', headline: '', bio: 'Slow trips', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
      draft.stories = [
        {
          slug: 'goa', title: 'Goa', summary: 's', coverUrl: '', ownerId: nila, creator: { username: 'nila', displayName: 'Nila', bio: '', avatarUrl: '' }, destination: { name: 'Goa', country: 'IN', lat: 15, lng: 74 }, blogs: [],
          spots: [spot('cafe', 15), spot('nowhere', 0)],
          itineraries: [plan('good', ['cafe', 'cafe']), plan('other', ['cafe', 'cafe']), plan('gap', ['cafe', 'nowhere']), plan('paid', ['cafe', 'cafe'], { purchaseOnly: true })],
        } as unknown as Story,
      ];
    });
    const planner = app.get(PlannerStore);
    for (const row of [template('a'), template('b'), template('paid', { pricePaise: 9900 }), template('lost', { dayPlan: template('x').dayPlan.map((day) => ({ ...day, place: 'Atlantis' })) }), template('draft', { status: 'draft' })]) await planner.put('templates', row);
  });
  afterAll(() => app.close());

  it('shows nothing until an admin picks it', async () => {
    expect(await shown()).toEqual([]);
    expect((await call('GET', '/admin/website-trips', undefined, false)).status).toBe(401);
    expect((await call('POST', '/admin/website-trips', { id: 'a', on: true }, false)).status).toBe(401);
    const rows = (await call('GET', '/admin/website-trips')).body;
    expect(rows.every((row: any) => row.on === false)).toBe(true);
    expect(rows.map((row: any) => row.id)).not.toContain('draft');
  });

  it('shows picked trips and hides them again', async () => {
    expect((await pick('a')).status).toBe(200);
    expect((await pick('goa/good')).body.filter((row: any) => row.on).map((row: any) => row.id).sort()).toEqual(['a', 'goa/good']);
    expect(await shown()).toEqual(['goa/good', 'trip-a']);
    const { trips } = (await call('GET', '/website/trips')).body;
    expect(trips[0]).toMatchObject({ cover: '', creator: { username: 'nila' }, places: [{ name: 'Hanoi', lat: 21.0285 }, { name: 'Hoi An' }] });
    expect(JSON.stringify(trips)).not.toMatch(/example\.com|n@x\.test/);
    expect((await call('GET', '/admin/desk/history')).body[1].text).toBe('Put "Trip a" by @nila on the website');
    await pick('goa/good', false);
    expect(await shown()).toEqual(['trip-a']);
  });

  it('refuses trips that cannot show, and says why', async () => {
    expect((await pick('paid')).body.message).toContain('free');
    expect((await pick('goa/paid')).body.message).toContain('free');
    expect((await pick('lost')).body.message).toContain('Atlantis');
    expect((await pick('goa/gap')).body.message).toBe('Day 2 has no place on the map');
    expect((await pick('nothing')).status).toBe(404);
    expect((await call('POST', '/admin/website-trips', { id: 'b' })).status).toBe(400);
  });

  it('drops a picked trip that is taken down or starts to cost money', async () => {
    await pick('b');
    expect(await shown()).toEqual(['trip-a', 'trip-b']);
    await call('POST', '/admin/desk/content/trips/a/take-down', { reason: 'Unsafe' });
    await app.get(PlannerStore).put('templates', template('b', { pricePaise: 100 }));
    expect(await shown()).toEqual([]);
    const row = (await call('GET', '/admin/website-trips')).body.find((item: any) => item.id === 'b');
    expect(row).toMatchObject({ on: true, problem: expect.stringContaining('free') });
    expect((await pick('b', false)).status).toBe(200);
  });
});
