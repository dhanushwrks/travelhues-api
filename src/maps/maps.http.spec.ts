import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UnauthorizedException, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { StoreService } from '../store/store.service.js';
import { GoogleMapsClient } from './google-maps.client.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-maps-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-token';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; username: string; role: 'tcc' | 'traveler' }> = {
  maya: { id: 'id-maya', username: 'maya', role: 'tcc' },
  noor: { id: 'id-noor', username: 'noor', role: 'tcc' },
  asha: { id: 'id-asha', username: 'asha', role: 'traveler' },
};

const signIn = (required: boolean) => ({
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const user = people[request.header('x-user') ?? ''];
    if (user) request.user = user;
    else if (required) throw new UnauthorizedException();
    return true;
  },
});

describe('own hues and maps over HTTP', () => {
  let app: INestApplication;
  let base = '';
  const google = vi.fn();

  const call = async (who: string, method: string, path: string, body?: unknown, headers = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-user': who, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  const points = [
    { lat: 13.75, lng: 100.5 },
    { lat: 13.74, lng: 100.53 },
  ];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue(signIn(true))
      .overrideGuard(OptionalUserGuard)
      .useValue(signIn(false))
      .overrideProvider(GoogleMapsClient)
      .useValue({ request: google })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');

    await app.get(StoreService).update((draft) => {
      const hue = (id: string, creator: string, createdAt: string, deletedAt?: string) => ({
        id,
        creatorId: `id-${creator}`,
        username: creator,
        displayName: creator,
        avatarUrl: '',
        caption: id,
        videoUrl: `https://cdn.test/${id}.mp4`,
        posterUrl: '',
        country: 'TH',
        createdAt,
        link: null,
        ...(deletedAt ? { deletedAt } : {}),
      });
      draft.glimpses = [
        hue('old', 'maya', '2026-10-01T00:00:00.000Z'),
        hue('theirs', 'noor', '2026-10-02T00:00:00.000Z'),
        hue('new', 'maya', '2026-10-03T00:00:00.000Z'),
        hue('gone', 'maya', '2026-10-04T00:00:00.000Z', '2026-10-05T00:00:00.000Z'),
      ];
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => google.mockReset());

  it('lists only the creator’s own live hues, newest first', async () => {
    const mine = await call('maya', 'GET', '/me/glimpses');
    expect(mine.status).toBe(200);
    expect(mine.body.map((item: { id: string }) => item.id)).toEqual(['new', 'old']);
    expect((await call('asha', 'GET', '/me/glimpses')).status).toBe(403);
    expect((await call('', 'GET', '/me/glimpses')).status).toBe(401);
  });

  it('searches places for signed-in people only', async () => {
    google.mockResolvedValue({
      suggestions: [
        {
          placePrediction: {
            placeId: 'abc123',
            structuredFormat: { mainText: { text: 'Krabi' }, secondaryText: { text: 'Thailand' } },
          },
        },
      ],
    });
    const found = await call('asha', 'GET', '/maps/places?input=kra&countries=th,nope');
    expect(found.body).toEqual([{ id: 'abc123', name: 'Krabi', detail: 'Thailand' }]);
    expect(google.mock.calls[0][2]).toMatchObject({ input: 'kra', includedRegionCodes: ['TH'] });
    expect((await call('', 'GET', '/maps/places?input=kra')).status).toBe(401);
    expect((await call('asha', 'GET', '/maps/places?input=k')).status).toBe(400);
  });

  it('returns a place with its country', async () => {
    google.mockResolvedValue({
      displayName: { text: 'Krabi' },
      location: { latitude: 8.08, longitude: 98.9 },
      addressComponents: [{ types: ['country'], shortText: 'th' }],
    });
    const place = await call('asha', 'GET', '/maps/places/abc123');
    expect(place.body).toEqual({ name: 'Krabi', country: 'TH', lat: 8.08, lng: 98.9 });
    expect((await call('asha', 'GET', '/maps/places/bad%20id')).status).toBe(400);
  });

  it('draws a route for guests and reports time and distance', async () => {
    google.mockResolvedValue({
      routes: [
        {
          duration: '754s',
          distanceMeters: 3200,
          legs: [{ duration: '754s', distanceMeters: 3200 }],
          polyline: { geoJsonLinestring: { coordinates: [[100.5, 13.75], [100.53, 13.74]] } },
        },
      ],
    });
    const route = await call('', 'POST', '/maps/route', { points, mode: 'cab' });
    expect(route.status).toBe(200);
    expect(route.body).toEqual({
      path: points,
      durationSeconds: 754,
      distanceM: 3200,
      legs: [{ durationSeconds: 754, distanceM: 3200 }],
    });
    expect(google.mock.calls[0][2]).toMatchObject({ travelMode: 'DRIVE' });
  });

  it('answers with an empty path when there is no route', async () => {
    google.mockResolvedValue({});
    const route = await call('maya', 'POST', '/maps/route', { points });
    expect(route.body).toEqual({ path: [], durationSeconds: 0, distanceM: 0, legs: [] });
  });

  it('rejects routes it cannot price or draw', async () => {
    const bad = [
      { points: [points[0]] },
      { points, mode: 'flight' },
      { points: [...points, points[0]], mode: 'public' },
      { points: [points[0], { lat: 200, lng: 0 }] },
    ];
    for (const body of bad) {
      expect((await call('maya', 'POST', '/maps/route', body)).status).toBe(400);
    }
    expect(google).not.toHaveBeenCalled();
  });

  it('limits guests by forwarded address', async () => {
    google.mockResolvedValue({});
    const from = (ip: string) => call('', 'POST', '/maps/route', { points }, { 'x-forwarded-for': ip });
    for (let i = 0; i < 20; i++) expect((await from('203.0.113.7')).status).toBe(200);
    expect((await from('203.0.113.7')).status).toBe(429);
    expect((await from('203.0.113.8')).status).toBe(200);
  });
});
