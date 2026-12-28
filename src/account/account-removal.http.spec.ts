import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { fakeStorage } from '../../test/fake-storage.js';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { UserGuard } from '../auth/user.guard.js';
import { CommerceStore } from '../commerce/commerce.store.js';
import { orderFilePath } from '../commerce/order-files.js';
import { FileBackup } from '../file-backup/file-backup.service.js';
import { saveFile } from '../http/sealed-files.js';
import { PartnersStore } from '../partners/partners.store.js';
import { PlannerStore } from '../planner/planner.store.js';
import { PartnerInvitesStore } from '../partner-invites/partner-invites.store.js';
import { ReferralsStore } from '../referrals/referrals.store.js';
import { ReelsStore } from '../reels/reels.store.js';
import { StoreService } from '../store/store.service.js';
import { TripsStore } from '../trips/trips.store.js';

const dir = mkdtempSync(join(tmpdir(), 'th-account-'));
process.env.STORE_PATH = join(dir, 'store.json');
process.env.TRIP_FILES_DIR = join(dir, 'files');
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const people = {
  asha: { id: id(1), username: 'asha', displayName: 'Asha Rao', email: 'asha@x.test', role: 'traveler' as const },
  ben: { id: id(2), username: 'ben', displayName: 'Ben', email: 'ben@x.test', role: 'traveler' as const },
  caro: { id: id(3), username: 'caro', displayName: 'Caro', email: 'caro@x.test', role: 'tcc' as const },
  dina: { id: id(4), username: 'dina', displayName: 'Dina', email: 'dina@x.test', role: 'tcc' as const },
};
type Who = keyof typeof people;
const at = '2026-12-01T00:00:00.000Z';

