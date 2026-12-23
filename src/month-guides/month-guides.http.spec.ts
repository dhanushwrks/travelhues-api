import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminGuard } from '../admin/admin.guard.js';
import { AppModule } from '../app.module.js';
import { PlaceContent } from '../places/place-content.js';
import { PlannerStore } from '../planner/planner.store.js';
import { GeminiClient, GeminiError } from '../reels/gemini.client.js';
import { guidePlaces } from './places.js';
import { MonthGuidesService } from './month-guides.service.js';
import { GuideSources, type WikiPage } from './sources.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-guides-')), 'store.json');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'MONTH_GUIDES']) delete process.env[key];

const text = (lat: number, lng: number) => `==Understand==
A calm town of temples and beaches. Shoes come off before you step into a temple. Shops close early on holy days and alcohol is not sold.
Cover your shoulders and knees at every royal building.
==Get around==
Shared trucks run along the main road all day and are easy to find. Bicycles can be rented near the old gate for the day. ${'The old town is small and flat. '.repeat(10)}
==See==
${[1, 2, 3, 4, 5].map((n) => `{{see | name=Sight ${n} | lat=${lat + n / 100} | long=${lng} | content=Nice.}}`).join('\n')}
==Eat==
The night market sells grilled fish and mango with sticky rice. Boat noodles are served in very small bowls by the canal.
==Stay safe==
A friendly stranger tells you the palace is closed and takes you to a gem shop. Strong currents pull swimmers out at the west beach. Motorbike accidents are common on the wet hill road.`;
const line = (title: string, quote: string) => ({ title, text: `${title}, in our own words.`, source: 'place', quote });
const answer = {
  summary: 'A calm town of temples and beaches.',
  why: [],
  know: [line('Shoes off', 'Shoes come off before you step into a temple'), line('Holy days', 'Shops close early on holy days and alcohol is not sold'), line('Cover up', 'Cover your shoulders and knees at every royal building')],
  ease: { level: 'Easy', text: 'Shared trucks run all day.', source: 'place', quote: 'Shared trucks run along the main road all day' },
  arriving: [],
  around: [{ mode: 'Shared taxi', when: 'All day', ...line('Shared trucks', 'Shared trucks run along the main road all day') }, { mode: 'Bicycle', when: '', ...line('Bicycles', 'Bicycles can be rented near the old gate') }],
  festivals: [],
  food: [line('Night market', 'The night market sells grilled fish and mango'), line('Boat noodles', 'Boat noodles are served in very small bowls')],
  scams: [line('The closed palace', 'A friendly stranger tells you the palace is closed'), line('Made up trick', 'this sentence is nowhere in the source at all')],
  safety: [line('Currents', 'Strong currents pull swimmers out at the west beach'), line('Hill road', 'Motorbike accidents are common on the wet hill road')],
};

