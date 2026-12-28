import { mkdtempSync, readdirSync, utimesSync } from 'node:fs';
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
import { PromoPhotos } from './promo-photos.js';

const media = mkdtempSync(join(tmpdir(), 'th-extras-media-'));
process.env.MEDIA_DIR = media;
process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-extras-')), 'store.json');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const person = (n: number, username: string, role: 'tcc' | 'traveler') => ({ id: `00000000-0000-4000-8000-0000000000c${n}`, username, displayName: username[0].toUpperCase() + username.slice(1), email: `${username}@x.test`, role });
const people = { nila: person(1, 'nila', 'tcc'), omar: person(2, 'omar', 'tcc'), dev: person(3, 'dev', 'traveler') };
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0'), Buffer.from([1, 1, 0, 0, 1, 0, 1, 0, 0]), Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])]);

describe('what creators add to a trip', () => {
  let app: INestApplication;
  let base = '';
  const call = async (who: keyof typeof people | '', method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-who': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, to: response.headers.get('location'), body: (await response.json().catch(() => null)) as any };
  };
  const answers = { destination: 'Thailand', dateMode: 'flexible', month: '', days: 4, who: 'Couple' };
  const photo = async (who: 'nila' | 'omar') => (await call(who, 'POST', '/me/studio/photo', { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` })).body.url as string;
  const itemsOf = (plan: any) => plan.days.flatMap((day: any) => day.items) as any[];
  const named = (plan: any, title: string) => itemsOf(plan).find((row) => row.title.startsWith(title));
  /** As if every photo was sent the day before yesterday. */
  const age = () => readdirSync(media).forEach((name) => utimesSync(join(media, name), new Date(Date.now() - 2 * 86_400_000), new Date(Date.now() - 2 * 86_400_000)));
  let plan = '';
  let trip = '';

  beforeAll(async () => {
    const guard = { canActivate: (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      request.user = people[request.headers['x-who'] as keyof typeof people];
      return true;
    } };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard)
      .overrideProvider(AuthService).useValue({ deleteAccount: async () => undefined })
      .compile();
    app = module.createNestApplication({ bodyParser: true });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    await app.get(StoreService).updateCommunity((data) => {
      for (const row of Object.values(people)) data.profiles.push({ bio: '', country: 'IN', avatarUrl: '', socials: {}, disabled: false, ...row } as never);
    });
    const made = await call('nila', 'POST', '/me/studio/trips/build', { answers, mode: 'self', route: [{ place: 'Krabi', nights: 2 }, { place: 'Bangkok', nights: 1 }] });
    plan = made.body.id;
    trip = made.body.buildsTripId;
  });
  afterAll(() => app.close());

  it('keeps photos and booking links on places and stays, only the creator’s own', async () => {
    const [beach, hut] = [await photo('nila'), await photo('nila')];
    await call('nila', 'POST', `/plans/${plan}/items`, { day: 1, kind: 'Stay', title: 'Beach hut', details: { nights: 2 }, booking: 'to_book', photos: [hut], bookUrl: 'https://www.booking.com/hotel/hut?aid=nila' });
    await call('nila', 'POST', `/plans/${plan}/items`, { day: 1, kind: 'Activity', title: 'Kayak at Ao Thalane' });
    const view = (await call('nila', 'POST', `/plans/${plan}/items`, { day: 3, kind: 'Note', title: 'Bring cash' })).body;
    const kayak = named(view, 'Kayak').id;
    const patch = (body: object, item = kayak) => call('nila', 'PATCH', `/plans/${plan}/items/${item}`, body);
    expect((await patch({ photos: [await photo('omar')] })).body.message).toBe('Add that photo again');
    expect((await patch({ bookUrl: 'http://localhost/x' })).status).toBe(400);
    expect((await patch({ bookUrl: 'ftp://x.test' })).status).toBe(400);
    expect((await patch({ photos: Array(6).fill(beach) })).status).toBe(400);
    expect((await patch({ photos: [beach] }, named(view, 'Bring').id)).status).toBe(400);
    const saved = await patch({ photos: [beach], bookUrl: 'https://www.klook.com/activity/1?aid=nila' });
    expect(named(saved.body, 'Kayak').details).toMatchObject({ photos: [beach], bookUrl: 'https://www.klook.com/activity/1?aid=nila' });
    // Something else about it changes: both stay.
    expect(named((await patch({ time: '09:00' })).body, 'Kayak').details.photos).toEqual([beach]);
  });

  it('names days, and the names follow their place', async () => {
    const name = (day: number, title: string) => call('nila', 'PUT', `/plans/${plan}/days/${day}/title`, { title });
    expect((await name(9, 'x')).status).toBe(404);
    expect((await name(1, 'x'.repeat(81))).status).toBe(400);
    expect((await name(1, 'Limestone and kayaks')).body.days[0].title).toBe('Limestone and kayaks');
    const view = (await name(3, 'One night in the city')).body;
    const longer = (await call('nila', 'PATCH', `/plans/${plan}/stops/${view.stops[0].id}`, { nights: 3 })).body;
    expect(longer.days.map((day: any) => day.title)).toEqual(['Limestone and kayaks', '', '', 'One night in the city', '']);
    const back = (await call('nila', 'PATCH', `/plans/${plan}/stops/${view.stops[0].id}`, { nights: 2 })).body;
    expect(back.days.map((day: any) => day.title)).toEqual(['Limestone and kayaks', '', 'One night in the city', '']);
    expect((await name(3, '')).body.days[2].title).toBe('');
    await name(3, 'One night in the city');
  });

  it('writes notes that show at once, and everybody can read', async () => {
    const save = (body: object, who: 'nila' | 'omar' = 'nila') => call(who, 'PUT', `/me/studio/trips/${trip}/notes`, body);
    const scam = { kind: 'Scam alert', title: 'The closed temple', text: 'A driver says it is closed today.\n\nIt is not. Walk to the gate.' };
    expect((await save({ ...scam, text: '' })).status).toBe(400);
    expect((await save({ ...scam, kind: 'Advert' })).status).toBe(400);
    expect((await save(scam, 'omar')).status).toBe(403);
    const first = (await save({ ...scam, photos: [await photo('nila')] })).body.notes[0];
    expect((await save({ ...scam, id: 'nope' })).status).toBe(404);
    const two = (await save({ kind: 'Story', title: 'Why Krabi', text: 'Because of the tides.' })).body.notes;
    const changed = (await save({ ...first, title: 'The “closed” temple' })).body.notes;
    expect(changed.map((note: any) => note.title)).toEqual(['The “closed” temple', 'Why Krabi']);
    expect(changed[0].createdAt).toBe(first.createdAt);
    expect((await call('nila', 'DELETE', `/me/studio/trips/${trip}/notes/${two[1].id}`)).body.notes).toHaveLength(1);
    expect((await call('nila', 'DELETE', `/me/studio/trips/${trip}/notes/${two[1].id}`)).status).toBe(404);
  });

  it('shows all of it to travellers, who keep it on their own trip', async () => {
    const mine = (await call('nila', 'GET', `/me/studio/trips/${trip}`)).body;
    // Two of places, and the one in the note: everybody sees notes, so it can be the cover.
    expect(mine.pictures).toHaveLength(3);
    expect((await call('nila', 'POST', `/me/studio/trips/${trip}/publish`, { cover: '/media/0000000000000000.jpg' })).status).toBe(400);
    const live = await call('nila', 'POST', `/me/studio/trips/${trip}/publish`, { title: 'Slow Krabi', price: 499, freeDays: 1, cover: mine.pictures[0] });
    expect(live.body).toMatchObject({ status: 'live', cover: mine.pictures[0], unpublished: false, tally: { bookLinks: 2, ownLinks: 1 } });

    // Not paid: the free day has everything, the rest and the stays keep their links, the notes are open.
    const closed = (await call('dev', 'GET', `/planner/templates/${trip}`)).body;
    expect(closed.days[0]).toMatchObject({ title: 'Limestone and kayaks', items: [{ name: 'Kayak at Ao Thalane', photos: [expect.stringMatching(/^\/media\//)], link: { store: 'Klook', by: 'Nila', open: expect.stringMatching(/^\/r\/creator-links\//) } }] });
    expect(closed.days[0].items[0].bookUrl).toBeUndefined();
    expect(closed.days[2].title).toBe('Unlocks with the plan');
    expect(closed.stops[0]).toMatchObject({ stayName: 'Beach hut', photos: [], link: null });
    expect(closed.notes).toHaveLength(1);

    await call('nila', 'PATCH', `/me/studio/trips/${trip}`, { price: 0 });
    const open = (await call('dev', 'GET', `/planner/templates/${trip}`)).body;
    expect(open.stops[0]).toMatchObject({ photos: [expect.any(String)], link: { store: 'Booking.com', by: 'Nila' } });
    const theirs = (await call('dev', 'POST', '/plans', { answers: { ...answers, month: 'May 2027' }, mode: 'creator', templateId: trip })).body;
    expect(theirs.days.map((day: any) => day.title)).toEqual(['Limestone and kayaks', '', 'One night in the city', '']);
    expect(theirs.from).toMatchObject({ tripId: trip, by: 'Nila', notes: [{ kind: 'Scam alert' }] });
    const kayak = named(theirs, 'Kayak');
    expect(kayak).toMatchObject({ booking: 'to_book', details: { photos: open.days[0].items[0].photos, by: 'Nila' }, creatorLink: { store: 'Klook' } });
    expect(named(theirs, 'Beach hut')).toMatchObject({ details: { nights: 2, photos: open.stops[0].photos }, creatorLink: { store: 'Booking.com' } });
    // A traveller does not put links of their own on it.
    expect((await call('dev', 'PATCH', `/plans/${theirs.id}/items/${kayak.id}`, { bookUrl: 'https://x.test' })).status).toBe(400);

    const tap = await call('', 'GET', kayak.creatorLink.open);
    expect([tap.status, tap.to]).toEqual([302, 'https://www.klook.com/activity/1?aid=nila']);
    expect((await call('', 'GET', kayak.creatorLink.open.replace('klook', 'evil'))).status).toBe(404);
    expect((await call('nila', 'GET', `/me/studio/trips/${trip}`)).body.linkClicks).toBe(1);

    // Booked: nothing more to sell.
    const booked = (await call('dev', 'PATCH', `/plans/${theirs.id}/items/${kayak.id}`, { booking: 'attached', confirmation: 'K1' })).body;
    expect(named(booked, 'Kayak').creatorLink).toBeUndefined();
  });

  it('deletes photos nobody shows any more, and all of them with the account', async () => {
    const photos = app.get(PromoPhotos);
    const loose = await photo('nila');
    const count = () => readdirSync(media).length;
    const before = count();
    await photos.tidy(people.nila.id);
    expect(count()).toBe(before);
    age();
    await photos.tidy(people.nila.id);
    const left = readdirSync(media);
    expect(left).not.toContain(loose.slice('/media/'.length));
    // Two on the trip, one in the note, and Omar's.
    expect(left).toHaveLength(4);

    await app.get(AccountRemovalService).remove({ ...people.nila } as unknown as Profile);
    expect(readdirSync(media)).toHaveLength(1);
    const theirs = (await call('dev', 'GET', '/me/plans')).body[0].id;
    const view = (await call('dev', 'GET', `/plans/${theirs}`)).body;
    expect(view.from).toBeNull();
    expect(named(view, 'Beach hut').creatorLink).toBeUndefined();
    expect(JSON.stringify(view)).not.toMatch(/Nila|\/media\/|aid=nila/);
  });
});
