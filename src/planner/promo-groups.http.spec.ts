import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { UserGuard } from '../auth/user.guard.js';
import { StoreService } from '../store/store.service.js';
import { PlannerStore } from './planner.store.js';

const folder = mkdtempSync(join(tmpdir(), 'th-promo-'));
process.env.STORE_PATH = join(folder, 'store.json');
process.env.MEDIA_DIR = join(folder, 'media');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const nila = { id: '00000000-0000-4000-8000-0000000000a1', username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc' as const };
const omar = { ...nila, id: '00000000-0000-4000-8000-0000000000a2', username: 'omar', displayName: 'Omar', email: 'o@x.test' };

const part = (mark: number, body: Buffer) => Buffer.concat([Buffer.from([0xff, mark, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
/** A picture with a place written into it, as phones do. */
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, Buffer.from('JFIF\0')), part(0xfe, Buffer.from('home address')), part(0xda, Buffer.from('scan')), Buffer.from('pixels'), Buffer.from([0xff, 0xd9])]);
const dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

describe('promo items in groups', () => {
  let app: INestApplication;
  let base = '';
  const call = async (method: string, path: string, body?: unknown, who = 'nila') => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-who': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };
  const photo = async (who = 'nila') => (await call('POST', '/me/studio/products/photo', { dataUrl }, who)).body.url as string;
  const file = (path: string) => join(folder, 'media', basename(path));
  const save = (body: unknown, who = 'nila') => call('PUT', '/me/studio/products/group', body, who);
  const shelf = async () => (await call('GET', '/creators/nila/page')).body.gear as any[];

  beforeAll(async () => {
    const guard = { canActivate: (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      request.user = request.headers['x-who'] === 'omar' ? omar : nila;
      return true;
    } };
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    await app.get(StoreService).updateCommunity((data) => {
      for (const row of [nila, omar]) data.profiles.push({ bio: '', country: 'IN', avatarUrl: '', socials: {}, disabled: false, ...row } as never);
    });
  });
  afterAll(() => app.close());
  beforeEach(() => app.get(PlannerStore).remove('products', () => true));

  const hat = { title: 'Straw hat', description: 'Folds flat', url: 'https://www.amazon.in/dp/hat?tag=nila-21', photos: [] as string[] };
  const bag = { title: 'Dry bag', description: '', url: 'https://www.decathlon.in/bag', photos: [] as string[] };

  it('saves a group with names, words, links and photos, and shows it to travellers', async () => {
    const one = await photo();
    const made = await save({ name: 'My beach bag', items: [{ ...hat, photos: [one] }, bag] });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject([
      { group: 'My beach bag', title: 'Straw hat', description: 'Folds flat', partner: 'Amazon', photos: [one], listed: true, clicks: 0 },
      { group: 'My beach bag', title: 'Dry bag', partner: 'Decathlon', photos: [] },
    ]);
    // Everybody sees the photo, so nothing the phone wrote into it.
    const kept = Buffer.from(await (await fetch(base + one)).arrayBuffer()).toString('latin1');
    expect(kept).toContain('pixels');
    expect(kept).not.toContain('home address');
    expect((await shelf()).map((row) => [row.group, row.title, row.photos.length])).toEqual([['My beach bag', 'Straw hat', 1], ['My beach bag', 'Dry bag', 0]]);
    expect(JSON.stringify(await shelf())).not.toContain('nila-21');
    expect((await call('GET', '/me/studio/setup')).body.steps.find((row: any) => row.key === 'promo').done).toBe(true);
  });

  it('changes a group: clicks and hidden stay, what is left out goes with its photo', async () => {
    const [one, two] = [await photo(), await photo()];
    const [first, second] = (await save({ name: 'Camera', items: [{ ...hat, photos: [one] }, { ...bag, photos: [two] }] })).body;
    await fetch(`${base}/r/products/${first.id}`, { redirect: 'manual' });
    await call('PATCH', `/me/studio/products/${first.id}`, { listed: false });
    const after = (await save({ was: 'camera', name: 'Camera kit', items: [{ ...hat, id: first.id, title: 'Sun hat', photos: [one] }, { ...bag, title: 'Strap' }] })).body;
    expect(after).toMatchObject([{ id: first.id, group: 'Camera kit', title: 'Sun hat', clicks: 1, listed: false }, { title: 'Strap' }]);
    expect(after.map((row: any) => row.id)).not.toContain(second.id);
    expect([existsSync(file(one)), existsSync(file(two))]).toEqual([true, false]);
    expect((await save({ was: 'Camera kit', name: 'Camera kit', items: [] })).body).toEqual([]);
    expect(existsSync(file(one))).toBe(false);
  });

  it('keeps groups together, and items from before can join one', async () => {
    const alone = (await call('POST', '/me/studio/products', { url: hat.url, title: 'Old hat' })).body[0];
    expect(alone).toMatchObject({ group: '', description: '', photos: [] });
    await save({ name: 'A', items: [hat, bag] });
    await save({ name: 'B', items: [bag] });
    expect((await shelf()).map((row) => row.group)).toEqual(['B', 'A', 'A', '']);
    await save({ name: 'C', items: [{ ...hat, id: alone.id, title: 'Old hat' }] });
    expect((await shelf()).filter((row) => row.id === alone.id)).toMatchObject([{ group: 'C' }]);
  });

  it('refuses what cannot be right', async () => {
    const theirs = await photo('omar');
    const other = (await save({ name: 'Mine', items: [bag] }, 'omar')).body[0];
    await save({ name: 'Taken', items: [bag] });
    for (const [body, words] of [
      [{ name: '', items: [bag] }, 'Group name'],
      [{ name: 'taken', items: [bag] }, 'already have a group'],
      [{ name: 'New', items: [] }, 'at least one'],
      [{ name: 'New', items: [{ ...bag, url: 'http://127.0.0.1/x' }] }, 'cannot be saved'],
      [{ name: 'New', items: [{ ...bag, url: '' }] }, 'Link'],
      [{ name: 'New', items: [{ ...bag, photos: [theirs] }] }, 'photo again'],
      [{ name: 'New', items: [{ ...bag, photos: ['/media/../store.json'] }] }, 'photo again'],
      [{ name: 'New', items: [{ ...bag, id: other.id }] }, 'not found'],
      [{ was: 'Nothing', name: 'New', items: [bag] }, 'not found'],
    ] as const) {
      const answer = await save(body);
      expect(answer.status, words).toBeGreaterThanOrEqual(400);
      expect(answer.body.message).toContain(words);
    }
    expect((await call('GET', '/me/studio/products')).body.map((row: any) => row.group)).toEqual(['Taken']);
    expect((await call('POST', '/me/studio/products/photo', { dataUrl: `data:application/pdf;base64,${Buffer.from('%PDF-1').toString('base64')}` })).status).toBe(400);
  });
});