describe('deleting an account', () => {
  let app: INestApplication;
  let base = '';
  let deleted: string[];
  let failAuth = false;
  let store: StoreService;
  let planner: PlannerStore;
  let commerce: CommerceStore;
  let trips: TripsStore;
  let reels: ReelsStore;

  const remove = async (who: Who) => {
    const response = await fetch(`${base}/me`, { method: 'DELETE', headers: { 'x-user': who } });
    const text = await response.text();
    return { status: response.status, message: text ? (JSON.parse(text).message as string) : '' };
  };
  const plan = (planId: string, owner: Who, extra = {}) => ({ id: planId, ownerId: people[owner].id, title: planId, templateId: null, storySlug: null, inviteCode: '', ...extra }) as never;
  const item = (itemId: string, planId: string, by: Who) => ({ id: itemId, planId, title: itemId, addedBy: people[by].id }) as never;
  const ticket = (fileId: string, planId: string, by: Who) => {
    mkdirSync(join(dir, 'files', 'plans'), { recursive: true });
    writeFileSync(join(dir, 'files', 'plans', fileId), 'ticket');
    return { id: fileId, planId, itemId: 'x', storageName: fileId, uploadedBy: people[by].id } as never;
  };
  const story = (slug: string, owner: Who) =>
    ({ slug, ownerId: people[owner].id, title: slug, summary: '', coverUrl: '', destination: {}, creator: { username: people[owner].username, displayName: people[owner].displayName, bio: '', avatarUrl: '' }, spots: [], itineraries: [], blogs: [] }) as never;
  const order = (orderId: string, status: string, extra = {}) =>
    ({ id: orderId, buyerId: people.asha.id, creatorId: people.caro.id, kind: 'dm', serviceId: 'svc', ref: {}, details: { question: 'My secret' }, amountPaise: 50000, feePaise: 5000, status, ...extra }) as never;
  const ticketExists = (name: string) => existsSync(join(dir, 'files', 'plans', name));

  beforeEach(async () => {
    deleted = [];
    failAuth = false;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const request = context.switchToHttp().getRequest();
          request.user = people[request.header('x-user') as Who];
          app.get(AuthService).assertActive(request.user);
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    app.get(AuthService).deleteAccount = async (userId: string) => {
      if (failAuth) throw new Error('sign-in service is down');
      deleted.push(userId);
    };
    store = app.get(StoreService);
    planner = app.get(PlannerStore);
    commerce = app.get(CommerceStore);
    trips = app.get(TripsStore);
    reels = app.get(ReelsStore);
    await store.update((draft) => {
      draft.profiles = Object.values(people).map((person) => ({
        ...person, headline: 'Hi', bio: 'About me', dateOfBirth: '1990-01-01', country: 'IN', homeAirport: 'BLR', hobbies: ['Food'], countriesTraveled: ['TH'],
        socials: [], avatarUrl: '', coverUrl: '', introVideoUrl: '', hidden: false, disabled: false, deletedAt: null, hasPassword: true, usernameChangedAt: null,
      }));
      draft.stories = [];
    });
    for (const kind of ['plans', 'items', 'files', 'members', 'templates', 'unlocks', 'groups', 'signups', 'travelers', 'packing', 'links', 'reviews', 'bookingEmails', 'bookingSenders', 'notifications', 'videos'] as const) await planner.remove(kind, () => true);
    for (const kind of ['orders', 'messages', 'services', 'kits'] as const) await commerce.remove(kind, () => true);
    for (const kind of ['members', 'expenses', 'messages', 'attachments'] as const) await trips.remove(kind, () => true);
  });

  afterEach(async () => {
    await app.close();
  });

  it('removes a traveler’s trips, tickets and saves, and leaves other people’s trips alone', async () => {
    await planner.put('plans', [plan('mine', 'asha'), plan('theirs', 'ben')]);
    await planner.put('items', [item('i1', 'mine', 'asha'), item('i2', 'theirs', 'asha'), item('i3', 'theirs', 'ben')]);
    await planner.put('members', [{ id: 'm1', planId: 'theirs', userId: people.asha.id } as never, { id: 'm2', planId: 'mine', userId: people.ben.id } as never]);
    await planner.put('files', [ticket('f1', 'mine', 'asha'), ticket('f2', 'theirs', 'asha'), ticket('f3', 'theirs', 'ben')]);
    await reels.put('places', { id: 'p1', userId: people.asha.id } as never);
    await app.get(PartnersStore).addClick({ id: 'c1', ref: 'thclick', userId: people.asha.id, createdAt: at } as never);

    expect((await remove('asha')).status).toBe(204);

    expect(deleted).toEqual([people.asha.id]);
    expect(planner.all('plans').map((row) => row.id)).toEqual(['theirs']);
    expect(planner.all('items').map((row) => [row.id, row.addedBy])).toEqual([['i2', null], ['i3', people.ben.id]]);
    expect(planner.all('members')).toEqual([]);
    expect(planner.all('files').map((row) => row.id)).toEqual(['f3']);
    expect([ticketExists('f1'), ticketExists('f2'), ticketExists('f3')]).toEqual([false, false, true]);
    expect(reels.filter('places', (row) => row.userId === people.asha.id)).toEqual([]);
    expect((await app.get(PartnersStore).clicksByRef(['thclick']))[0].userId).toBeNull();
    const row = store.getProfiles().find((profile) => profile.id === people.asha.id);
    expect(row).toMatchObject({ email: '', displayName: 'Deleted account', bio: '', dateOfBirth: '', homeAirport: '', countriesTraveled: [] });
    expect(JSON.stringify(row)).not.toMatch(/asha/i);
    expect((await remove('asha')).status).toBe(401);
    expect(store.getProfiles().find((profile) => profile.id === people.ben.id)?.displayName).toBe('Ben');
  });

  it('takes their tickets and pictures out of the backup, and nobody else’s', async () => {
    const cloud = await fakeStorage('upload-backup');
    const env = { ...process.env };
    Object.assign(process.env, { FILE_BACKUP: 'on', SUPABASE_URL: cloud.url, SUPABASE_SECRET_KEY: 'made-up', MEDIA_DIR: join(dir, 'media') });
    const backup = new FileBackup();
    try {
      backup.onModuleInit();
      const [mine, theirs] = [`${id(8)}.pdf`, `${id(9)}.pdf`];
      for (const name of [mine, theirs]) await saveFile(join(dir, 'files', 'plans', name), Buffer.from('ticket'));
      const pictures = ['00000000000000a1.jpg', '00000000000000b1.jpg'];
      for (const name of pictures) await saveFile(join(dir, 'media', name), Buffer.from('picture'));
      await store.updateCommunity((draft) => {
        draft.profiles.find((row) => row.id === people.asha.id)!.avatarUrl = `/media/${pictures[0]}`;
        draft.profiles.find((row) => row.id === people.ben.id)!.avatarUrl = `/media/${pictures[1]}`;
      });
      await planner.put('plans', [plan('mine', 'asha'), plan('theirs', 'ben')]);
      await planner.put('files', [mine, theirs].map((name, i) => ({ id: name, planId: ['mine', 'theirs'][i], itemId: 'x', storageName: name, uploadedBy: [people.asha, people.ben][i].id }) as never));
      await backup.settled();
      expect(cloud.files.size).toBe(4);

      expect((await remove('asha')).status).toBe(204);
      await backup.settled();
      expect([...cloud.files.keys()].sort()).toEqual([`media/${pictures[1]}`, `trip-files/plans/${theirs}`]);
    } finally {
      backup.onModuleDestroy();
      process.env = env;
      await cloud.close();
    }
  });

  it('leaves nothing about them in what was added later: travellers, forwarded emails, lists, reviews, notices, referrals', async () => {
    const { asha, ben } = people;
    const mail = (name: string) => join(dir, 'files', 'booking-emails', `${name}.eml`);
    mkdirSync(join(dir, 'files', 'booking-emails'), { recursive: true });
    for (const name of ['e1', 'e2']) writeFileSync(mail(name), 'email');
    await planner.put('plans', [plan('mine', 'asha'), plan('theirs', 'ben')]);
    await planner.put('travelers', [{ id: 't1', ownerId: asha.id, name: 'Asha Rao', passportExpiry: '2030-01-01' } as never, { id: 't2', ownerId: ben.id, name: 'Ben' } as never]);
    await planner.put('packing', [{ id: 'k1', planId: 'theirs', ownerId: asha.id } as never, { id: 'k2', planId: 'mine', ownerId: ben.id } as never, { id: 'k3', planId: 'theirs', ownerId: ben.id } as never]);
    await planner.put('links', [{ id: 'l1', planId: 'theirs', addedBy: asha.id } as never, { id: 'l2', planId: 'theirs', addedBy: ben.id } as never]);
    await planner.put('reviews', [{ id: 'r1', templateId: 'x', userId: asha.id } as never, { id: 'r2', templateId: 'x', userId: ben.id } as never]);
    await planner.put('bookingEmails', [{ id: 'e1', userId: asha.id, hasRaw: true, status: 'ready', bookings: [], receivedAt: at } as never, { id: 'e2', userId: ben.id, hasRaw: true, status: 'ready', bookings: [], receivedAt: at } as never]);
    await planner.put('bookingSenders', [{ id: 's1', userId: asha.id, address: 'asha@x.test', createdAt: at }, { id: 's2', userId: ben.id, address: 'ben@x.test', createdAt: at }]);
    await planner.put('notifications', [{ id: 'n1', userId: asha.id, actorId: null } as never, { id: 'n2', userId: ben.id, actorId: asha.id, title: 'Asha Rao joined' } as never, { id: 'n3', userId: ben.id, actorId: null } as never]);
    const photo = (id: string, planId: string, who: string) => ({ id, planId, uploadedBy: who, onDate: '2027-01-02', caption: '', shared: true, storageName: `${id}.jpg`, createdAt: at }) as never;
    await planner.put('photos', [photo('ph1', 'mine', ben.id), photo('ph2', 'theirs', asha.id), photo('ph3', 'theirs', ben.id)]);
    await planner.put('journalLinks', [{ planId: 'mine', code: 'a' } as never, { planId: 'theirs', code: 'b' } as never]);
    await planner.put('progress', [{ planId: 'mine', startedBy: asha.id } as never, { planId: 'theirs', startedBy: asha.id } as never]);
    await planner.put('dayLogs', [{ id: 'd1', planId: 'mine', closedBy: asha.id } as never, { id: 'd2', planId: 'theirs', closedBy: asha.id } as never]);
    await planner.put('visits', [{ itemId: 'v1', planId: 'mine', markedBy: asha.id } as never, { itemId: 'v2', planId: 'theirs', markedBy: asha.id } as never]);
    await planner.put('passes', [{ userId: asha.id } as never, { userId: ben.id } as never]);
    await planner.put('savedTrips', [{ id: 'v1', userId: asha.id, templateId: 'x', createdAt: at }, { id: 'v2', userId: ben.id, templateId: 'x', createdAt: at }]);
    const referrals = app.get(ReferralsStore);
    for (const [key, who] of [['a', asha.id], ['b', ben.id]]) await referrals.add({ id: key, userId: who, linkKey: key, createdAt: at } as never);

    const invites = app.get(PartnerInvitesStore);
    for (const who of [asha, ben]) {
      await invites.put('mails', { token: who.username, email: who.email, createdAt: at } as never);
      await invites.put('callbacks', { id: who.username, email: who.email, createdAt: at } as never);
    }

    expect((await remove('asha')).status).toBe(204);

    const kinds = ['templates', 'savedTrips', 'passes', 'unlocks', 'plans', 'members', 'stops', 'items', 'checks', 'files', 'links', 'travelers', 'packing', 'videos', 'reviews', 'bookingEmails', 'bookingSenders', 'monthGuides', 'notifications', 'groups', 'signups', 'products', 'offers', 'layouts', 'progress', 'dayLogs', 'visits', 'photos', 'journalLinks'] as const;
    // A kind added to the store has to be thought of here and in the removal.
    expect([...kinds].sort()).toEqual(Object.keys((planner as unknown as { data: object }).data).sort());
    for (const kind of kinds) expect(JSON.stringify(planner.all(kind)), kind).not.toMatch(new RegExp(`${asha.id}|asha`, 'i'));
    expect(['travelers', 'packing', 'links', 'reviews', 'bookingEmails', 'bookingSenders', 'notifications'].map((kind) => planner.all(kind as 'links').map((row) => row.id))).toEqual([['t2'], ['k3'], ['l2'], ['r2'], ['e2'], ['s2'], ['n3']]);
    expect([planner.all('photos').map((row) => row.id), planner.all('journalLinks').map((row) => row.code)]).toEqual([['ph3'], ['b']]);
    expect([planner.all('progress'), planner.all('dayLogs'), planner.all('visits')]).toMatchObject([[{ planId: 'theirs', startedBy: null }], [{ id: 'd2', closedBy: null }], [{ itemId: 'v2', markedBy: null }]]);
    expect([existsSync(mail('e1')), existsSync(mail('e2'))]).toEqual([false, true]);
    expect((await referrals.list()).map((row) => row.id)).toEqual(['b']);
    expect(planner.all('passes').map((row) => row.userId)).toEqual([ben.id]);
    expect(planner.all('savedTrips').map((row) => row.id)).toEqual(['v2']);
    expect([(await invites.list('mails')).map((row) => row.token), (await invites.list('callbacks')).map((row) => row.id)]).toEqual([['ben'], ['ben']]);
  });

  it('waits for paid orders, for the buyer and the creator', async () => {
    await planner.put('plans', plan('mine', 'asha'));
    for (const status of ['paid', 'in_progress', 'delivered']) {
      await commerce.put('orders', order('o1', status));
      expect(await remove('asha')).toMatchObject({ status: 409, message: expect.stringMatching(/not finished/) });
      expect(await remove('caro')).toMatchObject({ status: 409, message: expect.stringMatching(/finish or refund/) });
    }
    expect(deleted).toEqual([]);
    expect(planner.all('plans')).toHaveLength(1);
  });

  it('keeps finished orders as money records without what was written', async () => {
    await commerce.put('orders', [order('o1', 'completed'), order('o2', 'pending_payment')]);
    await commerce.put('messages', [
      { id: 'a', orderId: 'o1', senderId: people.asha.id, body: 'My secret', attachments: [{ name: 'x', url: 'y' }], createdAt: at },
      { id: 'b', orderId: 'o1', senderId: people.caro.id, body: 'Answer', attachments: [], createdAt: at },
    ]);
    expect((await remove('asha')).status).toBe(204);
    expect(commerce.find('orders', (row) => row.id === 'o1')).toMatchObject({ status: 'completed', amountPaise: 50000, details: {} });
    expect(commerce.find('orders', (row) => row.id === 'o2')?.status).toBe('cancelled');
    expect(commerce.all('messages').map((row) => row.body)).toEqual(['Message removed', 'Answer']);
    expect(JSON.stringify(commerce.all('orders'))).not.toContain('secret');
  });

  it('deletes the files they sent to a creator, and what they asked for as a creator', async () => {
    const file = { id: '00000000-0000-4000-8000-0000000000f1', name: 'visa.pdf', mimeType: 'application/pdf', sizeBytes: 5 };
    await saveFile(orderFilePath(file), Buffer.from('%PDF-'));
    await commerce.put('orders', { ...order('o1', 'completed'), details: { question: 'Visa?', fileAsk: { note: 'Your visa', askedAt: at } } });
    await commerce.put('messages', { id: 'a', orderId: 'o1', senderId: people.asha.id, body: '', attachments: [file], createdAt: at });
    expect((await remove('caro')).status).toBe(204);
    expect(commerce.find('orders', (row) => row.id === 'o1')?.details).toEqual({ question: 'Visa?' });
    expect(existsSync(orderFilePath(file))).toBe(true);
    expect((await remove('asha')).status).toBe(204);
    expect(existsSync(orderFilePath(file))).toBe(false);
    expect(commerce.all('messages')[0]).toMatchObject({ body: 'Message removed', attachments: [] });
  });

  it('removes a creator’s page and keeps the trips travelers copied from it', async () => {
    await store.update((draft) => {
      draft.stories = [story('caro-in-krabi', 'caro'), story('dina-in-hanoi', 'dina')];
      draft.glimpses = [{ id: 'g1', creatorId: people.caro.id, username: 'caro' } as never, { id: 'g2', creatorId: people.dina.id, username: 'dina' } as never];
      draft.glimpseComments = [{ id: 'n1', glimpseId: 'g2', userId: people.caro.id } as never];
    });
    await commerce.put('services', { id: 'svc', creatorId: people.caro.id } as never);
    await commerce.put('shares', { id: 'share', creatorId: people.caro.id } as never);
    await planner.put('templates', { id: 't1', creatorId: people.caro.id } as never);
    await planner.put('plans', plan('copy', 'ben', { templateId: 't1' }));
    expect((await remove('caro')).status).toBe(204);
    expect(store.getStories().map((row) => row.slug)).toEqual(['dina-in-hanoi']);
    expect(store.getGlimpses().map((row) => row.id)).toEqual(['g2']);
    expect(store.getGlimpseComments()).toEqual([]);
    expect(commerce.all('services')).toEqual([]);
    expect(commerce.all('shares')).toEqual([]);
    expect(planner.all('templates')).toEqual([]);
    expect(planner.all('plans')).toMatchObject([{ id: 'copy', templateId: null }]);
  });

  it('keeps shared expenses adding up on someone else’s trip', async () => {
    await store.update((draft) => {
      draft.stories = [story('ben-trip', 'ben'), story('ben-other', 'ben')];
    });
    for (const slug of ['ben-trip', 'ben-other']) await trips.put('members', { storySlug: slug, userId: people.asha.id, role: 'editor', addedBy: people.ben.id, createdAt: at });
    await trips.put('expenses', { id: 'e1', storySlug: 'ben-trip', paidBy: people.asha.id, amountPaise: 1000, shares: [] } as never);
    await trips.put('messages', { id: 'm1', storySlug: 'ben-trip', senderId: people.asha.id, kind: 'text', body: 'Call me on 999', attachmentId: '', createdAt: at });
    expect((await remove('asha')).status).toBe(204);
    expect(trips.expenses('ben-trip')).toHaveLength(1);
    expect(trips.membershipsOf(people.asha.id).map((row) => row.storySlug)).toEqual(['ben-trip']);
    expect(trips.messages('ben-trip')[0].body).toBe('Message removed');
  });

  it('a creator with a paid, upcoming group trip has to settle it first', async () => {
    await planner.put('groups', { id: 'gt', creatorId: people.caro.id, title: 'Krabi together', status: 'open', endsOn: '2099-01-10', templateId: null } as never);
    await planner.put('signups', { id: 's1', groupTripId: 'gt', userId: people.ben.id, status: 'deposit', paidPaise: 100 } as never);
    expect(await remove('caro')).toMatchObject({ status: 409, message: expect.stringContaining('Krabi together') });
  });

  it('can be tried again when the sign-in could not be removed', async () => {
    await planner.put('plans', plan('mine', 'asha'));
    failAuth = true;
    expect((await remove('asha')).status).toBe(500);
    expect(store.getProfiles().find((profile) => profile.id === people.asha.id)?.deletedAt).toBeNull();
    failAuth = false;
    expect((await remove('asha')).status).toBe(204);
  });
});
