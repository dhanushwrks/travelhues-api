import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { json } from 'express';
import { AccountRemovalService } from '../account/account-removal.service.js';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { cleanPhoto } from '../http/clean-photo.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { addDays } from './plan-builder.js';
import { PlannerStore } from './planner.store.js';

const files = mkdtempSync(join(tmpdir(), 'th-journal-files-'));
process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-journal-')), 'store.json');
process.env.TRIP_FILES_DIR = files;
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; displayName: string }> = {
  dev: { id: '00000000-0000-4000-8000-0000000000b1', displayName: 'Dev Rao' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', displayName: 'Meera Iyer' },
  zoya: { id: '00000000-0000-4000-8000-0000000000e1', displayName: 'Zoya K' },
};

const segment = (marker: number, body: Buffer) => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
/** A phone's JPEG: turned, with a place in it, a comment, and a video behind it. */
const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]), Buffer.from('GPS-13.7563N')]);
const scan = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from('JFIF\0')), segment(0xe1, exif), segment(0xfe, Buffer.from('my phone')), segment(0xdb, Buffer.from('table')), segment(0xda, Buffer.from('scan')), scan, Buffer.from([0xff, 0xd9]), Buffer.from('LIVEVIDEO')]);
const dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

describe('a photo without what the phone wrote into it', () => {
  it('keeps the picture and its turn, not the place, notes or video', () => {
    const out = cleanPhoto(jpeg, 'image/jpeg');
    const said = out.toString('latin1');
    for (const gone of ['GPS', 'my phone', 'LIVEVIDEO']) expect(said).not.toContain(gone);
    expect(out.includes(scan)).toBe(true);
    expect(said).toContain('table');
    // Turned a quarter, as before; and cleaning it again changes nothing.
    expect(out.subarray(2, 4)).toEqual(Buffer.from([0xff, 0xe1]));
    expect(out[2 + 4 + 6 + 19]).toBe(6);
    expect(cleanPhoto(out, 'image/jpeg')).toEqual(out);
  });

  it('cleans a PNG and refuses what is broken', () => {
    const chunk = (type: string, body: string) => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length);
      return Buffer.concat([size, Buffer.from(type + body, 'latin1'), Buffer.alloc(4)]);
    };
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa]), chunk('IHDR', 'size'), chunk('eXIf', 'GPS'), chunk('tEXt', 'me'), chunk('IDAT', 'pixels'), chunk('IEND', '')]);
    const said = cleanPhoto(png, 'image/png').toString('latin1');
    expect(said).toContain('pixels');
    expect(said).not.toContain('GPS');
    expect(() => cleanPhoto(png.subarray(0, 30), 'image/png')).toThrow('could not be read');
    expect(() => cleanPhoto(jpeg.subarray(0, 40), 'image/jpeg')).toThrow('could not be read');
  });
});

