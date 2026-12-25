import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { normalize } from './gemini.client.js';
import { confidentMatch, officialName } from './places-search.js';
import { normalizeReelUrl, ReelsService } from './reels.service.js';
import { SupadataClient } from './supadata.client.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-reels-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-token';
process.env.SUPADATA_API_KEY = 'test-supadata';
process.env.GEMINI_API_KEY = 'test-gemini';
process.env.GOOGLE_MAPS_SERVER_KEY = 'test-maps';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; username: string; displayName: string; email: string; role: 'traveler' }> = {
  tara: { id: '00000000-0000-4000-8000-0000000000b1', username: 'tara', displayName: 'Tara', email: 't@x.test', role: 'traveler' },
  vik: { id: '00000000-0000-4000-8000-0000000000b2', username: 'vik', displayName: 'Vik', email: 'v@x.test', role: 'traveler' },
};

// ---- recorded third-party answers ---------------------------------------------------------

const place = (id: string, name: string, lat: number, lng: number, country = 'TH', city = 'Krabi') => ({
  id,
  displayName: { text: name },
  formattedAddress: `${name}, ${city}, Thailand`,
  location: { latitude: lat, longitude: lng },
  types: ['tourist_attraction'],
  addressComponents: [
    { longText: city, shortText: city, types: ['locality'] },
    { longText: 'Thailand', shortText: country, types: ['country'] },
  ],
  rating: 4.6,
  userRatingCount: 1200,
  googleMapsUri: `https://maps.google.com/?cid=${id}`,
  photos: [{ name: `places/${id}/photos/ref1` }],
});

const placesByQuery: Record<string, unknown[]> = {
  'Krabi, TH': [place('krabi', 'Krabi', 8.08, 98.9)],
  'Railay Beach, Railay': [place('railay', 'Railay Beach', 8.01, 98.84)],
  'Tiger Cave Temple, Krabi Town': [place('tiger', 'Tiger Cave Temple (Wat Tham Suea)', 8.12, 98.92)],
  'Jungle Cafe, Ao Nang': [place('jc1', 'Ao Nang Jungle Bar', 8.03, 98.82), place('jc2', 'Jungle Kitchen', 8.04, 98.83)],
  'Phi Phi Viewpoint, Koh Phi Phi': [place('pp', 'Phi Phi Viewpoint', 7.74, 98.77)],
  'Nowhere Shack, Krabi': [],
  'Seoul, KR': [place('seoul00000000', 'Seoul', 37.56, 126.97, 'KR', 'Seoul')],
  'Gwangjang Market, Seoul, Korea': [place('gwangjang0000', 'Gwangjang Market', 37.57, 126.99, 'KR', 'Seoul')],
};

const geminiOutput = {
  country: 'TH',
  destination: 'Krabi',
  summary: 'Three easy days around Krabi.',
  days: [
    {
      day: 1,
      title: 'Railay and Ao Nang',
      places: [
        { name: 'Railay Beach', category: 'sightseeing', area: 'Railay', quote: 'Day one we hit Railay Beach', atSecond: 2, tip: 'Go before 9am' },
        { name: 'Jungle Cafe', category: 'food', area: 'Ao Nang', quote: 'dinner at Jungle Cafe', atSecond: 9, tip: '' },
      ],
    },
    {
      day: 2,
      title: 'Temples and islands',
      places: [
        { name: 'Tiger Cave Temple', category: 'sightseeing', area: 'Krabi Town', quote: 'climb Tiger Cave Temple', atSecond: 15, tip: '1,260 steps' },
        { name: 'Phi Phi Viewpoint', category: 'sightseeing', area: 'Koh Phi Phi', quote: 'Phi Phi viewpoint at sunset', atSecond: null, tip: '' },
        { name: 'Nowhere Shack', category: 'food', area: 'Krabi', quote: 'nowhere shack', atSecond: null, tip: '' },
      ],
    },
  ],
};

const calls: Record<string, number> = { metadata: 0, transcript: 0, poll: 0, gemini: 0, places: 0 };
let metadataStatus = 200;
/** Which Gemini models have used up their limit. */
let spent = (_model: string) => false;

