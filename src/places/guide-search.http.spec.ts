import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { ControlsService } from '../controls/controls.service.js';
import { PlannerStore } from '../planner/planner.store.js';
import type { TripTemplate } from '../planner/planner.types.js';
import { GeminiClient, GeminiError } from '../reels/gemini.client.js';
import { StoreService } from '../store/store.service.js';
import { GuideSearch } from './guide-search.js';

const folder = mkdtempSync(join(tmpdir(), 'th-search-'));
process.env.STORE_PATH = join(folder, 'store.json');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'MONTH_GUIDES']) delete process.env[key];

/** Three subjects instead of a model: beaches, snow, and what is behind the price. */
const subjects = [/beach|sea\b/i, /snow|ski/i, /smuggler/i];
class FakeGemini {
  on = true;
  down = false;
  model = 'fake-1';
  asked: { texts: string[]; as: string }[] = [];
  configured = () => this.on;
  embedModel = () => this.model;
  embed = async (rows: { title?: string; text: string }[], as: string) => {
    if (this.down) throw new GeminiError('Gemini is not available right now', true);
    this.asked.push({ texts: rows.map((row) => row.text), as });
    return rows.map(({ title = '', text }) => {
      const v = subjects.map((at) => Number(at.test(`${title} ${text}`)));
      // Words about nothing are far from everything.
      const rest = as === 'query' ? [0.1, 0] : [0, 0.1];
      const size = Math.hypot(...v, 0.1);
      return new Float32Array([...v, ...rest].map((x) => x / size));
    });
  };
}
const nila = '00000000-0000-4000-8000-0000000000a1';
const trip = (id: string, over: Partial<TripTemplate> = {}): TripTemplate => ({
  id, creatorId: nila, slug: id, title: `Trip ${id}`, country: 'Thailand', places: ['Krabi'], cover: 'dunes', mood: 'Beaches', who: 'Couple', styles: ['Slow'], pricePaise: 0, freeDays: 1, stops: [],
  dayPlan: [], reels: [], addOns: [], status: 'live', views: 0, buyers: 0, rating: null, saves: 0, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...over,
});

describe('search by meaning', () => {
  let app: INestApplication;
  let base = '';
  const gemini = new FakeGemini();
  const find = async (q: string) => {
    const response = await fetch(`${base}/planner/guide/search?q=${encodeURIComponent(q)}`);
    return { status: response.status, body: (await response.json()) as { by: string; results: { kind: string; item: Record<string, any> }[] } };
  };
  const start = async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(GeminiClient).useValue(gemini).compile();
    app = module.createNestApplication();
    app.get(GuideSearch, { strict: false }).pauseMs = 0;
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    await app.get(GuideSearch, { strict: false }).sync();
  };

  beforeAll(start);
  afterAll(() => app.close());

  it('gives the pages that fit, each as its own list gives it', async () => {
    const { status, body } = await find('somewhere with snow');
    expect(status).toBe(200);
    expect(body.by).toBe('meaning');
    expect(body.results.length).toBeGreaterThan(2);
    expect(body.results.length).toBeLessThanOrEqual(12);
    expect(gemini.asked.at(-1)).toEqual({ texts: ['somewhere with snow'], as: 'query' });
    const all = (await (await fetch(`${base}/planner/guide/india/places`)).json()) as { places: { name: string }[] };
    const sight = body.results.find((row) => row.kind === 'sight')!;
    expect(all.places).toContainEqual(sight.item);
  });

  it('asks the model once for the same words, and never for nothing', async () => {
    const before = gemini.asked.length;
    await find('Somewhere  with SNOW ');
    await find('');
    await find('ab');
    expect(gemini.asked.length).toBe(before);
    expect((await find('ab')).body.results).toEqual([]);
    expect((await find('zzzz')).body.results).toEqual([]);
  });

  it('keeps the vectors in a file and only makes the new ones', async () => {
    const saved = JSON.parse(readFileSync(join(folder, 'guide-vectors.json'), 'utf8')) as { model: string; vectors: object };
    expect(saved.model).toBe('fake-1');
    expect(Object.keys(saved.vectors).length).toBeGreaterThan(300);
    await app.close();
    gemini.asked = [];
    await start();
    expect(gemini.asked).toEqual([]);
    await app.close();
    gemini.model = 'fake-2';
    await start();
    expect(gemini.asked.flatMap((row) => row.texts).length).toBe(Object.keys(saved.vectors).length);
  });

  it('finds live trips by their open days only', async () => {
    const day = (title: string) => ({ title, sub: '', place: 'Krabi', stay: '', items: [{ kind: 'Food', name: 'Lunch', sub: '' }] });
    await app.get(StoreService, { strict: false }).updateCommunity((data) => void data.profiles.push({ id: nila, username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc', bio: '', country: 'IN', avatarUrl: '', socials: {}, disabled: false } as never));
    const store = app.get(PlannerStore, { strict: false });
    await store.put('templates', trip('sea', { dayPlan: [day('A day by the sea')] as TripTemplate['dayPlan'] }));
    await store.put('templates', trip('paid', { mood: 'Food', pricePaise: 50_000, dayPlan: [day('Market'), day('Smuggler cove')] as TripTemplate['dayPlan'] }));
    await store.put('templates', trip('hidden', { title: 'Smuggler draft', status: 'draft' }));
    gemini.asked = [];
    const search = app.get(GuideSearch, { strict: false });
    await search.sync();
    const sent = gemini.asked.flatMap((row) => row.texts).join('\n');
    expect(sent).toContain('A day by the sea');
    expect(sent).not.toMatch(/smuggler/i);
    expect((await find('a smuggler')).body.results).toEqual([]);
  });

  it('goes on with the words themselves when the AI is off, paused or down', async () => {
    gemini.down = true;
    const down = (await find('tea gardens')).body;
    expect(down.by).toBe('words');
    expect(down.results.map((row) => row.item.name ?? row.item.place)).toContain('Munnar');
    gemini.down = false;
    const controls = app.get(ControlsService, { strict: false });
    const spy = vi.spyOn(controls, 'all', 'get').mockReturnValue({ ...controls.all, ai: { memberAsks: 1, guestAsks: 1, memberGuides: 1, guestGuides: 1, paused: true } });
    expect((await find('snow')).body.by).toBe('words');
    spy.mockRestore();
    expect((await find('snow')).body.by).toBe('meaning');
    gemini.on = false;
    expect((await find('snow')).body.by).toBe('words');
    gemini.on = true;
  });

  it('has a limit a minute', async () => {
    const all = await Promise.all(Array.from({ length: 35 }, () => find('snow')));
    expect(all.some((row) => row.status === 429)).toBe(true);
  });
});
