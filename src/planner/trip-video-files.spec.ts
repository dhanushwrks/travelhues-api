import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlannerStore } from './planner.store.js';
import { TripVideoFiles } from './trip-video-files.js';
import type { TripVideo } from './planner.types.js';

const creator = '00000000-0000-4000-8000-0000000000a1';
const video = '/media/00000000000000aa.mp4';

describe('trip video storage', () => {
  const env = { ...process.env };
  const media = mkdtempSync(join(tmpdir(), 'th-files-'));
  const calls: { method: string; url: string; body: unknown; sent: string }[] = [];
  let answer = 200;
  let videos: Partial<TripVideo>[] = [];
  let avatar = '';
  const planner = {
    filter: (_: string, match: (row: TripVideo) => boolean) => (videos as TripVideo[]).filter(match),
    find: (_: string, match: (row: TripVideo) => boolean) => (videos as TripVideo[]).find(match),
    remove: async (_: string, match: (row: TripVideo) => boolean) => void (videos = videos.filter((row) => !match(row as TripVideo))),
  } as unknown as PlannerStore;
  const store = { getProfiles: () => [{ avatarUrl: avatar }], getStories: () => [], getGlimpses: () => [] };

  beforeEach(() => {
    delete process.env.STORE_PATH;
    process.env.SUPABASE_URL = 'https://db.test';
    process.env.SUPABASE_SECRET_KEY = 'test';
    process.env.MEDIA_DIR = media;
    writeFileSync(join(media, video.slice(7)), 'bytes');
    calls.length = 0;
    answer = 200;
    videos = [];
    avatar = '';
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const sent = init.body instanceof FormData ? await ([...init.body.values()].find((part) => part instanceof Blob) as Blob).text() : '';
      calls.push({ method: init.method!, url: String(url), body: init.body, sent });
      return Response.json(answer === 200 ? { Key: 'k', Id: 'i' } : { message: 'no' }, { status: answer });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...env };
  });

  it('moves a file to storage under its creator, and removes it with the video', async () => {
    const files = new TripVideoFiles(planner, store as never);
    const url = await files.share(creator, video);
    expect(url).toBe(`https://db.test/storage/v1/object/public/trip-videos/${creator}/00000000000000aa.mp4`);
    expect(existsSync(join(media, video.slice(7)))).toBe(false);
    expect(calls[0]).toMatchObject({ method: 'POST', url: `https://db.test/storage/v1/object/trip-videos/${creator}/00000000000000aa.mp4` });
    const form = calls[0].body as FormData;
    expect(form.get('cacheControl')).toBe('31536000');
expect(calls[0].sent).toBe('bytes');

    videos = [{ id: 'v', creatorId: creator, url, poster: '' }];
    await files.forget((row) => row.id === 'v');
    expect(calls[1]).toMatchObject({ method: 'DELETE', body: JSON.stringify({ prefixes: [`${creator}/00000000000000aa.mp4`] }) });
  });

  it('keeps the file here when storage refuses', async () => {
    answer = 500;
    expect(await new TripVideoFiles(planner, store as never).share(creator, video)).toBe(video);
    expect(existsSync(join(media, video.slice(7)))).toBe(true);
  });

  it('never deletes a file someone else still shows', async () => {
    avatar = video;
    videos = [{ id: 'v', creatorId: creator, url: video, poster: '' }];
    const files = new TripVideoFiles(planner, store as never);
    await files.forget(() => true);
    await files.share(creator, video);
    expect(existsSync(join(media, video.slice(7)))).toBe(true);
  });
});
