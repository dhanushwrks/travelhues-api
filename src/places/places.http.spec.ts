import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminGuard } from '../admin/admin.guard.js';
import { AppModule } from '../app.module.js';
import { comingMonth, monthAfter } from '../month-guides/choose.js';
import { MonthGuidesService } from '../month-guides/month-guides.service.js';
import { GuideSources } from '../month-guides/sources.js';
import { GeminiClient } from '../reels/gemini.client.js';
import { islands } from '../month-guides/places.js';
import { areaNamed } from '../planner/planner.areas.js';
import { pageOf } from './plannable.js';
import { PlaceContent, type CountryFile, type PlaceFile } from './place-content.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-places-')), 'store.json');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'MONTH_GUIDES', 'GETYOURGUIDE_PARTNER_ID']) delete process.env[key];

const blog = 'https://blog.test/hanoi';
const line = (title: string) => ({ title, text: `${title}, in our own words.`, source: blog });
const country: CountryFile = {
  id: 'vietnam',
  land: 'Vietnam',
  checkedOn: '2026-12-23',
  tagline: 'Limestone bays, lantern towns and very good noodles',
  intro: 'A long country with three kinds of weather.',
  days: { from: 8, to: 12, text: 'North, middle and south.', source: blog },
  best: { months: [2, 3, 4], text: 'Dry in most of the country.', source: blog },
  areas: [{ name: 'The north', text: 'Hills and bays.', goodFor: 'Cool weather', source: blog }],
  food: [{ name: 'Pho', text: 'Noodle soup.', veg: false, source: blog }],
  around: [{ ...line('Night trains'), mode: 'Train', when: 'Every evening' }],
  know: [line('Shoes off')],
  tips: [line('Carry cash')],
  sources: [{ label: 'A blog: Hanoi', url: blog }],
};
const m = Number(comingMonth(new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)).slice(5));
const next = (m % 12) + 1;
const place: PlaceFile = {
  ...country,
  id: 'hanoi',
  place: 'Hanoi',
  sights: [
    { name: 'Hoan Kiem Lake', text: 'A calm lake in the old centre.', area: 'Old Quarter', wiki: 'Hoan Kiem Lake', ahead: false, source: blog, lat: 21.0287, lng: 105.8524 },
    { name: 'Train Street', text: 'Houses beside the rails.', area: 'Old Quarter', wiki: '', ahead: false, source: blog },
  ],
  eatAt: [{ name: 'Dong Xuan market', text: 'Go for noodles.', source: blog }],
  activities: [
    { name: 'Street food walk', text: 'Taste a few stalls with a guide.', takes: '3 hours', ahead: true, links: [{ partner: 'GetYourGuide', url: 'https://www.getyourguide.com/hanoi-l205/street-food-t123/' }], source: blog },
    { name: 'Water puppets', text: 'A show on water.', takes: '1 hour', ahead: false, links: [], source: blog },
  ],
  arriving: [{ ...line('Airport bus'), mode: 'Bus', when: '' }],
  ease: { level: 'Easy', text: 'Walk or take a ride app.', source: blog },
  scams: [line('The shoe repair')],
  safety: [line('Crossing the road')],
  months: { [m]: { why: [line('Cool and dry')], festivals: [{ ...line('Lunar new year'), when: 'One day' }] }, [next]: { why: [line('Still dry')], festivals: [] } },
};

describe('the page for a place of a trip', () => {
  it.each([
    ['Bangkok', 'Thailand', 'place', 'bangkok'],
    ['Ubud', 'Indonesia', 'place', 'bali'],
    ['Seminyak', 'Bali', 'place', 'bali'],
    ['Bali', 'Indonesia', 'place', 'bali'],
    ['Gili Trawangan', 'Indonesia', 'place', 'lombok'],
    ['Yogyakarta', 'Indonesia', 'place', 'yogyakarta'],
    ['Kanazawa', 'Japan', 'country', 'japan'],
  ])('of %s in %s is the %s %s', (place, land, kind, id) => {
    expect(pageOf(place, land)).toMatchObject({ kind, id });
  });

  it('is none where we have nothing, and every part of an island can be picked', () => {
    expect(pageOf('Lisbon', 'Portugal')).toBeNull();
    expect(pageOf('Kovalam', 'Kerala')).toBeNull();
    for (const island of islands) for (const part of island.parts) expect(areaNamed(part, island.land)?.name).toBe(part);
  });
});