const realFetch = globalThis.fetch;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (url.startsWith('https://api.supadata.ai/v1/metadata')) {
    calls.metadata += 1;
    if (metadataStatus !== 200) return json(metadataStatus, { error: 'forbidden', message: 'private' });
    return json(200, {
      platform: 'instagram',
      description: '3 days in Krabi 🌴 Day 1 Railay, Day 2 Tiger Cave Temple. Save this!',
      author: { username: 'aarav.wanders' },
      media: { duration: 58, thumbnailUrl: 'https://cdn.example.com/thumb.jpg' },
    });
  }
  if (url.startsWith('https://api.supadata.ai/v1/transcript/')) {
    calls.poll += 1;
    return json(200, {
      status: 'completed',
      lang: 'en',
      content: [
        { text: 'Day one we hit Railay Beach', offset: 2000, duration: 1500 },
        { text: 'then dinner at Jungle Cafe', offset: 9000, duration: 1200 },
        { text: 'next day climb Tiger Cave Temple', offset: 15000, duration: 2000 },
      ],
    });
  }
  if (url.startsWith('https://api.supadata.ai/v1/transcript')) {
    calls.transcript += 1;
    return json(202, { jobId: 'job-1' });
  }
  // The pages' own vectors, made at the start.
  if (url.endsWith(':batchEmbedContents')) return json(503, {});
  if (url.startsWith('https://generativelanguage.googleapis.com/')) {
    calls.gemini += 1;
    if (spent(url)) return json(429, { error: { status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: 'PerDay', quotaValue: '20' }] }] } });
    const body = JSON.parse(String(init?.body));
    expect(body.contents[0].parts[0].text).toContain('Railay Beach');
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    return json(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(geminiOutput) }] } }], usageMetadata: { totalTokenCount: 1800 } });
  }
  if (url === 'https://places.googleapis.com/v1/places:searchText') {
    calls.places += 1;
    const { textQuery } = JSON.parse(String(init?.body));
    return json(200, { places: placesByQuery[textQuery] ?? [] });
  }
  return realFetch(input as RequestInfo, init);
}) as typeof fetch;

