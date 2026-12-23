import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { PlacesSearch } from '../reels/places-search.js';
import { TripAi } from '../planner/trip-ai.js';
import { StoreService } from '../store/store.service.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-refer-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const dev = { id: '00000000-0000-4000-8000-0000000000b1', username: 'dev', displayName: 'Dev', email: 'd@x.test', role: 'traveler' };
const guide = { about: 'A temple.', expect: ['Heat'], crowd: 'busy' as const, crowdNote: 'Quiet early.', best: 'Early morning', takes: '2 hours', tips: ['Cover shoulders'] };

describe('referrals and place guides over HTTP', () => {
  let app: INestApplication;
  let base = '';
  const written: string[] = [];

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'x-user': 'dev' }) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };

  beforeAll(async () => {
    const guard = (need: boolean) => ({
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        if (request.header('x-user') === 'dev') request.user = dev;
        return !need || !!request.user;
      },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard(true)).overrideGuard(OptionalUserGuard).useValue(guard(false)).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    const blank = { headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null };
    await app.get(StoreService).update((draft) => {
      draft.profiles.push({ ...dev, ...blank } as unknown as Profile);
      draft.profiles.push({ ...blank, id: '00000000-0000-4000-8000-0000000000a1', username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc', socials: [{ platform: 'instagram', url: 'https://www.instagram.com/nila/' }] } as unknown as Profile);
    });
    const ai = app.get(TripAi);
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    vi.spyOn(ai, 'guide').mockImplementation(async (name) => {
      written.push(name);
      return guide;
    });
  });
  afterAll(() => app.close());

  it('takes a referral, follows it to the end, and lets an admin answer', async () => {
    const sent = await call('POST', '/me/referrals', { name: 'Mina', platform: 'instagram', link: '@Mina.Travels', note: 'Great island guides' });
    expect(sent.status).toBe(201);
    expect(sent.body.items).toEqual([expect.objectContaining({ name: 'Mina', stage: 'sent', url: 'https://www.instagram.com/Mina.Travels' })]);
    expect(sent.body.shareUrl).toMatch(/\/join$/);
    expect((await call('POST', '/me/referrals', { name: 'Mina', platform: 'instagram', link: 'https://instagram.com/mina.travels/' })).body.message).toContain('already told us');
    expect((await call('POST', '/me/referrals', { name: 'Nila', platform: 'instagram', link: 'nila' })).body.message).toContain('already on Travelhues');

    expect((await call('GET', '/admin/referrals')).status).toBe(401);
    const admin = { authorization: 'Bearer test-admin' };
    const [row] = (await call('GET', '/admin/referrals', undefined, admin)).body;
    expect(row).toMatchObject({ name: 'Mina', by: 'de***', times: 1, note: 'Great island guides' });
    expect(row).not.toHaveProperty('userId');
    await call('POST', `/admin/referrals/${row.id}/status`, { status: 'contacted' }, admin);
    expect((await call('GET', '/me/referrals')).body.items[0].stage).toBe('contacted');

    await app.get(StoreService).updateCommunity((draft) => {
      draft.waitlist.push({ id: 'w', status: 'pending', createdAt: '', name: 'Mina', country: 'IN', dateOfBirth: '', socials: [{ platform: 'instagram', url: 'https://instagram.com/mina.travels?igsh=1' }], handle: 'mina', bio: '', hobbies: [], countriesTraveled: [] });
    });
    expect((await call('GET', '/me/referrals')).body.items[0].stage).toBe('applied');
    expect((await call('GET', '/me/referrals', undefined, {})).status).toBe(403);
  });

  it('saves the guide with the plan, writes it once, and forgets it when the title changes', async () => {
    const answers = { destination: 'Thailand', month: 'Mar 2027', lengthLabel: '5 to 7 days', who: 'Couple', travellers: 2, budget: 'Comfort', pace: 'Balanced', interests: ['Food'] };
    const plan = (await call('POST', '/plans', { mode: 'self', answers })).body;
    const add = (day: number, title: string, kind = 'Sight') => call('POST', `/plans/${plan.id}/items`, { day, kind, title, ...(kind === 'Sight' ? { place: { placeId: 'wat-pho', lat: 13.7, lng: 100.4 } } : {}) });
    const items = async () => (await call('GET', `/plans/${plan.id}`)).body.days.flatMap((day: any) => day.items) as any[];

    expect((await call('POST', '/planner/place-guide', { name: 'Wat Pho', placeId: 'wat-pho', kind: 'Sight' })).body.guide).toEqual(guide);
    expect((await call('POST', '/planner/place-guide', { name: 'Some hotel', kind: 'Stay' })).body.guide).toBeNull();
    expect((await add(1, 'Wat Pho')).status).toBe(201);
    await vi.waitFor(async () => expect((await items()).find((row) => row.title === 'Wat Pho').details.guide).toEqual(guide));
    await add(2, 'Wat Pho again');
    await add(2, 'Taxi', 'Commute');
    const later = await items();
    expect(later.find((row) => row.title === 'Wat Pho again').details.guide).toEqual(guide);
    expect(later.find((row) => row.title === 'Taxi').details.guide).toBeUndefined();
    expect(written).toEqual(['Wat Pho']);

    const id = later.find((row) => row.title === 'Wat Pho again').id;
    await call('PATCH', `/plans/${plan.id}/items/${id}`, { title: 'Lunch with Riya' });
    expect((await items()).find((row) => row.id === id).details.guide).toBeUndefined();
    const opened = await call('POST', `/plans/${plan.id}/items/${id}/guide`);
    expect(opened.body.days.flatMap((day: any) => day.items).find((row: any) => row.id === id).details.guide).toEqual(guide);
  });

  it('shows what Google knows, and copes when it does not answer', async () => {
    const google = app.get(PlacesSearch);
    const details = vi.spyOn(google, 'details').mockResolvedValue({ id: 'wat-pho', displayName: { text: 'Wat Pho' }, rating: 4.7 });
    expect((await call('POST', '/planner/place', { name: 'Wat Pho', placeId: 'wat-pho' }, {})).body.google).toMatchObject({ rating: 4.7, reviews: [] });
    details.mockRejectedValue(new Error('down'));
    expect((await call('POST', '/planner/place', { name: 'Wat Pho', placeId: 'wat-pho' }, {})).body).toEqual({ google: null });
  });

  it('stops the assistant for the day, but still plans a trip', async () => {
    process.env.AI_DAILY_LIMIT = '1';
    const ai = app.get(TripAi);
    vi.spyOn(ai, 'ask').mockResolvedValue({ answer: 'Yes', changes: [] });
    const [plan] = (await call('GET', '/me/plans')).body;
    expect((await call('POST', `/plans/${plan.id}/ask`, { message: 'Is it hot?' })).body.answer).toBe('Yes');
    expect((await call('GET', '/planner/ai-allowance')).body).toMatchObject({ limit: 1, left: 0 });
    const no = await call('POST', `/plans/${plan.id}/ask`, { message: 'And humid?' });
    expect([no.status, no.body.message]).toEqual([429, expect.stringContaining('after midnight')]);
    const answers = { destination: 'Thailand', month: 'Mar 2027', lengthLabel: '5 to 7 days', who: 'Couple', travellers: 2, budget: 'Comfort', pace: 'Balanced', interests: [] };
    expect((await call('POST', '/planner/drafts', { answers })).status).toBe(200);
    delete process.env.AI_DAILY_LIMIT;
  });
});
