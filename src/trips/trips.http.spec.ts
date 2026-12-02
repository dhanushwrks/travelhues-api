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

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-http-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-token';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; username: string; displayName: string; email: string; role: 'traveler' }> =
  Object.fromEntries(
    ['asha', 'ben', 'cara', 'eli'].map((name) => [
      name,
      { id: `id-${name}`, username: name, displayName: name.toUpperCase(), email: `${name}@x.test`, role: 'traveler' as const },
    ]),
  );

const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64')}`;

describe('trips over HTTP', () => {
  let app: INestApplication;
  let base = '';

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-user': who },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const request = context.switchToHttp().getRequest();
          const user = people[request.header('x-user') ?? ''];
          if (!user) return false;
          request.user = user;
          return true;
        },
      })
      .overrideGuard(OptionalUserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const request = context.switchToHttp().getRequest();
          const user = people[request.header('x-user') ?? ''];
          if (user) request.user = user;
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = await app.getUrl();
    base = base.replace('[::1]', 'localhost');

    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) {
        draft.profiles.push({ ...person, avatarUrl: '', disabled: false, deletedAt: null } as unknown as Profile);
      }
      draft.stories.push({
        slug: 'goa-trip',
        title: 'Goa',
        summary: 'Beach week',
        coverUrl: 'https://example.com/c.jpg',
        ownerId: people.asha.id,
        destination: { name: 'Goa', country: 'TH', lat: 15.3, lng: 74 },
        creator: { username: 'asha', displayName: 'ASHA', bio: '', avatarUrl: '' },
        spots: [],
        itineraries: [{ slug: 'day-plan', title: 'Day plan', summary: 's', coverUrl: 'https://example.com/c.jpg', days: [] }],
        blogs: [],
      });
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('runs the whole flow', async () => {
    // Travellers
    expect((await call('eli', 'GET', '/trips/goa-trip')).status).toBe(403);
    const added = await call('asha', 'POST', '/trips/goa-trip/members', { username: 'ben', role: 'editor' });
    expect(added.status).toBe(201);
    expect((await call('asha', 'POST', '/trips/goa-trip/members', { username: 'cara', role: 'viewer' })).status).toBe(201);
    expect((await call('asha', 'POST', '/trips/goa-trip/members', { username: 'eli' })).status).toBe(409);
    expect((await call('ben', 'POST', '/trips/goa-trip/members', { username: 'eli' })).status).toBe(403);
    const trip = await call('cara', 'GET', '/trips/goa-trip');
    expect(trip.body).toMatchObject({ myRole: 'viewer', canEdit: false, canInvite: false });

    // The trip list now includes it for the friends
    const mine = await call('ben', 'GET', '/me/stories');
    expect(mine.body.map((story: { slug: string }) => story.slug)).toEqual(['goa-trip']);
    expect(mine.body[0].collab).toMatchObject({ role: 'editor', members: 3 });
    expect((await call('eli', 'GET', '/me/stories')).body).toEqual([]);

    // A private trip opens for its members only
    for (const who of ['asha', 'ben', 'cara']) {
      expect((await call(who, 'GET', '/stories/goa-trip/itineraries/day-plan')).status).toBe(200);
    }
    expect((await call('eli', 'GET', '/stories/goa-trip/itineraries/day-plan')).status).toBe(404);
    expect((await fetch(`${base}/stories/goa-trip`)).status).toBe(404);

    // Editors can change the trip, viewers cannot, nobody but the owner archives it
    const edit = {
      title: 'Goa 2026',
      summary: 'Beach week',
      coverUrl: 'https://example.com/c.jpg',
      destination: { name: 'Goa', country: 'TH', lat: 15.3, lng: 74 },
    };
    expect((await call('ben', 'PUT', '/stories/goa-trip', edit)).status).toBe(200);
    expect((await call('cara', 'PUT', '/stories/goa-trip', edit)).status).toBe(403);
    expect((await call('eli', 'PUT', '/stories/goa-trip', edit)).status).toBe(403);
    expect((await call('ben', 'POST', '/stories/goa-trip/archive', {})).status).toBe(403);
    expect((await call('asha', 'GET', '/me/stories')).body[0].title).toBe('Goa 2026');

    // Reservations with an attachment
    const stay = await call('ben', 'POST', '/trips/goa-trip/reservations', {
      kind: 'stay',
      title: 'Beach hut',
      startAt: '2026-12-20',
      endAt: '2026-12-24',
      costInr: 12000,
    });
    expect(stay.status).toBe(201);
    expect((await call('cara', 'POST', '/trips/goa-trip/reservations', { kind: 'stay', title: 'No' })).status).toBe(403);
    const file = await call('ben', 'POST', `/trips/goa-trip/reservations/${stay.body.id}/attachments`, {
      fileName: 'voucher.png',
      dataUrl: png,
    });
    expect(file.status).toBe(201);
    const list = await call('cara', 'GET', '/trips/goa-trip/reservations');
    expect(list.body[0].attachments[0]).toMatchObject({ fileName: 'voucher.png', mimeType: 'image/png' });

    const link = await call('cara', 'GET', `/trips/goa-trip/attachments/${file.body.id}/link`);
    const download = await fetch(`${base}${link.body.url}`);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('image/png');
    expect(download.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
    );
    expect((await fetch(`${base}/trip-files/${file.body.id}?exp=9999999999&sig=wrong`)).status).toBe(404);
    expect((await call('ben', 'DELETE', `/trips/goa-trip/reservations/${stay.body.id}/attachments/${file.body.id}`)).status).toBe(204);

    // Expenses
    const dinner = await call('cara', 'POST', '/trips/goa-trip/expenses', {
      title: 'Dinner',
      amountInr: 1200,
      splitMode: 'quantity',
      shares: [
        { userId: people.asha.id, value: 1 },
        { userId: people.ben.id, value: 1 },
        { userId: people.cara.id, value: 2 },
      ],
    });
    expect(dinner.status).toBe(201);
    expect(dinner.body.balances.find((b: { userId: string }) => b.userId === people.cara.id).netInr).toBe(600);
    expect((await call('eli', 'POST', '/trips/goa-trip/expenses', { title: 'x', amountInr: 5 })).status).toBe(403);
    const bad = await call('ben', 'POST', '/trips/goa-trip/expenses', { title: 'x', amountInr: 100, splitMode: 'percent', shares: [{ userId: people.ben.id, value: 10 }] });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/100%/);

    // Leaving is blocked while they are in the books
    expect((await call('cara', 'DELETE', `/trips/goa-trip/members/${people.cara.id}`)).status).toBe(409);
    await call('cara', 'DELETE', `/trips/goa-trip/expenses/${dinner.body.expenses[0].id}`);
    expect((await call('cara', 'DELETE', `/trips/goa-trip/members/${people.cara.id}`)).body).toEqual({ left: true });
    expect((await call('cara', 'GET', '/trips/goa-trip')).status).toBe(403);
  });
});
