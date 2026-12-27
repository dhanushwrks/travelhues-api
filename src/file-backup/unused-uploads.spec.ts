import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeDatabase } from '../../test/fake-database.js';
import { deleteUnused, findUnused } from './unused-uploads.js';

const used = '00000000000000a1.jpg';
const replaced = '00000000000000b1.jpg';
const never = '00000000000000c1.mp4';
const fresh = '00000000000000d1.jpg';

describe('uploads nothing uses', () => {
  const env = { ...process.env };
  let data = '';
  let database: Awaited<ReturnType<typeof fakeDatabase>>;
  const media = () => readdirSync(join(data, 'media')).sort();
  const listed = async () => (await findUnused()).files.map((file) => file.name);

  beforeEach(async () => {
    data = mkdtempSync(join(tmpdir(), 'th-unused-'));
    mkdirSync(join(data, 'media'));
    const old = new Date(Date.now() - 30 * 86_400_000);
    for (const name of [used, replaced, never, fresh, 'notes.txt', '00000000000000e1.part']) {
      writeFileSync(join(data, 'media', name), 'x');
      if (name !== fresh) utimesSync(join(data, 'media', name), old, old);
    }
    database = await fakeDatabase({ profiles: [{ id: 'asha', avatar_url: `/media/${used}` }] });
    Object.assign(process.env, { MEDIA_DIR: join(data, 'media'), SUPABASE_URL: database.url, SUPABASE_SECRET_KEY: 'made-up', PLANNER_PATH: join(data, 'planner.json') });
    for (const name of ['STORE_PATH', 'COMMERCE_PATH']) delete process.env[name];
  });
  afterEach(async () => {
    process.env = { ...env };
    await database.close();
  });

  it('are listed and not touched; what is used, new or not ours is not listed', async () => {
    const before = media();
    expect(await findUnused()).toMatchObject({ files: [{ name: replaced, size: 1 }, { name: never }], here: 4, young: 1, onlyInFiles: [] });
    expect(media()).toEqual(before);
  });

  it('are deleted only when asked', async () => {
    await deleteUnused((await findUnused()).files);
    expect(media()).toEqual([used, fresh, 'notes.txt', '00000000000000e1.part'].sort());
  });

  it.each([
    ['stories', { creator_avatar_url: `/media/${replaced}` }],
    ['glimpses', { poster_url: `/media/${replaced}` }],
    ['story_blogs', { body: `![x](https://api.x.test/media/${replaced})` }],
    ['trip_videos', { poster: `/media/${replaced}` }],
    ['trip_plan_items', { details: { photos: [`/media/${replaced}`] } }],
    ['trip_templates', { day_plan: [{ photos: [`/media/${replaced}`] }] }],
    ['creator_products', { photos: [`/media/${replaced}`] }],
    ['order_messages', { attachments: [{ url: `/media/${replaced}` }] }],
    ['creator_invites', { note: `/media/${replaced}` }],
  ])('do not include one that %s mentions', async (table, row) => {
    database.rows[table] = [{ id: 'x', ...row }];
    expect(await listed()).toEqual([never]);
  });

  it('are looked for in every row of a long table', async () => {
    database.rows.trip_plan_items = Array.from({ length: 2500 }, (_, i) => ({ id: String(i).padStart(5, '0'), details: i === 2400 ? { photos: [`/media/${replaced}`] } : null }));
    expect(await listed()).toEqual([never]);
  });

  it('are not guessed at when a table cannot be read, or the key sees nothing', async () => {
    database.state.broken = 'trip_videos';
    await expect(findUnused()).rejects.toThrow('trip_videos could not be read');
    database.state.broken = '';
    database.rows.profiles = [];
    await expect(findUnused()).rejects.toThrow('no profiles');
  });

  it('are not listed for the wrong folder or database', async () => {
    database.rows.profiles = [{ id: 'asha', avatar_url: '/media/ffffffffffffffff.jpg' }];
    await expect(findUnused()).rejects.toThrow('wrong folder or the wrong database');
  });

  it('do not include one that only a file beside the database mentions', async () => {
    writeFileSync(join(data, 'planner.json'), JSON.stringify({ plans: [{ cover: `/media/${replaced}` }] }));
    expect(await findUnused()).toMatchObject({ files: [{ name: never }], onlyInFiles: [{ name: replaced, file: join(data, 'planner.json') }] });
  });

  it('are found without a database too', async () => {
    process.env.STORE_PATH = join(data, 'store.json');
    writeFileSync(join(data, 'store.json'), JSON.stringify({ profiles: [{ avatarUrl: `/media/${used}` }] }));
    writeFileSync(join(data, 'planner.json'), JSON.stringify({ videos: [{ url: `/media/${never}` }] }));
    expect(await listed()).toEqual([replaced]);
    expect(database.state.asked).toEqual([]);
  });
});
