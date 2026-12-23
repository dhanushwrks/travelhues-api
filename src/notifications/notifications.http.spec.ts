import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { OrdersService } from '../commerce/orders.service.js';
import type { Profile } from '../people/people.types.js';
import { PlannerStore } from '../planner/planner.store.js';
import { StoreService } from '../store/store.service.js';
import { NotificationsService } from './notifications.service.js';
import { TripReminders } from './trip-reminders.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-notes-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-notes-files-'));
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

type Person = { id: string; displayName: string; role: 'traveler' | 'tcc' };
const people: Record<string, Person> = {
  dev: { id: '00000000-0000-4000-8000-0000000000b1', displayName: 'Dev Rao', role: 'traveler' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', displayName: 'Meera Iyer', role: 'traveler' },
  zoya: { id: '00000000-0000-4000-8000-0000000000e1', displayName: 'Zoya K', role: 'traveler' },
  aarav: { id: '00000000-0000-4000-8000-0000000000a1', displayName: 'Aarav Shah', role: 'tcc' },
};

describe('notifications', () => {
  let app: INestApplication;
  let base = '';
  let planner: PlannerStore;
  let reminders: TripReminders;

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const said = await response.text();
    return { status: response.status, body: (said ? JSON.parse(said) : null) as any };
  };
  const inbox = async (who: string) => (await call(who, 'GET', '/me/notifications')).body;
  const titles = async (who: string) => (await inbox(who)).items.map((row: any) => row.title);
  const newPlan = async (startDate = '2027-03-06', endDate = '2027-03-10', who = 'dev') =>
    (await call(who, 'POST', '/plans', { mode: 'self', answers: { destination: 'Thailand', areas: ['Bangkok'], dateMode: 'specific', startDate, endDate, who: 'Couple' } })).body;
  const together = async (who = 'meera', role = 'editor') => {
    const plan = await newPlan();
    const shared = (await call('dev', 'PUT', `/plans/${plan.id}/invite`, { on: true, role })).body;
    const { code } = shared.share.invite;
    await call(who, 'POST', `/plan-invites/${code}/join`);
    return plan;
  };
  /** 10 in the morning in India. */
  const morning = (date: string) => new Date(`${date}T04:30:00Z`);
  const made = (planId: string, createdAt: string) => planner.put('plans', { ...planner.find('plans', (row) => row.id === planId)!, createdAt });

  beforeAll(async () => {
    const guard = (optional: boolean) => ({
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        const user = people[request.header('x-user') ?? ''];
        if (user) request.user = user;
        return optional || !!user;
      },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard(false)).overrideGuard(OptionalUserGuard).useValue(guard(true)).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    planner = app.get(PlannerStore);
    reminders = app.get(TripReminders);
    await app.get(StoreService).update((draft) => {
      for (const [username, person] of Object.entries(people)) {
        draft.profiles.push({ ...person, username, email: `${username}@x.test`, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
      }
    });
  });
  afterEach(async () => {
    await planner.remove('plans', () => true);
    await planner.remove('notifications', () => true);
  });
  afterAll(() => app?.close());

  it('is for signed-in people', async () => {
    expect((await call('', 'GET', '/me/notifications')).status).toBe(403);
    expect(await inbox('dev')).toEqual({ unread: 0, items: [] });
    expect((await call('dev', 'POST', '/me/notifications/read', {})).status).toBe(400);
  });

  it('tells the others what one person changed, in one line until it is read', async () => {
    const plan = await together();
    expect((await inbox('dev')).items).toMatchObject([{ kind: 'trip_people', title: `Meera joined ${plan.title}`, go: `/trips/plan/${plan.id}`, by: { name: 'Meera Iyer' }, read: false }]);
    await call('dev', 'POST', '/me/notifications/read', { all: true });

    const add = (title: string, kind = 'Sight') => call('meera', 'POST', `/plans/${plan.id}/items`, { day: 1, kind, title });
    const added = (await add('Wat Pho')).body;
    expect((await inbox('dev')).items[0]).toMatchObject({ kind: 'trip_change', title: `Meera changed ${plan.title}`, body: 'Added Wat Pho to Day 1' });
    await add('Call the hotel, room 12', 'Note');
    const now = await inbox('dev');
    expect(now.unread).toBe(1);
    expect(now.items[0].body).toBe('Added a note to Day 1, and 1 more change');
    // Meera did it: Meera is not told.
    expect(await titles('meera')).toEqual([]);

    // Opening the trip reads it; the next change is a new line.
    expect((await call('dev', 'POST', '/me/notifications/read', { topic: `trip:${plan.id}` })).body.unread).toBe(0);
    const item = added.days[0].items.find((row: any) => row.title === 'Wat Pho');
    await call('meera', 'PATCH', `/plans/${plan.id}/items/${item.id}`, { day: 2 });
    const later = await inbox('dev');
    expect(later).toMatchObject({ unread: 1 });
    expect(later.items[0].body).toBe('Moved Wat Pho to Day 2');
    expect(later.items).toHaveLength(3);
  });

  it('says nothing about a trip nobody shares', async () => {
    const plan = await newPlan();
    await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 1, kind: 'Sight', title: 'Wat Pho' });
    expect(planner.all('notifications')).toHaveLength(0);
  });

  it('follows people on and off a trip, and forgets a deleted one', async () => {
    const plan = await together();
    await call('dev', 'PATCH', `/plans/${plan.id}/people/${people.meera.id}`, { role: 'viewer' });
    expect(await titles('meera')).toEqual([`You can now only look at ${plan.title}`]);
    await call('dev', 'DELETE', `/plans/${plan.id}/people/${people.meera.id}`);
    expect((await inbox('meera')).items).toMatchObject([{ title: `You are no longer on ${plan.title}`, go: '/trips' }]);

    const other = await together('zoya');
    await call('zoya', 'DELETE', `/plans/${other.id}/people/${people.zoya.id}`);
    expect(await titles('dev')).toContain(`Zoya left ${other.title}`);
    const third = await together('zoya');
    await call('dev', 'POST', `/plans/${third.id}/items`, { day: 1, kind: 'Sight', title: 'Wat Pho' });
    await call('dev', 'DELETE', `/plans/${third.id}`);
    expect((await inbox('zoya')).items).toMatchObject([{ title: `Dev deleted ${third.title}` }]);
    expect(planner.filter('notifications', (row) => row.topic === `trip:${third.id}`)).toHaveLength(0);
  });

  it('keeps to its own person', async () => {
    const plan = await together();
    const [line] = (await inbox('dev')).items;
    await call('meera', 'POST', '/me/notifications/read', { id: line.id });
    await call('meera', 'POST', '/me/notifications/read', { topic: `trip:${plan.id}` });
    expect((await inbox('dev')).unread).toBe(1);
    expect((await call('dev', 'POST', '/me/notifications/read', { id: line.id })).body.unread).toBe(0);
  });

  it('counts down to a trip, once a step', async () => {
    const plan = await newPlan();
    await made(plan.id, '2027-02-10T03:00:00.000Z');
    await reminders.sweep(morning('2027-02-10'));
    // Just made: they know.
    expect((await titles('dev')).filter((row: string) => row.includes('is in'))).toEqual([]);
    await made(plan.id, '2027-01-01T00:00:00.000Z');
    await reminders.sweep(morning('2027-02-10'));
    await reminders.sweep(morning('2027-02-11'));
    const countdown = (await inbox('dev')).items.filter((row: any) => row.title.includes('is in'));
    expect(countdown).toMatchObject([{ title: `${plan.title} is in 24 days`, go: `/trips/plan/${plan.id}?tab=checks` }]);
    expect(countdown[0].body).toMatch(/^\d+ things left before you go\. Next: /);
  });

  it('says when the arrival card opens, and nothing at night', async () => {
    const plan = await newPlan();
    await made(plan.id, '2027-01-01T00:00:00.000Z');
    await reminders.sweep(new Date('2027-03-02T20:00:00Z'));
    expect(await titles('dev')).toEqual([]);
    await reminders.sweep(morning('2027-03-03'));
    const opened = (await inbox('dev')).items.filter((row: any) => row.title.startsWith('You can do this now'));
    expect(opened).toHaveLength(1);
    expect(opened[0].title).toMatch(/arrival card/i);
    await reminders.sweep(morning('2027-03-05'));
    expect(await titles('dev')).toContain(`${plan.title} starts tomorrow`);
    const before = (await inbox('dev')).items.length;
    await reminders.sweep(morning('2027-03-05'));
    expect((await inbox('dev')).items).toHaveLength(before);
  });

  it('asks for a review after a trip made from a creator', async () => {
    const plan = await newPlan();
    await planner.put('templates', { id: 'kayak-week', slug: 'kayak-week', title: 'Kayak week', status: 'live', creatorId: people.aarav.id } as any);
    await planner.put('plans', { ...planner.find('plans', (row) => row.id === plan.id)!, templateId: 'kayak-week' });
    await reminders.sweep(morning('2027-03-10'));
    expect(await titles('dev')).toEqual([]);
    await reminders.sweep(morning('2027-03-11'));
    expect((await inbox('dev')).items).toMatchObject([{ kind: 'trip_review', title: `How was ${plan.title}?`, body: "Say how Aarav's plan worked for you", go: '/t/kayak-week' }]);
    await call('dev', 'PUT', '/planner/templates/kayak-week/review', { rating: 5 });
    await planner.remove('templates', (row) => row.id === 'kayak-week');
  });

  it('keeps 100 lines a person and drops old ones', async () => {
    const notifications = app.get(NotificationsService);
    for (let i = 0; i < 103; i++) await notifications.tell(people.dev.id, { kind: 'reel', topic: `reel:${i}`, title: `Reel ${i}`, go: '/' });
    expect((await inbox('dev')).items).toHaveLength(100);
    await notifications.clean(Date.now() + 61 * 86_400_000);
    expect(await inbox('dev')).toEqual({ unread: 0, items: [] });
  });

  it('never fails what it tells about', async () => {
    const put = vi.spyOn(planner, 'put').mockImplementationOnce(() => Promise.reject(new Error('no such table')));
    await expect(app.get(NotificationsService).tell(people.dev.id, { kind: 'reel', topic: 'reel:1', title: 'Reel', go: '/' })).resolves.toBeUndefined();
    put.mockRestore();
    await app.get(NotificationsService).tell(people.dev.id, { kind: 'reel', topic: 'reel:1', title: 'Reel', go: '/' });
    expect(await titles('dev')).toEqual(['Reel']);
  });

  it('reminds nobody about an order that is closed', async () => {
    await app.get(OrdersService).sweep();
    expect(planner.all('notifications')).toHaveLength(0);
  });
});