describe('pages about places and countries', () => {
  let app: INestApplication;
  let base = '';
  let prompt = '';
  let up = true;
  const coming = comingMonth(new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10));
  const year = (n: number) => Array(12).fill(n);

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };

  beforeAll(async () => {
    const text = '==See==\n{{see | name=Old gate | lat=21.03 | long=105.85 | wikidata=Q2 | content=Nice.}}\n==Eat==\n{{eat | name=Noodle corner | lat=21.031 | long=105.851 | content=Nice.}}';
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PlaceContent)
      .useValue({ places: new Map([['hanoi', place]]), countries: new Map([['vietnam', country]]), states: new Map(), dishes: {}, months: { [coming]: ['hanoi'], [monthAfter(coming)]: ['hanoi', 'nowhere'] }, climate: { hanoi: { rain: [...year(1).slice(0, 6), ...year(9).slice(0, 6)], high: year(25), low: year(18) } } })
      .overrideProvider(GuideSources)
      .useValue({
        pages: async (titles: string[]) => new Map(titles.map((title) => [title, { title, revision: 1, item: 'Q1', text }])),
        entities: async (ids: string[]) => new Map(ids.map((id) => [id, { article: 'Old gate', lat: null, lng: null }])),
        reads: async (articles: string[]) => new Map(articles.map((title) => [title, { now: 5000, before: 4000 }])),
      })
      .overrideProvider(GeminiClient)
      .useValue({
        configured: () => true,
        generate: async (ask: any) => {
          prompt = ask.parts[0].text;
          if (!up) throw new Error('busy');
          return { value: { answer: 'Try the noodle soup.' }, tokens: 1, model: 'test' };
        },
      })
      .overrideGuard(AdminGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterAll(() => app.close());

  it('gives a place with every line and the name of its source', async () => {
    const { status, body } = await call('GET', '/planner/guide/places/hanoi');
    expect(status).toBe(200);
    expect(body).toMatchObject({ place: 'Hanoi', country: 'Vietnam', countryId: 'vietnam', full: true, tagline: place.tagline, ease: { level: 'Easy' }, best: 'January to June' });
    expect(body.sights[0]).toMatchObject({ lat: 21.0287, source: { label: 'A blog: Hanoi', url: blog } });
    expect(body.sights[1].lat).toBeNull();
    expect(body.seasons.map((row: any) => row.month).sort((a: number, b: number) => a - b)).toEqual([m, next].sort((a, b) => a - b));
  });

  it('sends a tap on an activity to the page of that tour, and others to a search', async () => {
    const { body } = await call('GET', '/planner/guide/places/hanoi');
    const [walk, puppets] = body.activities;
    expect(walk.partners[0]).toMatchObject({ partner: 'GetYourGuide', affiliate: false, go: { tour: 'hanoi-l205/street-food-t123/' } });
    expect(walk.partners.map((row: any) => row.partner).sort()).toEqual(['GetYourGuide', 'Klook', 'Viator']);
    expect(puppets.partners.every((row: any) => !row.go.tour)).toBe(true);
    expect((await call('POST', '/bookings/redirect', { ...walk.partners[0].go, surface: 'place' })).body.url).toBe('https://www.getyourguide.com/hanoi-l205/street-food-t123/');
    // Never anywhere but one of their tour pages.
    expect((await call('POST', '/bookings/redirect', { ...walk.partners[0].go, tour: '//evil.test/x' })).body.url).toBe('https://www.getyourguide.com/hanoi-l205/');
  });

  it('gives a country with its best months and its places, those with a full page first', async () => {
    const { body } = await call('GET', '/planner/guide/countries/vietnam');
    expect(body).toMatchObject({ country: 'Vietnam', best: 'February to April', budget: { levels: [{ level: 'Budget' }, {}, {}] } });
    expect(body.places[0]).toMatchObject({ id: 'hanoi', full: true });
    expect(body.places.length).toBeGreaterThan(5);
    expect((await call('GET', '/planner/guide/countries/atlantis')).status).toBe(404);
  });

  it('has a short page for a place we have not looked into', async () => {
    const { status, body } = await call('GET', '/planner/guide/places/kyoto');
    expect(status).toBe(200);
    expect(body).toMatchObject({ place: 'Kyoto', full: false, sights: [], activities: [], countryId: '' });
    expect((await call('GET', '/planner/guide/places/atlantis')).status).toBe(404);
    // Sapa has no file here, so what holds in all of Vietnam stands in, with its sources.
    const { body: sapa } = await call('GET', '/planner/guide/places/sapa');
    expect(sapa).toMatchObject({ full: false, within: null, wide: { name: 'Vietnam', parts: ['food', 'around', 'know', 'tips'] }, checkedOn: country.checkedOn, sources: [{ url: blog }] });
    expect(sapa.know[0]).toMatchObject({ title: 'Shoes off', source: { label: 'A blog: Hanoi', url: blog } });
    // Places people plan that the weekly guides leave out, countries without a guide among them.
    expect((await call('GET', '/planner/guide/places/ha-long-bay')).body).toMatchObject({ place: 'Ha Long Bay', tagline: 'Overnight cruise', cover: 'halong' });
    expect((await call('GET', '/planner/guide/places/maafushi')).body).toMatchObject({ country: 'Maldives', full: false, wide: null });
    expect((await call('GET', '/planner/guide/places/ubud')).body.within).toEqual({ id: 'bali', name: 'Bali' });
    const { body: all } = await call('GET', '/planner/guide/places');
    expect(all.countries).toEqual([expect.objectContaining({ id: 'vietnam', name: 'Vietnam' })]);
    expect(all.places.filter((row: any) => row.full)).toHaveLength(1);
  });

  it('shows the researched months at once, and only looks up what is trending', async () => {
    const { body } = await call('GET', '/planner/month-guides');
    expect(body.month).toBe(coming);
    expect(body.months.map((row: any) => [row.month, row.guides.length])).toEqual([[coming, 1], [monthAfter(coming), 1]]);
    const id = body.guides[0].id;
    expect(body.guides[0].page).toBe('hanoi');
    const before = (await call('GET', `/planner/month-guides/${id}`)).body;
    expect(before).toMatchObject({ summary: place.intro, trending: [], why: [{ title: 'Cool and dry' }], festivals: [{ when: 'One day' }] });
    expect(before.points).toEqual([expect.objectContaining({ name: 'Hoan Kiem Lake', kind: 'see' })]);

    await app.get(MonthGuidesService).work();
    const after = (await call('GET', `/planner/month-guides/${id}`)).body;
    expect(after.trending).toEqual([expect.objectContaining({ name: 'Old gate', growth: 25 })]);
    expect(after.points.map((row: any) => row.name)).toEqual(['Hoan Kiem Lake', 'Noodle corner']);
    expect(after.why).toEqual(before.why);
    expect((await call('GET', '/planner/guide/places/hanoi')).body.trending).toHaveLength(1);

    await call('PATCH', `/admin/month-guides/${id}`, { status: 'hidden' });
    expect((await call('GET', `/planner/month-guides/${id}`)).status).toBe(404);
    await app.get(MonthGuidesService).work(true);
    expect((await call('GET', '/planner/month-guides')).body.months.map((row: any) => row.month)).toEqual([monthAfter(coming)]);
  });

  it('lets Niya answer from the page, and says so when it cannot', async () => {
    const { status, body } = await call('POST', '/planner/guide/places/hanoi/ask', { message: 'What should I eat?' });
    expect(status).toBe(200);
    expect(body).toEqual({ source: 'ai', answer: 'Try the noodle soup.' });
    expect(prompt).toContain('Noodle soup.');
    expect(prompt).not.toContain('https://');
    expect((await call('POST', '/planner/guide/countries/vietnam/ask', { message: 'When?' })).body.source).toBe('ai');
    expect((await call('POST', '/planner/guide/places/hanoi/ask', { message: '' })).status).toBe(400);
    up = false;
    expect((await call('POST', '/planner/guide/places/hanoi/ask', { message: 'And now?' })).body.source).toBe('builtin');
  });
});