describe('best places of the coming month', () => {
  let app: INestApplication;
  let base = '';
  let guides: MonthGuidesService;
  let store: PlannerStore;
  let revision = 1;
  let asked = 0;
  let ai: () => Promise<{ value: unknown; tokens: number; model: string }>;

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const list = async () => (await call('GET', '/planner/month-guides')).body;

  const sources = {
    pages: async (titles: string[]) =>
      new Map(
        titles.map((title): [string, WikiPage] => {
          const place = guidePlaces.find((row) => row.page === title);
          return [title, { title, revision, item: 'Q1', text: text(place?.lat ?? 0, place?.lng ?? 0) }];
        }),
      ),
    entities: async () => new Map([['Q1', { article: 'Somewhere', lat: null, lng: null }]]),
    reads: async (articles: string[]) => new Map(articles.map((title) => [title, { now: 5000, before: 4000 }])),
    climate: async (lat: number) => ({ rain: Array(12).fill(1 + Math.abs(lat) / 100), high: Array(12).fill(30), low: Array(12).fill(22) }),
    advice: async () => null,
    holidays: async () => [],
    thaiFestivals: async () => null,
  };

  beforeAll(async () => {
    const gemini = {
      configured: () => true,
      generate: async () => {
        asked += 1;
        return ai();
      },
    };
    ai = async () => ({ value: answer, tokens: 1, model: 'test' });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      // Nothing researched: every month is written by the weekly run.
      .overrideProvider(PlaceContent)
      .useValue({ places: new Map(), countries: new Map(), states: new Map(), dishes: {}, months: {}, climate: {} })
      .overrideProvider(GuideSources)
      .useValue(sources)
      .overrideProvider(GeminiClient)
      .useValue(gemini)
      .overrideGuard(AdminGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    guides = app.get(MonthGuidesService);
    store = app.get(PlannerStore);
  });
  afterAll(() => app.close());

  it('has nothing to show before the first run', async () => {
    expect((await list()).guides).toEqual([]);
  });

  it('goes on where it stopped when the AI is busy', async () => {
    let left = 2;
    ai = async () => {
      if (left-- < 1) throw new GeminiError('Gemini is not available right now', true);
      return { value: answer, tokens: 1, model: 'test' };
    };
    await guides.work();
    expect((await list()).guides).toHaveLength(2);
    const desk = (await call('GET', '/admin/month-guides')).body;
    expect(desk).toMatchObject({ running: false, problem: 'Gemini is not available right now' });
    expect(desk.guides).toHaveLength(12);

    ai = async () => ({ value: answer, tokens: 1, model: 'test' });
    asked = 0;
    await guides.work();
    expect(asked).toBe(10);
    expect((await list()).guides).toHaveLength(12);
  });

  it('serves a guide with only proven lines, each with its source', async () => {
    const { guides: cards, name } = await list();
    const { status, body } = await call('GET', `/planner/month-guides/${cards[0].id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ place: cards[0].place, name, summary: answer.summary, ease: { level: 'Easy' }, growth: 25 });
    expect(body.scams.map((row: any) => row.title)).toEqual(['The closed palace']);
    expect(body.scams[0].source.url).toMatch(/^https:\/\/en\.wikivoyage\.org\/wiki\//);
    expect(body.points).toHaveLength(5);
    expect(body.climate.rain).toHaveLength(12);
  });

  it('does nothing until the week is over, then only asks the AI when a source changed', async () => {
    asked = 0;
    await guides.work();
    expect(asked).toBe(0);
    const age = async () => store.put('monthGuides', store.all('monthGuides').map((row) => ({ ...row, chosenAt: new Date(Date.now() - 8 * 86_400_000).toISOString() })));
    await age();
    await guides.work();
    expect(asked).toBe(0);
    revision = 2;
    await age();
    await guides.work();
    expect(asked).toBe(12);
  });

  it('keeps what an admin took off hidden, also after a new run', async () => {
    const id = (await list()).guides[0].id;
    expect((await call('PATCH', `/admin/month-guides/${id}`, { status: 'gone' })).status).toBe(400);
    expect((await call('PATCH', `/admin/month-guides/${id}`, { status: 'hidden' })).status).toBe(200);
    expect((await call('GET', `/planner/month-guides/${id}`)).status).toBe(404);
    expect((await call('POST', '/admin/month-guides/run')).status).toBe(202);
    await guides.work();
    expect((await list()).guides.map((row: any) => row.id)).not.toContain(id);
    await call('PATCH', `/admin/month-guides/${id}`, { status: 'live' });
    expect((await list()).guides[0].id).toBe(id);
  });

  it('goes past a place whose article does not load', async () => {
    const [first] = (await list()).guides;
    const pages = sources.pages;
    const page = guidePlaces.find((row) => row.name === first.place)!.page;
    await store.put('monthGuides', store.all('monthGuides').map((row) => ({ ...row, writtenAt: null })));
    sources.pages = async (titles: string[]) => new Map([...(await pages(titles))].filter(([title]) => title !== page));
    await guides.work();
    sources.pages = pages;
    const desk = (await call('GET', '/admin/month-guides')).body;
    expect(desk.problem).toContain(first.place);
    expect(desk.guides.filter((row: any) => !row.writtenAt)).toHaveLength(1);
    await guides.work();
    expect((await call('GET', '/admin/month-guides')).body.problem).toBe('');
  });

  it('holds a thin new guide for a person, but never swaps a good one for it', async () => {
    revision = 3;
    ai = async () => ({ value: { ...answer, know: [], around: [] }, tokens: 1, model: 'test' });
    const [first] = store.all('monthGuides');
    await store.put('monthGuides', { ...first, status: 'writing', data: null, writtenAt: null });
    await guides.work(true);
    const rows = (await call('GET', '/admin/month-guides')).body.guides;
    expect(rows.find((row: any) => row.id === first.id).status).toBe('review');
    expect(rows.filter((row: any) => row.status === 'live')).toHaveLength(11);
    expect(rows.find((row: any) => row.status === 'live').data.around).toHaveLength(2);
  });
});