describe('saved from reels', () => {
  let app: INestApplication;
  let base = '';
  let reels: ReelsService;

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await realFetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  beforeAll(async () => {
    const guard = (required: boolean) => ({
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        const user = people[request.header('x-user') ?? ''];
        if (user) request.user = user;
        return !required || Boolean(user);
      },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue(guard(true))
      .overrideGuard(OptionalUserGuard)
      .useValue(guard(false))
      .compile();
    app = moduleRef.createNestApplication();
    reels = app.get(ReelsService);
    reels.autoRun = false;
    app.get(SupadataClient).sleep = async () => undefined;
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await app.close();
  });

  it('normalizes reel links', () => {
    expect(normalizeReelUrl('https://www.instagram.com/reel/C9abc_12/?igsh=xyz').urlKey).toBe('instagram:C9abc_12');
    expect(normalizeReelUrl('https://instagram.com/aarav.wanders/reel/C9abc_12').url).toBe('https://www.instagram.com/reel/C9abc_12/');
    expect(normalizeReelUrl('https://youtube.com/shorts/abcDEF12345?si=1').urlKey).toBe('youtube:abcDEF12345');
    expect(normalizeReelUrl('https://youtu.be/abcDEF12345').urlKey).toBe('youtube:abcDEF12345');
    expect(normalizeReelUrl('https://www.tiktok.com/@a/video/7312345678901234567').platform).toBe('tiktok');
    expect(() => normalizeReelUrl('https://example.com/reel/1')).toThrow();
  });

  it('matches names sensibly and cleans Gemini output', () => {
    const match = { name: 'Tiger Cave Temple (Wat Tham Suea)', country: 'TH' } as never;
    expect(confidentMatch('Tiger Cave Temple', match, 'TH')).toBe(true);
    expect(confidentMatch('Jungle Cafe', { name: 'Ao Nang Jungle Bar', country: 'TH' } as never, 'TH')).toBe(false);
    expect(confidentMatch('Tiger Cave Temple', match, 'VN')).toBe(false);
    const pho = { name: 'Wat Phra Chetuphon Wimon Mangkhalaram Rajwaramahawihan', country: 'TH' } as never;
    expect(confidentMatch(officialName('Wat Pho and the reclining Buddha'), pho, 'TH')).toBe(true);
    expect(officialName('Wat Phoem')).toBe('Wat Phoem');
    const cleaned = normalize({ country: 'th', days: [{ day: 0, places: [{ name: 'X', category: 'nonsense' }, { name: '' }] }] });
    expect(cleaned).toMatchObject({ country: 'TH', days: [{ day: 1, places: [{ name: 'X', category: 'sightseeing' }] }] });
  });

  it('reads a reel, finds places by day, and saves them under the user by country', async () => {
    const link = 'https://www.instagram.com/reel/KRABI3D/?igsh=abc';
    const added = await call('tara', 'POST', '/me/reels', { url: link });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ status: 'processing', progress: { stage: 'Waiting to start' }, platform: 'instagram' });

    await reels.drain();
    expect(calls).toMatchObject({ metadata: 1, transcript: 1, poll: 1, gemini: 1 });

    const review = await call('tara', 'GET', `/me/reels/${added.body.id}`);
    expect(review.body).toMatchObject({ status: 'review', country: 'TH', destination: 'Krabi', authorHandle: 'aarav.wanders' });
    expect((await call('tara', 'GET', '/me/notifications')).body.items).toMatchObject([{ kind: 'reel', title: 'Your reel about Krabi is ready', go: `/account/reels/${added.body.id}` }]);
    const [day1, day2] = review.body.days;
    expect(day1.places[0]).toMatchObject({ name: 'Railay Beach', needsChoice: false, match: { placeId: 'railay', photoPath: expect.stringContaining('/places/photo?name=') } });
    expect(day1.places[1]).toMatchObject({ name: 'Jungle Cafe', needsChoice: true, match: null });
    expect(day1.places[1].options).toHaveLength(2);
    expect(day2.places.find((p: any) => p.name === 'Nowhere Shack')).toMatchObject({ notFound: true });

    // Someone else saving the same reel reuses the cached analysis: no new paid calls.
    const placesCalls = calls.places;
    const other = await call('vik', 'POST', '/me/reels', { url: 'https://instagram.com/reel/KRABI3D' });
    expect(other.body.status).toBe('review');
    // It was ready at once: there is nothing to tell.
    expect((await call('vik', 'GET', '/me/notifications')).body.items).toEqual([]);
    expect(calls).toMatchObject({ metadata: 1, gemini: 1, places: placesCalls });

    // Tara picks the right Jungle Cafe and skips the viewpoint.
    const keys = Object.fromEntries([...day1.places, ...day2.places].map((p: any) => [p.name, p.key]));
    expect((await call('tara', 'POST', `/me/reels/${added.body.id}/save`, { places: [{ key: keys['Jungle Cafe'], placeId: 'nope' }] })).status).toBe(400);
    const saved = await call('tara', 'POST', `/me/reels/${added.body.id}/save`, {
      places: [
        { key: keys['Railay Beach'], placeId: 'railay' },
        { key: keys['Jungle Cafe'], placeId: 'jc2' },
        { key: keys['Tiger Cave Temple'], placeId: 'tiger' },
        { key: keys['Phi Phi Viewpoint'], placeId: null },
      ],
    });
    expect(saved.body).toMatchObject({ status: 'saved', added: 3 });

    // Vik accepts the defaults: only confident matches.
    expect((await call('vik', 'POST', `/me/reels/${other.body.id}/save`, {})).body.added).toBe(3);

    expect((await call('tara', 'GET', '/me/saved/countries')).body).toEqual([{ country: 'TH', places: 3, reels: 1 }]);
    const byCountry = await call('tara', 'GET', '/me/saved/reels?country=th');
    expect(byCountry.body[0].days.map((d: any) => [d.day, d.title, d.places.map((p: any) => p.name)])).toEqual([
      [1, 'Railay and Ao Nang', ['Railay Beach', 'Jungle Kitchen']],
      [2, 'Temples and islands', ['Tiger Cave Temple (Wat Tham Suea)']],
    ]);
    const places = await call('tara', 'GET', '/me/saved/places?country=TH');
    expect(places.body).toHaveLength(3);
    expect(places.body[0].userId).toBeUndefined();
    const railay = places.body.find((p: any) => p.googlePlaceId === 'railay');
    expect(railay).toMatchObject({ day: 1, quote: 'Day one we hit Railay Beach', tip: 'Go before 9am', city: 'Krabi' });
    expect((await call('tara', 'PATCH', `/me/saved/places/${railay.id}`, { note: 'Longtail from Ao Nang' })).body.note).toBe('Longtail from Ao Nang');
    expect((await call('vik', 'DELETE', `/me/saved/places/${railay.id}`)).status).toBe(404);

    // Re-adding a reel you already have is free and returns it.
    expect((await call('tara', 'POST', '/me/reels', { url: link })).body.id).toBe(added.body.id);

    // Removing the reel removes its places.
    expect((await call('tara', 'DELETE', `/me/reels/${added.body.id}`)).status).toBe(204);
    expect((await call('tara', 'GET', '/me/saved/countries')).body).toEqual([]);
  });

  it('keeps any place for later, once, and finds it on the map when needed', async () => {
    const card = { name: 'Hotel Skypark', category: 'stay', placeId: 'ChIJ_skypark_1', lat: 37.56, lng: 126.98, address: 'Myeongdong, Seoul', mapsUrl: 'https://maps.google.com/?cid=1', place: 'Seoul', destination: 'South Korea' };
    const before = (await call('vik', 'GET', '/me/saved/places')).body.length;
    const saved = await call('vik', 'POST', '/me/saved/places', card);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ name: 'Hotel Skypark', category: 'stay', city: 'Seoul', country: 'KR', countryName: 'Korea', googlePlaceId: 'ChIJ_skypark_1', savedReelId: null, photoPath: '' });
    expect((await call('vik', 'POST', '/me/saved/places', card)).body.id).toBe(saved.body.id);

    const market = await call('vik', 'POST', '/me/saved/places', { name: 'Gwangjang Market', category: 'food', place: 'Seoul', destination: 'Korea' });
    expect(market.body).toMatchObject({ googlePlaceId: 'gwangjang0000', lat: 37.57, city: 'Seoul' });
    // Known by its name too, when the card has no Google id.
    expect((await call('vik', 'POST', '/me/saved/places', { name: 'gwangjang market', category: 'food', place: 'Seoul', destination: 'Korea' })).body.id).toBe(market.body.id);

    const own = await call('vik', 'POST', '/me/saved/places', { name: 'A bench we like', category: 'sightseeing', lat: 37.5, lng: 127, place: 'Seoul', destination: 'Korea', mapsUrl: 'https://evil.test/' });
    expect(own.body).toMatchObject({ googlePlaceId: '', mapsUrl: '' });
    expect((await call('vik', 'GET', '/me/saved/places')).body).toHaveLength(before + 3);
    expect((await call('tara', 'GET', '/me/saved/places')).body).toHaveLength(0);
    expect((await call('vik', 'DELETE', `/me/saved/places/${own.body.id}`)).status).toBe(204);
  });

  it('keeps a tour under its town, without a made-up spot on the map', async () => {
    const tour = await call('vik', 'POST', '/me/saved/places', { name: 'Kimchi class with lunch', category: 'activity', place: 'Seoul', destination: 'Korea' });
    expect(tour.body).toMatchObject({ name: 'Kimchi class with lunch', city: 'Seoul', country: 'KR', lat: null, lng: null, googlePlaceId: '' });
  });

  it('refuses a place it cannot put on the map, or without a name or kind', async () => {
    const lost = await call('vik', 'POST', '/me/saved/places', { name: 'Zzyzx Nowhere', category: 'food', place: 'Qwxyz', destination: 'Korea' });
    expect(lost.status).toBe(400);
    expect(lost.body.message).toContain('not saved');
    expect((await call('vik', 'POST', '/me/saved/places', { category: 'food' })).status).toBe(400);
    expect((await call('vik', 'POST', '/me/saved/places', { name: 'X', category: 'casino', lat: 1, lng: 1 })).status).toBe(400);
    expect((await call('', 'POST', '/me/saved/places', { name: 'X', category: 'food', lat: 1, lng: 1 })).status).toBeGreaterThan(400);
  });

  it('fails a private reel with a clear message and does not retry', async () => {
    metadataStatus = 403;
    const added = await call('tara', 'POST', '/me/reels', { url: 'https://www.instagram.com/reel/PRIVATE1/' });
    await reels.drain();
    const failed = await call('tara', 'GET', `/me/reels/${added.body.id}`);
    expect(failed.body).toMatchObject({ status: 'failed', error: 'This reel is private or restricted' });
    metadataStatus = 200;
  });

  it('asks the lighter model when the main one has used up its limit', async () => {
    spent = (url) => !url.includes('lite');
    const added = await call('tara', 'POST', '/me/reels', { url: 'https://www.instagram.com/reel/LIMIT1/' });
    await reels.drain();
    spent = () => false;
    expect((await call('tara', 'GET', `/me/reels/${added.body.id}`)).body).toMatchObject({ status: 'review', found: 5 });
  });

  it('can be tried again after every model was busy, without paying to read the reel twice', async () => {
    spent = () => true;
    const url = 'https://www.instagram.com/reel/LIMIT2/';
    const before = calls.metadata;
    const { id } = (await call('tara', 'POST', '/me/reels', { url })).body;
    const source = () => (reels as any).store.find('sources', (row: any) => row.urlKey.endsWith('LIMIT2'));
    for (let i = 0; i < 3; i++) {
      if (i) (reels as any).enqueue(source().id);
      await reels.drain();
    }
    expect(source().attempts).toBe(3);
    expect((await call('tara', 'GET', `/me/reels/${id}`)).body).toMatchObject({ status: 'failed', canRetry: true, error: expect.stringContaining('Niya is busy right now') });

    spent = () => false;
    expect((await call('tara', 'POST', '/me/reels', { url })).body.status).toBe('processing');
    await reels.drain();
    expect((await call('tara', 'GET', `/me/reels/${id}`)).body).toMatchObject({ status: 'review', found: 5 });
    expect(calls.metadata - before).toBe(1);
  }, 20_000);

  it('keeps every shared reel, even when its places cannot be looked for', async () => {
    const add = (who: string, id: string) => call(who, 'POST', '/me/reels', { url: `https://www.instagram.com/reel/${id}/` });
    const key = process.env.SUPADATA_API_KEY;
    delete process.env.SUPADATA_API_KEY;
    const kept = await add('vik', 'KEPT1');
    process.env.SUPADATA_API_KEY = key;
    expect(kept.status).toBe(201);
    expect(kept.body).toMatchObject({ status: 'failed', canRetry: true, found: 0, error: expect.stringContaining('not switched on') });
    // Sharing it again once it can be read finds the places.
    expect((await add('vik', 'KEPT1')).body.status).toBe('processing');
    await reels.drain();
    expect((await call('vik', 'GET', `/me/reels/${kept.body.id}`)).body).toMatchObject({ status: 'review', found: 5, kept: 0 });

    // Past the day's limit the link is still kept, and costs nothing.
    for (let i = 0; i < 12; i++) expect((await add('vik', `MANY${i}`)).status).toBe(201);
    const list = (await call('vik', 'GET', '/me/reels')).body as any[];
    expect(list.filter((row) => row.error?.includes('Try this one again tomorrow')).length).toBeGreaterThanOrEqual(2);
    expect((await call('vik', 'POST', '/me/reels', { url: list.find((row) => row.error?.includes('tomorrow')).url })).body.status).toBe('failed');
    await reels.drain();
  });

  it('rejects links that are not reels', async () => {
    expect((await call('tara', 'POST', '/me/reels', { url: 'https://example.com/x' })).status).toBe(400);
    expect((await call('', 'POST', '/me/reels', { url: 'https://www.instagram.com/reel/A1/' })).status).toBe(403);
  });
});
