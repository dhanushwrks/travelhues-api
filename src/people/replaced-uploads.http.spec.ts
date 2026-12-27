import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { fakeStorage } from '../../test/fake-storage.js';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { UserGuard } from '../auth/user.guard.js';
import { CommerceStore } from '../commerce/commerce.store.js';
import { FileBackup } from '../file-backup/file-backup.service.js';
import { saveFile } from '../http/sealed-files.js';
import { PlannerStore } from '../planner/planner.store.js';
import { StoreService } from '../store/store.service.js';
import { TripsStore } from '../trips/trips.store.js';

const dir = mkdtempSync(join(tmpdir(), 'th-replaced-'));
const media = join(dir, 'media');
process.env.STORE_PATH = join(dir, 'store.json');
process.env.TRIP_FILES_DIR = join(dir, 'files');
process.env.MEDIA_DIR = media;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const caro = { id: '00000000-0000-4000-8000-000000000001', username: 'caro', displayName: 'Caro', email: 'caro@x.test', role: 'tcc' as const };
const dina = { ...caro, id: '00000000-0000-4000-8000-000000000002', username: 'dina', displayName: 'Dina', email: 'dina@x.test' };
const picture = (text: string) => `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`;
const video = `data:video/mp4;base64,${Buffer.from('a video').toString('base64')}`;