describe('the journal of a trip', () => {
  let app: INestApplication;
  let base = '';
  let store: PlannerStore;
  const today = new Date().toISOString().slice(0, 10);

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    const said = await response.text();
    return { status: response.status, body: (said ? JSON.parse(said) : null) as any };
  };
  const onDisk = () => (readdirSync(files).includes('plans') ? readdirSync(join(files, 'plans')).length : 0);

  /** Four days in Bangkok; today is the second. */
  const trip = async () => {
    const start = addDays(today, 5);
    const made = await call('dev', 'POST', '/plans', {
      mode: 'self',
      answers: { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate: start, endDate: addDays(start, 3), who: 'Couple' },
      items: [
        { day: 1, time: '09:00', kind: 'Sight', title: 'Wat <Pho>' },
        { day: 1, time: '13:00', kind: 'Food', title: 'Chinatown' },
        { day: 1, time: '20:00', kind: 'Note', title: 'Secret note' },
      ],
    });
    const id = made.body.id as string;
    await store.put('plans', { ...store.find('plans', (row) => row.id === id)!, startDate: addDays(today, -1) });
    return id;
  };
  const join2 = async (id: string, who: string, role: string) => {
    const shared = await call('dev', 'PUT', `/plans/${id}/invite`, { on: true, role });
    const joined = await call(who, 'POST', `/plan-invites/${shared.body.share.invite.code}/join`);
    expect(joined.status).toBeLessThan(300);
  };

  beforeAll(async () => {
    const guard = {
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        request.user = people[request.header('x-user') ?? ''];
        return !!request.user;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard).compile();
    app = moduleRef.createNestApplication();
    app.use(json({ limit: '12mb' }));
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    store = app.get(PlannerStore);
    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) draft.profiles.push({ ...person, username: person.displayName, email: '', role: 'traveler', headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
    });
  });
  afterAll(() => app.close());

  it('keeps photos by day, clean and locked, and opens them with a signed link', async () => {
    const id = await trip();
    const added = await call('dev', 'POST', `/plans/${id}/photos`, { day: 1, caption: ' Hot ', dataUrl });
    expect(added.status).toBe(201);
    const [photo] = added.body.photos;
    expect(photo).toMatchObject({ day: 1, caption: 'Hot', shared: true, mine: true, by: 'You', canRemove: true });

    const row = store.find('photos', (item) => item.id === photo.id)!;
    expect(readFileSync(join(files, 'plans', row.storageName)).subarray(0, 4).toString()).toBe('THF1');
    const opened = await fetch(`${base}${photo.url}`);
    expect(opened.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await opened.arrayBuffer())).toEqual(cleanPhoto(jpeg, 'image/jpeg'));
    expect((await fetch(`${base}${photo.url}0`)).status).toBe(404);
    expect((await fetch(`${base}/trip-photos/${photo.id}`)).status).toBe(404);
  });

  it('keeps a photo once when the phone sends it again', async () => {
    const id = await trip();
    const photo = { id: '7b0f2a52-3c1e-4d7b-9a51-0f6c5f1f2a10', day: 1, dataUrl };
    await call('dev', 'POST', `/plans/${id}/photos`, photo);
    const again = await call('dev', 'POST', `/plans/${id}/photos`, photo);
    expect(again.body.photos.map((row: { id: string }) => row.id)).toEqual([photo.id]);
    await join2(id, 'meera', 'editor');
    expect((await call('meera', 'POST', `/plans/${id}/photos`, photo)).status).toBe(400);
    expect((await call('dev', 'POST', `/plans/${id}/photos`, { ...photo, id: '../../store' })).status).toBe(400);
  });

  it('refuses days to come, days that are not there, and what is not a photo', async () => {
    const id = await trip();
    expect((await call('dev', 'POST', `/plans/${id}/photos`, { day: 4, dataUrl })).body.message).toBe('That day has not come yet');
    expect((await call('dev', 'POST', `/plans/${id}/photos`, { day: 9, dataUrl })).status).toBe(400);
    const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.7 x').toString('base64')}`;
    expect((await call('dev', 'POST', `/plans/${id}/photos`, { day: 1, dataUrl: pdf })).body.message).toBe('Photos must be JPEG or PNG');
    expect((await call('dev', 'GET', `/plans/${id}/journal`)).body.photos).toEqual([]);
  });

  it('is for those who can change the trip, and each looks after their own', async () => {
    const id = await trip();
    expect((await call('meera', 'GET', `/plans/${id}/journal`)).status).toBe(403);
    await join2(id, 'meera', 'editor');
    await join2(id, 'zoya', 'viewer');
    expect((await call('zoya', 'GET', `/plans/${id}/journal`)).status).toBe(403);
    expect((await call('zoya', 'POST', `/plans/${id}/photos`, { day: 1, dataUrl })).status).toBe(403);

    const devs = (await call('dev', 'POST', `/plans/${id}/photos`, { day: 1, dataUrl })).body.photos[0].id;
    const both = (await call('meera', 'POST', `/plans/${id}/photos`, { day: 1, dataUrl, shared: false })).body.photos;
    const meeras = both.find((row: any) => row.mine).id;
    expect(both.find((row: any) => row.id === devs)).toMatchObject({ by: 'Dev', canRemove: false });
    expect((await call('meera', 'DELETE', `/plans/${id}/photos/${devs}`)).status).toBe(403);
    expect((await call('meera', 'PATCH', `/plans/${id}/photos/${devs}`, { caption: 'x' })).status).toBe(403);
    // Meera kept it off the page: the owner cannot put it on, only take it away.
    expect((await call('dev', 'PATCH', `/plans/${id}/photos/${meeras}`, { shared: true })).status).toBe(403);
    expect((await call('meera', 'PATCH', `/plans/${id}/photos/${meeras}`, { shared: true, day: 2, caption: 'Boat' })).body.photos.at(-1)).toMatchObject({ shared: true, day: 2, caption: 'Boat' });
    expect((await call('meera', 'PUT', `/plans/${id}/journal/share`, { on: true })).status).toBe(403);
    const disk = onDisk();
    expect((await call('dev', 'DELETE', `/plans/${id}/photos/${meeras}`)).body.photos).toHaveLength(1);
    expect(onDisk()).toBe(disk - 1);
  });

  it('shows others only what is shared, for as long as the link is on', async () => {
    const id = await trip();
    const plan = (await call('dev', 'PUT', `/plans/${id}/start`)).body;
    const wat = plan.days[0].items.find((row: any) => row.title === 'Wat <Pho>').id;
    await call('dev', 'PUT', `/plans/${id}/days/1/close`, { line: 'Hot & happy', visited: [wat] });
    const shown = (await call('dev', 'POST', `/plans/${id}/photos`, { day: 1, caption: '<b>Gold</b>', dataUrl })).body.photos[0].id;
    const hidden = (await call('dev', 'POST', `/plans/${id}/photos`, { day: 1, caption: 'Mine only', dataUrl, shared: false })).body.photos[1].id;
    const { code } = (await call('dev', 'PUT', `/plans/${id}/journal/share`, { on: true })).body;
    expect(code).toHaveLength(20);

    const response = await fetch(`${base}/journal/${code}`);
    expect(response.headers.get('content-security-policy')).toContain("img-src 'self'");
    const html = await response.text();
    for (const there of ['Wat &#60;Pho&#62;', 'Hot &#38; happy', '&#60;b&#62;Gold', 'By Dev', shown]) expect(html).toContain(there);
    for (const not of ['Chinatown', 'Secret note', 'Mine only', hidden, 'Dev Rao']) expect(html).not.toContain(not);
    expect((await fetch(`${base}/journal/${code}/photos/${shown}`)).status).toBe(200);
    expect((await fetch(`${base}/journal/${code}/photos/${hidden}`)).status).toBe(404);

    await call('dev', 'PUT', `/plans/${id}/journal/share`, { on: true, withLines: false });
    expect(await (await fetch(`${base}/journal/${code}`)).text()).not.toContain('happy');
    const fresh = (await call('dev', 'PUT', `/plans/${id}/journal/share`, { on: true, fresh: true })).body;
    expect(fresh).toMatchObject({ withLines: false });
    expect((await fetch(`${base}/journal/${code}`)).status).toBe(404);
    expect((await fetch(`${base}/journal/${code}/photos/${shown}`)).status).toBe(404);
    expect((await call('dev', 'PUT', `/plans/${id}/journal/share`, { on: false })).body).toMatchObject({ shared: false, code: '' });
    expect((await fetch(`${base}/journal/${fresh.code}`)).status).toBe(404);
  });

  it('moves photos with the dates, and deletes them with the trip', async () => {
    const id = await trip();
    await call('dev', 'POST', `/plans/${id}/photos`, { day: 1, dataUrl });
    const moved = await call('dev', 'PUT', `/plans/${id}/dates`, { startDate: addDays(today, 20) });
    expect(moved.status).toBeLessThan(300);
    expect(store.find('photos', (row) => row.planId === id)!.onDate).toBe(addDays(today, 20));
    const disk = onDisk();
    await call('dev', 'DELETE', `/plans/${id}`);
    expect(onDisk()).toBe(disk - 1);
    expect(store.find('photos', (row) => row.planId === id)).toBeUndefined();
  });

  it('forgets the pictures and the link of someone who deletes their account', async () => {
    const id = await trip();
    await call('dev', 'POST', `/plans/${id}/photos`, { day: 1, dataUrl });
    const { code } = (await call('dev', 'PUT', `/plans/${id}/journal/share`, { on: true })).body;
    app.get(AuthService).deleteAccount = async () => undefined;
    await app.get(AccountRemovalService).remove(people.dev as never);
    expect(store.filter('photos', (row) => row.uploadedBy === people.dev.id)).toEqual([]);
    expect((await fetch(`${base}/journal/${code}`)).status).toBe(404);
  });
});
