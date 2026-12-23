import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { AiAllowance } from '../planner/ai-allowance.js';
import { StoreService } from '../store/store.service.js';
import { ControlsService } from './controls.service.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-desk-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const users = {
  dev: { id: '00000000-0000-4000-8000-0000000000b1', username: 'dev', displayName: 'Dev', email: 'devika@x.test', role: 'traveler' as const },
  nila: { id: '00000000-0000-4000-8000-0000000000a1', username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc' as const },
};

describe('the admin desk over HTTP', () => {
  let app: INestApplication;
  let base = '';
  const call = async (who: 'admin' | 'dev' | 'nila' | '', method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(who === 'admin' ? { authorization: 'Bearer test-admin' } : who ? { 'x-user': who } : {}) };
    const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const trip = async (title: string) => {
    const made = await call('nila', 'POST', '/me/studio/trips', { title, country: 'Vietnam', price: 0, freeDays: 1, stops: [{ place: 'Hanoi', nights: 1, stayName: 'Old Quarter hotel', stayPick: 'a', nightly: 3200 }], days: [{ title: 'Hanoi', place: 'Hanoi', items: [] }] });
    expect(made.status).toBe(201);
    if (made.body.status !== 'live') await call('nila', 'PATCH', `/me/studio/trips/${made.body.id}`, { status: 'live' });
    return made.body.id as string;
  };
  const listed = async () => (await call('', 'GET', '/planner/catalog?source=Creators')).body.map((row: any) => row.title) as string[];

  beforeAll(async () => {
    const guard = (need: boolean) => ({
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        const user = users[request.header('x-user') as keyof typeof users];
        if (user) request.user = user;
        return !need || !!user;
      },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard(true)).overrideGuard(OptionalUserGuard).useValue(guard(false)).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    await app.get(StoreService).update((draft) => {
      for (const user of Object.values(users)) draft.profiles.push({ ...user, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
    });
  });
  afterAll(async () => {
    await call('admin', 'PUT', '/admin/desk/costs/Thailand', { perDay: null });
    await app.close();
  });

  it('is only for admins', async () => {
    for (const path of ['', '/people', '/content', '/costs', '/entry-rules', '/ai', '/payouts', '/history']) expect((await call('dev', 'GET', `/admin/desk${path}`)).status).toBe(401);
  });

  it('suspends an account until an admin lifts it, whatever they do', async () => {
    const auth = app.get(AuthService);
    const store = app.get(StoreService);
    const user = users.nila;
    const path = `/admin/desk/people/${user.id}`;
    await trip('Slow Hanoi');
    expect(await listed()).toContain('Slow Hanoi');
    expect((await call('admin', 'POST', `${path}/suspend`, {})).status).toBe(400);
    expect((await call('admin', 'POST', `${path}/suspend`, { reason: 'Copied photos' })).status).toBe(200);
    expect((await call('admin', 'POST', `${path}/suspend`, { reason: 'Again' })).status).toBe(400);
    expect(await listed()).not.toContain('Slow Hanoi');
    await expect(auth.admit(user)).rejects.toThrow('suspended');
    expect(() => auth.assertActive(user)).toThrow('suspended');
    expect(store.getProfiles().find((row) => row.id === user.id)?.disabled).toBe(true);
    const found = (await call('admin', 'GET', '/admin/desk/people?show=suspended')).body;
    expect(found.people).toEqual([expect.objectContaining({ username: 'nila', trips: 1, switchedOff: false, suspended: expect.objectContaining({ reason: 'Copied photos' }) })]);
    expect((await call('admin', 'POST', `${path}/restore`)).status).toBe(200);
    await expect(auth.admit(user)).resolves.toBeUndefined();
    expect(await listed()).toContain('Slow Hanoi');
  });

  it('finds people without showing whole email addresses', async () => {
    const { people, total } = (await call('admin', 'GET', '/admin/desk/people?q=Devika@x.test')).body;
    expect(total).toBe(1);
    expect(people[0]).toMatchObject({ username: 'de***', name: 'D***', email: 'de***@x.test', creator: false });
    expect((await call('admin', 'GET', '/admin/desk/people?q=devika@')).body.total).toBe(0);
    // A creator's name is on their own page.
    expect((await call('admin', 'GET', '/admin/desk/people?q=nila')).body.people[0]).toMatchObject({ username: 'nila', name: 'Nila', email: 'n***@x.test' });
  });

  it('shows personal details only with a reason, and writes down that it did', async () => {
    const path = `/admin/desk/people/${users.dev.id}/unmask`;
    expect((await call('dev', 'POST', path, { reason: 'x' })).status).toBe(401);
    expect((await call('admin', 'POST', path, {})).status).toBe(400);
    expect((await call('admin', 'POST', '/admin/desk/people/nobody/unmask', { reason: 'x' })).status).toBe(404);
    const seen = await call('admin', 'POST', path, { reason: 'Asked us to change their email' });
    expect(seen).toMatchObject({ status: 200, body: { name: 'Dev', username: 'dev', email: 'devika@x.test', country: 'IN' } });
    const [line] = (await call('admin', 'GET', '/admin/desk/history')).body;
    expect(line.text).toBe('Saw the personal details of @de*** (00000000): Asked us to change their email');

    await app.get(StoreService).updateCommunity((draft) => {
      draft.waitlist.push({ id: 'ask1', status: 'pending', createdAt: '2026-12-01T00:00:00.000Z', name: 'Asha Rao', country: 'IN', dateOfBirth: '1994-05-02', socials: [], handle: 'asha', bio: 'Slow trips', hobbies: [], countriesTraveled: [] });
    });
    expect((await call('admin', 'GET', '/admin/waitlist')).body[0]).toMatchObject({ name: 'A*** R***', dateOfBirth: '***', handle: 'asha' });
    expect((await call('admin', 'POST', '/admin/waitlist/ask1/status', { status: 'declined' })).body.name).toBe('A*** R***');
    expect((await call('admin', 'POST', '/admin/desk/waitlist/ask1/unmask', { reason: 'Check their age' })).body).toEqual({ id: 'ask1', name: 'Asha Rao', dateOfBirth: '1994-05-02' });
    // Masked for the desk only: what we hold is whole.
    expect(app.get(StoreService).getWaitlist().find((row) => row.id === 'ask1')?.name).toBe('Asha Rao');
  });

  it('takes a trip down with a reason, keeps it down, and features others', async () => {
    const id = await trip('Wrong trip');
    await trip('Newer trip');
    const down = await call('admin', 'POST', `/admin/desk/content/trips/${id}/take-down`, { reason: 'Unsafe route' });
    expect(down.body.trips.find((row: any) => row.id === id).takenDown.reason).toBe('Unsafe route');
    expect(await listed()).not.toContain('Wrong trip');
    expect((await call('dev', 'GET', `/planner/templates/${id}`)).status).toBe(404);
    const again = await call('nila', 'PATCH', `/me/studio/trips/${id}`, { status: 'live' });
    expect(again.status).toBe(403);
    expect(again.body.message).toContain('Unsafe route');
    expect((await call('admin', 'POST', `/admin/desk/content/trips/${id}/feature`, { on: true })).status).toBe(400);
    await call('admin', 'POST', `/admin/desk/content/trips/${id}/put-back`);
    await call('admin', 'POST', `/admin/desk/content/trips/${id}/feature`, { on: true });
    expect((await listed())[0]).toBe('Wrong trip');
    expect((await call('admin', 'POST', '/admin/desk/content/stories/x/take-down', { reason: 'x' })).status).toBe(404);
  });

  it('takes down group trips and promo items', async () => {
    const group = (await call('nila', 'POST', '/me/studio/groups', { title: 'Hanoi with Nila', startsOn: '2027-03-01', endsOn: '2027-03-06', seats: 8, price: 45000, depositPct: 20 })).body;
    const products = (await call('nila', 'POST', '/me/studio/products', { title: 'Rain jacket', category: 'Gear', url: 'https://example.com/jacket', partner: 'Example', commissionPct: 5 })).body;
    const item = products[0];
    const content = (await call('admin', 'GET', '/admin/desk/content')).body;
    expect([content.groups[0].title, content.products[0].title]).toEqual(['Hanoi with Nila', 'Rain jacket']);
    const { StudioService } = await import('../planner/studio.service.js');
    const studio = app.get(StudioService);
    expect(studio.publicGroup(group.slug).title).toBe('Hanoi with Nila');
    await call('admin', 'POST', `/admin/desk/content/groups/${group.id}/take-down`, { reason: 'Not running' });
    await call('admin', 'POST', `/admin/desk/content/products/${item.id}/take-down`, { reason: 'Broken link' });
    expect(() => studio.publicGroup(group.slug)).toThrow('not found');
    await expect(studio.join(users.dev, group.slug, {})).rejects.toThrow('not taking sign-ups');
    await expect(studio.productClick(item.id)).rejects.toThrow('not found');
    await call('admin', 'POST', `/admin/desk/content/groups/${group.id}/put-back`);
    await call('admin', 'POST', `/admin/desk/content/products/${item.id}/put-back`);
    expect(await studio.productClick(item.id)).toBe('https://example.com/jacket');
  });

  it('changes what a trip costs, for the app at once', async () => {
    const thailand = async () => (await call('', 'GET', '/planner/destinations')).body.find((row: any) => row.name === 'Thailand').budget.levels.map((row: any) => row.perDay);
    const before = await thailand();
    expect((await call('admin', 'PUT', '/admin/desk/costs/Thailand', { perDay: [9000, 8000, 20000] })).status).toBe(400);
    expect((await call('admin', 'PUT', '/admin/desk/costs/Atlantis', { perDay: [1000, 2000, 3000] })).status).toBe(404);
    const saved = await call('admin', 'PUT', '/admin/desk/costs/Thailand', { perDay: [4000, 9000, 21000] });
    expect(saved.body.find((row: any) => row.country === 'Thailand')).toMatchObject({ perDay: [4000, 9000, 21000], ours: before, changed: true });
    expect(await thailand()).toEqual([4000, 9000, 21000]);
    await call('admin', 'PUT', '/admin/desk/costs/Thailand', { perDay: null });
    expect(await thailand()).toEqual(before);
  });

  it('sets AI limits and pauses AI', async () => {
    const allowance = app.get(AiAllowance);
    const { limits } = (await call('admin', 'GET', '/admin/desk/ai')).body;
    expect(limits).toMatchObject({ memberAsks: 40, paused: false });
    await call('admin', 'PUT', '/admin/desk/ai', { ...limits, memberAsks: 1 });
    expect(await allowance.use(users.dev.id, async () => 'ok')).toBe('ok');
    await expect(allowance.check(users.dev.id)).rejects.toThrow("today's 1 AI");
    const { body } = await call('admin', 'PUT', '/admin/desk/ai', { ...limits, paused: true });
    expect(body.today).toMatchObject({ asks: 1, people: 1, top: [{ username: 'de***', asks: 1 }] });
    await expect(allowance.check('203.0.113.9')).rejects.toThrow('taking a break');
    expect((await call('admin', 'PUT', '/admin/desk/ai', { ...limits, memberAsks: 0 })).status).toBe(400);
    await call('admin', 'PUT', '/admin/desk/ai', limits);
  });

  it('shows which rules to check, the numbers, and everything that was changed', async () => {
    const rules = (await call('admin', 'GET', '/admin/desk/entry-rules')).body;
    expect(rules.find((row: any) => row.country === 'Thailand')).toMatchObject({ written: true });
    // Every country people can pick has written rules.
    expect(rules.filter((row: any) => !row.written)).toEqual([]);
    expect(rules.some((row: any) => row.country === 'Kerala')).toBe(false);
    expect((await call('admin', 'GET', '/admin/desk')).body).toMatchObject({ travellers: 1, creators: 1, suspended: 0, takenDown: 0, owed: 0, waiting: 0 });
    expect((await call('admin', 'GET', '/admin/desk')).body.plans.daily).toHaveLength(30);
    const history = (await call('admin', 'GET', '/admin/desk/history')).body.map((row: any) => row.text);
    expect(history[0]).toBe('Turned AI back on');
    expect(history).toContain('Suspended @nila: Copied photos');
    // A restart starts from the same place.
    const saved = JSON.parse(readFileSync(join(dirname(process.env.STORE_PATH!), 'admin-controls.json'), 'utf8'));
    const fresh = new ControlsService();
    await fresh.onModuleInit();
    expect(fresh.all).toEqual(saved);
  });
});