describe('replacing a picture', () => {
  let app: INestApplication;
  let base = '';
  let store: StoreService;
  let planner: PlannerStore;
  let old: { avatarUrl: string; coverUrl: string; introVideoUrl: string };

  const here = (url: string) => existsSync(join(media, url.slice('/media/'.length)));
  const upload = async (kind: string) => {
    const url = `/media/${randomBytes(8).toString('hex')}.${kind}`;
    await saveFile(join(media, url.slice('/media/'.length)), Buffer.from('old'));
    return url;
  };
  const save = async (body: object) => {
    const response = await fetch(`${base}/me`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const story = (slug: string, owner: typeof caro, extra = {}) =>
    ({ slug, ownerId: owner.id, title: slug, summary: '', coverUrl: '', destination: {}, creator: { username: owner.username, displayName: owner.displayName, bio: '', avatarUrl: '' }, spots: [], itineraries: [], blogs: [], ...extra }) as never;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          context.switchToHttp().getRequest().user = caro;
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    app.get(AuthService).syncProfile = async () => undefined as never;
    app.get(AuthService).deleteAccount = async () => undefined;
    store = app.get(StoreService);
    planner = app.get(PlannerStore);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    old = { avatarUrl: await upload('jpg'), coverUrl: await upload('jpg'), introVideoUrl: await upload('mp4') };
    await store.update((draft) => {
      draft.profiles = [caro, dina].map((person) => ({
        ...person, headline: '', bio: 'About me', dateOfBirth: '1990-01-01', country: 'IN', homeAirport: '', homeCity: '', hobbies: [], countriesTraveled: [],
        socials: [{ platform: 'instagram', url: 'https://instagram.com/x' }], ...(person === caro ? old : { avatarUrl: '', coverUrl: '', introVideoUrl: '' }),
        hidden: false, disabled: false, deletedAt: null, hasPassword: true, usernameChangedAt: null,
      })) as never;
      draft.stories = [];
      draft.glimpses = [];
    });
    for (const kind of ['videos', 'plans', 'templates', 'products'] as const) await planner.remove(kind, () => true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('deletes the old one, here and in the backup, and only that one', async () => {
    const cloud = await fakeStorage('upload-backup');
    const env = { ...process.env };
    Object.assign(process.env, { FILE_BACKUP: 'on', SUPABASE_URL: cloud.url, SUPABASE_SECRET_KEY: 'made-up' });
    const backup = new FileBackup();
    try {
      backup.onModuleInit();
      old.avatarUrl = await upload('jpg');
      await store.updateCommunity((draft) => void (draft.profiles[0].avatarUrl = old.avatarUrl));
      await backup.settled();
      expect([...cloud.files.keys()]).toEqual([old.avatarUrl.slice(1)]);

      const { status, body } = await save({ avatarDataUrl: picture('new') });
      expect(status).toBe(200);
      await backup.settled();
      expect([here(old.avatarUrl), here(body.avatarUrl), here(old.coverUrl), here(old.introVideoUrl)]).toEqual([false, true, true, true]);
      expect([...cloud.files.keys()]).toEqual([body.avatarUrl.slice(1)]);
    } finally {
      backup.onModuleDestroy();
      process.env = env;
      await cloud.close();
    }
  });

  it('does so for the cover and the intro video, and when one is taken off', async () => {
    const { body } = await save({ coverDataUrl: picture('new'), introVideoDataUrl: video, avatarDataUrl: '' });
    expect([old.avatarUrl, old.coverUrl, old.introVideoUrl].map(here)).toEqual([false, false, false]);
    expect([body.avatarUrl, here(body.coverUrl), here(body.introVideoUrl)]).toEqual(['', true, true]);
  });

  it('leaves everything alone when no picture was changed', async () => {
    expect((await save({ headline: 'New words' })).status).toBe(200);
    expect(Object.values(old).map(here)).toEqual([true, true, true]);
  });

  it.each<[string, (url: string) => Promise<unknown>]>([
    ['another profile', (url) => store.update((draft) => void (draft.profiles[1].coverUrl = url))],
    ['a story', (url) => store.update((draft) => void draft.stories.push(story('krabi', dina, { coverUrl: url })))],
    ['the text of a story', (url) => store.update((draft) => void draft.stories.push(story('krabi', dina, { blogs: [{ slug: 'b', body: `![x](https://api.x.test${url})` }] })))],
    ['a glimpse', (url) => store.update((draft) => void draft.glimpses.push({ id: 'g', creatorId: dina.id, username: 'dina', posterUrl: url } as never))],
    ['a trip video', (url) => planner.put('videos', { id: 'v', url: 'https://x.test', poster: url } as never)],
    ['a plan', (url) => planner.put('plans', { id: 'p', cover: url } as never)],
    ['a template', (url) => planner.put('templates', { id: 't', dayPlan: [{ photos: [url] }] } as never)],
    ['a product', (url) => planner.put('products', { id: 'pr', photos: [url] } as never)],
    ['a message about an order', (url) => app.get(CommerceStore).put('messages', { id: 'm', attachments: [{ name: 'x', url }] } as never)],
    ['a message on a trip', (url) => app.get(TripsStore).put('messages', { id: 'm', storySlug: 's', body: url } as never)],
  ])('keeps one that %s still uses', async (_, use) => {
    await use(old.avatarUrl);
    expect((await save({ avatarDataUrl: picture('new') })).status).toBe(200);
    expect(here(old.avatarUrl)).toBe(true);
  });

  it('deletes nothing when the change is refused or could not be saved', async () => {
    const before = readdirSync(media);
    expect((await save({ avatarDataUrl: picture('new'), username: 'dina' })).status).toBe(409);
    vi.spyOn(store as unknown as { persistFile(): Promise<void> }, 'persistFile').mockRejectedValueOnce(new Error('the disk is full'));
    expect((await save({ avatarDataUrl: picture('new') })).status).toBe(500);
    expect(readdirSync(media)).toEqual(expect.arrayContaining(before));
    expect(store.getProfiles()[0].avatarUrl).toBe(old.avatarUrl);
  });

  it('puts the new one on their stories and short videos first, and keeps the old one when that fails', async () => {
    await store.update((draft) => {
      draft.stories.push(story('mine', caro, { creator: { username: 'caro', displayName: 'Caro', bio: '', avatarUrl: old.avatarUrl } }), story('hers', dina));
      draft.glimpses.push({ id: 'g', creatorId: caro.id, username: 'caro', avatarUrl: old.avatarUrl } as never);
    });
    vi.spyOn(store, 'refreshCreator').mockRejectedValueOnce(new Error('the database is down'));
    const second = (await save({ avatarDataUrl: picture('second') })).body.avatarUrl;
    expect([here(old.avatarUrl), here(second)]).toEqual([true, true]);

    // The next change also clears what was left then.
    const third = (await save({ avatarDataUrl: picture('third') })).body.avatarUrl;
    expect([here(old.avatarUrl), here(second), here(third)]).toEqual([false, false, true]);
    expect(store.getStories().map((row) => row.creator.avatarUrl)).toEqual([third, '']);
    expect(store.getGlimpses()[0].avatarUrl).toBe(third);
  });

  it('leaves no picture behind when the account is deleted later', async () => {
    const { body } = await save({ avatarDataUrl: picture('new'), coverDataUrl: picture('cover'), introVideoDataUrl: video });
    expect((await fetch(`${base}/me`, { method: 'DELETE' })).status).toBe(204);
    expect([...Object.values(old), body.avatarUrl, body.coverUrl, body.introVideoUrl].map(here)).toEqual(Array(6).fill(false));
  });
});
