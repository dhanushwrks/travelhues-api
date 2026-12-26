import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AccountRemovalService } from '../account/account-removal.service.js';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { InstagramCheck, YoutubeCheck } from './trip-videos.service.js';

const media = mkdtempSync(join(tmpdir(), 'th-media-'));
process.env.MEDIA_DIR = media;
process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-videos-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; username: string; displayName: string; email: string; role: 'traveler' | 'tcc' }> = {
  aarav: { id: '00000000-0000-4000-8000-0000000000a1', username: 'aarav', displayName: 'Aarav', email: 'a@x.test', role: 'tcc' },
  nila: { id: '00000000-0000-4000-8000-0000000000d1', username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc' },
  dev: { id: '00000000-0000-4000-8000-0000000000b1', username: 'dev', displayName: 'Dev', email: 'd@x.test', role: 'traveler' },
};

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(2000, 7)]);

describe('creator videos over HTTP', () => {
  let app: INestApplication;
  let base = '';
  const trips: Record<string, string> = {};

  const call = async (who: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(Buffer.isBuffer(body) ? {} : { 'content-type': 'application/json' }), ...(who ? { 'x-user': who } : {}), ...extra },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const file = (who: string, bytes: Buffer, type = 'video/mp4') => call(who, 'POST', '/me/studio/videos/file', bytes, { 'content-type': type });
  const home = async () => (await call('', 'GET', '/planner/videos')).body as any[];

  beforeAll(async () => {
    const attach = (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      const user = people[request.header('x-user') ?? ''];
      if (user) request.user = user;
      return Boolean(user);
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({ canActivate: attach })
      .overrideGuard(OptionalUserGuard)
      .useValue({ canActivate: (context: ExecutionContext) => attach(context) || true })
      .overrideProvider(InstagramCheck)
      .useValue({ shows: async (url: string) => !url.includes('closed') })
      .overrideProvider(YoutubeCheck)
      .useValue({ look: async (url: string) => (url.includes('private') ? null : { title: 'Slow boats' }) })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) {
        draft.profiles.push({ ...person, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
      }
    });
    for (const who of ['aarav', 'nila']) {
      const built = await call(who, 'POST', '/me/studio/trips', {
        title: `${who} in Krabi`,
        country: 'Thailand',
        price: 0,
        freeDays: 1,
        stops: [{ place: 'Krabi', nights: 2, stayName: 'Beach stay', stayPick: 'a', nightly: 3200 }],
        days: [{ title: 'Krabi', place: 'Krabi', items: [{ name: 'Walk', sub: '', kind: 'Food' }] }],
      });
      expect(built.status).toBe(201);
      trips[who] = built.body.id;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('plays an uploaded video on Home and opens its trip', async () => {
    const up = await file('aarav', mp4);
    expect(up.status).toBe(201);
    expect(up.body.url).toMatch(/^\/media\/[a-f0-9]{16}\.mp4$/);
    const part = await fetch(`${base}${up.body.url}`, { headers: { range: 'bytes=4-7' } });
    expect([part.status, await part.text(), part.headers.get('content-type')]).toEqual([206, 'ftyp', 'video/mp4']);

    const added = await call('aarav', 'POST', '/me/studio/videos', { tripId: trips.aarav, url: up.body.url, caption: '  Low tide\nat Railay ', instagram: 'instagram.com/reel/AbC123xyz/?igsh=1' });
    expect(added.status).toBe(201);
    expect(added.body.instagramUrl).toMatch(/^https:\/\/www\.instagram\.com\/reel\/AbC123xyz\/?$/);
    expect((await call('aarav', 'PATCH', `/me/studio/videos/${added.body.id}`, { instagram: 'youtu.be/abcdefghijk' })).status).toBe(400);
    expect((await call('aarav', 'PATCH', `/me/studio/videos/${added.body.id}`, { instagram: '' })).body.instagramUrl).toBe('');
    await call('aarav', 'PATCH', `/me/studio/videos/${added.body.id}`, { instagram: added.body.instagramUrl });
    expect(added.body).toMatchObject({ source: 'upload', caption: 'Low tide at Railay', showing: true, plays: 0 });
    const [first] = await home();
    expect(first.instagram).toBe(added.body.instagramUrl);
    expect(first).toMatchObject({ source: 'upload', url: up.body.url, trip: { id: trips.aarav, creator: { username: 'aarav' } } });
    expect(first).not.toHaveProperty('plays');

    // Of one country, while someone plans a trip there.
    const to = async (country: string) => (await call('', 'GET', `/planner/videos?country=${country}`)).body.map((row: any) => row.id);
    expect(await to(first.trip.country.toLowerCase())).toEqual([first.id]);
    expect(await to('Iceland')).toEqual([]);

    // A creator to ask shows once they offer something.
    const experts = async () => (await call('', 'GET', `/planner/experts?country=${first.trip.country}`)).body;
    expect(await experts()).toEqual([]);
    expect((await call('aarav', 'PUT', '/me/services/dm', { enabled: true, priceInr: 499, slaHours: 24 })).status).toBe(200);
    expect(await experts()).toEqual([expect.objectContaining({ creator: expect.objectContaining({ username: 'aarav' }), trips: 1, services: [{ kind: 'dm', priceInr: 499, durationMin: null, slaHours: 24, acceptHours: 0 }] })]);
    expect((await call('', 'GET', '/planner/experts')).body).toEqual([]);

    // A play counts once a day for each person, and never the creator's own.
    for (const who of ['dev', 'dev', 'aarav']) expect((await call(who, 'POST', `/planner/videos/${first.id}/seen`, { what: 'play' })).status).toBe(204);
    await call('dev', 'POST', `/planner/videos/${first.id}/seen`, { what: 'open' });
    expect((await call('dev', 'POST', `/planner/videos/${first.id}/seen`, { what: 'like' })).status).toBe(400);
    expect((await call('aarav', 'GET', '/me/studio/videos')).body[0]).toMatchObject({ plays: 1, opens: 1 });

    // Off Home while the trip is a draft.
    await call('aarav', 'PATCH', `/me/studio/trips/${trips.aarav}`, { status: 'draft' });
    expect(await home()).toEqual([]);
    expect((await call('aarav', 'GET', '/me/studio/videos')).body[0].showing).toBe(false);
    await call('aarav', 'PATCH', `/me/studio/trips/${trips.aarav}`, { status: 'live' });

    expect((await call('nila', 'DELETE', `/me/studio/videos/${first.id}`)).status).toBe(404);
    expect((await call('aarav', 'DELETE', `/me/studio/videos/${first.id}`)).status).toBe(204);
    expect(existsSync(join(media, up.body.url.slice(7)))).toBe(false);
    expect(await home()).toEqual([]);
  });

  it('takes public YouTube and Instagram links, and nothing else', async () => {
    const add = (body: unknown, who = 'aarav') => call(who, 'POST', '/me/studio/videos', body);
    const tube = await add({ tripId: trips.aarav, url: 'youtube.com/shorts/abc123xyz?feature=share' });
    expect(tube.body).toMatchObject({ source: 'youtube', url: 'https://www.youtube.com/watch?v=abc123xyz', caption: 'Slow boats' });
    const gram = await add({ tripId: trips.aarav, url: 'https://www.instagram.com/reels/Cxyz_1/?igsh=me' });
    expect(gram.body).toMatchObject({ source: 'instagram', url: 'https://www.instagram.com/reel/Cxyz_1/' });
    for (const [url, says] of [
      ['https://youtu.be/abc123xyz', 'already'],
      ['https://youtu.be/privateone', 'private'],
      ['https://www.instagram.com/reel/closed12345/', 'allows embeds'],
      ['https://www.tiktok.com/@a/video/12', 'Instagram reel'],
      ['https://example.com/a.mp4', 'Instagram reel'],
      ['/media/../store.json', 'Upload'],
      ['', 'Add a video'],
    ]) {
      const refused = await add({ tripId: trips.aarav, url });
      expect([refused.status, refused.body.message]).toEqual([400, expect.stringContaining(says)]);
    }
    expect((await add({ tripId: trips.nila, url: 'https://youtu.be/other1234' })).status).toBe(400);
    expect((await add({ tripId: trips.aarav, url: 'https://youtu.be/other1234' }, 'dev')).status).toBe(403);
    expect((await add({ tripId: trips.aarav, url: 'https://youtu.be/other1234', caption: 'x'.repeat(101) })).status).toBe(400);
  });

  it('takes turns between creators, and lets TravelHues promote or hide', async () => {
    const other = (await call('nila', 'POST', '/me/studio/videos', { tripId: trips.nila, url: 'https://youtu.be/nila12345' })).body;
    const who = async () => (await home()).map((row) => row.trip.creator.username);
    expect(await who()).toEqual(['nila', 'aarav', 'aarav']);
    expect((await call('dev', 'GET', '/admin/trip-videos')).status).toBe(401);
    const admin = (method: string, path: string, body?: unknown) => call('', method, path, body, { authorization: 'Bearer test-admin' });
    const all = (await admin('GET', '/admin/trip-videos')).body;
    const last = all.filter((row: any) => row.by === 'aarav').at(-1);
    expect((await admin('PATCH', `/admin/trip-videos/${last.id}`, { promoted: true })).status).toBe(200);
    expect((await home())[0].id).toBe(last.id);
    await admin('PATCH', `/admin/trip-videos/${other.id}`, { hidden: true });
    expect(await who()).toEqual(['aarav', 'aarav']);
    expect((await call('nila', 'GET', '/me/studio/videos')).body[0]).toMatchObject({ hidden: true, showing: false });
    // Hiding is not the creator's to undo.
    await call('nila', 'PATCH', `/me/studio/videos/${other.id}`, { hidden: false, caption: 'New' });
    expect(await who()).toEqual(['aarav', 'aarav']);
  });

  it('refuses files that are not videos, and leaves nothing behind', async () => {
    const before = readdirSync(media);
    for (const bytes of [Buffer.from('<html>not a video</html>'), Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.alloc(50)]), Buffer.alloc(0)]) {
      expect((await file('nila', bytes)).status).toBe(400);
    }
    const huge = await file('nila', Buffer.concat([mp4, Buffer.alloc(40_000_000)])).catch(() => ({ status: 400 }));
    expect(huge.status).toBe(400);
    expect((await file('dev', mp4)).status).toBe(403);
    expect(readdirSync(media)).toEqual(before);
  });

  it('forgets videos with the account', async () => {
    const up = await file('nila', mp4);
    await call('nila', 'POST', '/me/studio/videos', { tripId: trips.nila, url: up.body.url });
    app.get(AuthService).deleteAccount = async () => undefined;
    await app.get(AccountRemovalService).remove(people.nila as never);
    expect((await call('', 'GET', '/admin/trip-videos', undefined, { authorization: 'Bearer test-admin' })).body.every((row: any) => row.by !== 'nila')).toBe(true);
    expect(existsSync(join(media, up.body.url.slice(7)))).toBe(false);
  });

  it('gives Home reasons to go now', async () => {
    const { status, body } = await call('', 'GET', '/planner/seasons');
    expect(status).toBe(200);
    expect(body.length).toBeGreaterThan(2);
    expect(body[0]).toMatchObject({ title: expect.stringMatching(/^Plan your trip to /), from: expect.any(Number) });
  });
});
