import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UnauthorizedException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { systemTemplates } from '../planner/planner.catalog.js';
import { PlannerService } from '../planner/planner.service.js';
import { PlannerStore } from '../planner/planner.store.js';
import { instagramHandle, youtubeChannel } from '../partner-invites/channels.js';
import { StoreService } from '../store/store.service.js';
import { RateLimit } from '../maps/rate-limit.js';

const dir = mkdtempSync(join(tmpdir(), 'th-join-'));
process.env.STORE_PATH = join(dir, 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'INVITE_MAIL_FROM', 'SUPADATA_API_KEY', 'RESEND_API_KEY', 'INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET', 'INSTAGRAM_REDIRECT_URL']) delete process.env[key];

describe('joining from an invite', () => {
  let app: INestApplication;
  let base = '';
  let next = 0;
  const mails: { to: string[]; subject: string; html: string; text: string }[] = [];
  const outside: { url: string; init?: RequestInit }[] = [];
  let answers: Record<string, () => Response>;
  const realFetch = globalThis.fetch;

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await realFetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const admin = (method: string, path: string, body?: unknown) => call(method, path, body, { authorization: 'Bearer test-admin' });
  const invite = async (more: object = {}) => {
    const made = await admin('POST', '/admin/invites', { expiresInDays: 7, ...more });
    expect(made.status).toBe(201);
    return made.body.token as string;
  };
  const account = (username: string, email: string, more: object = {}) => ({
    username, email, displayName: 'Asha Rao', password: 'made-up-pass', dateOfBirth: '1995-04-02', country: 'IN', bio: 'I plan slow trips by train and boat.', hobbies: [], countriesTraveled: [],
    socials: [{ platform: 'instagram', url: `https://www.instagram.com/${username}` }], ...more,
  });

  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith(base) && base) return realFetch(input, init);
      outside.push({ url, init });
      if (url === 'https://api.resend.com/emails') {
        mails.push(JSON.parse(String(init!.body)));
        return Response.json({ id: 'x' });
      }
      const answer = Object.entries(answers).find(([start]) => url.startsWith(start));
      if (!answer) throw new Error(`Unexpected call to ${url}`);
      return answer[1]();
    });
    vi.spyOn(RateLimit.prototype, 'take').mockImplementation(() => undefined);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    const auth = app.get(AuthService);
    vi.spyOn(auth, 'createAccount').mockImplementation(async (input) => ({ accessToken: input.username, refreshToken: '', user: { id: `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`, email: input.email, username: input.username, displayName: input.displayName, role: 'tcc' } }) as any);
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  beforeEach(() => {
    mails.length = 0;
    outside.length = 0;
    answers = {};
    process.env.RESEND_API_KEY = 'made-up-for-tests';
  });
  afterEach(() => {
    for (const key of ['SUPADATA_API_KEY', 'INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET', 'INSTAGRAM_REDIRECT_URL']) delete process.env[key];
  });
  afterAll(() => app.close());

  it('fills in what the admin knew, and trusts the address it emailed', async () => {
    const token = await invite({ email: 'asha@example.com', name: 'Asha Rao', country: 'in', instagram: 'https://instagram.com/Asha.Travels/', youtube: '@ashatravels' });
    const { body } = await call('GET', `/invites/${token}`);
    expect(body).toMatchObject({ email: { email: 'asha@example.com', proven: true }, known: { name: 'Asha Rao', country: 'IN', instagram: 'asha.travels', youtube: '@ashatravels' }, channels: [], connect: { instagram: false } });
    expect((await call('POST', `/invites/${token}/email`, { email: 'Asha@Example.com' })).body).toEqual({ checked: true, sent: false });
    expect((await admin('POST', '/admin/invites', { expiresInDays: 7, country: 'XX' })).status).toBe(400);
    expect((await admin('POST', '/admin/invites', { expiresInDays: 7, instagram: 'two words' })).status).toBe(400);
  });

  it('sends a code to any other address, and needs it', async () => {
    const token = await invite({ email: 'first@example.com' });
    mails.length = 0;
    expect((await call('POST', `/invites/${token}/email`, { email: 'other@example.com' })).body).toEqual({ checked: false, sent: true });
    expect(mails[0].to).toEqual(['other@example.com']);
    const code = mails[0].subject.slice(0, 6);
    expect(code).toMatch(/^\d{6}$/);
    expect(mails[0].html).toContain(code);
    expect(mails[0].html).not.toMatch(/\{\{|button -->/);
    expect((await call('POST', `/invites/${token}/email`, { email: 'other@example.com' })).status).toBe(429);

    const wrong = code === '000000' ? '111111' : '000000';
    expect((await call('POST', `/invites/${token}/email/check`, { email: 'other@example.com', code: wrong })).status).toBe(400);
    expect((await call('POST', `/invites/${token}/redeem`, account('othera', 'other@example.com'))).status).toBe(400);
    expect((await call('POST', `/invites/${token}/email/check`, { email: 'other@example.com', code })).body).toEqual({ checked: true });
    expect((await call('POST', `/invites/${token}/redeem`, account('othera', 'other@example.com', { emailCode: code }))).status).toBe(201);
    expect((await admin('GET', '/admin/desk/applications')).body.find((row: any) => row.username === 'othera').emailChecked).toBe(true);
  });

  it('stops after five wrong codes', async () => {
    const token = await invite();
    await call('POST', `/invites/${token}/email`, { email: 'guess@example.com' });
    const code = mails[0].subject.slice(0, 6);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) await call('POST', `/invites/${token}/email/check`, { email: 'guess@example.com', code: wrong });
    expect((await call('POST', `/invites/${token}/email/check`, { email: 'guess@example.com', code })).status).toBe(400);
  });

  it('keeps a new creator out of sight until an admin approves', async () => {
    const token = await invite({ email: 'mira@example.com' });
    const made = await call('POST', `/invites/${token}/redeem`, account('mira', 'mira@example.com', { offers: ['trips', 'nonsense'] }));
    expect(made.status).toBe(201);
    expect(made.body.approval).toEqual({ status: 'pending', reason: '' });
    expect((await call('GET', `/invites/${token}`)).status).toBe(410);
    const hiddenEverywhere = async (status: number) => {
      expect((await call('GET', '/profiles/mira')).status).toBe(status);
      expect((await call('GET', '/creators/mira/storefront')).status).toBe(status);
      expect((await call('GET', '/creators/mira/page')).status).toBe(status);
      expect((await call('GET', '/planner/templates/mira-trip')).status).toBe(status);
      expect((await call('GET', '/creators?q=mira')).body.items.some((row: any) => row.username === 'mira')).toBe(status === 200);
      expect(app.get(PlannerService).liveTemplates().some((row) => row.slug === 'mira-trip')).toBe(status === 200);
    };
    const { id } = made.body.user;
    await app.get(PlannerStore).put('templates', { ...systemTemplates[0], id: 'mira-trip-id', slug: 'mira-trip', creatorId: id, status: 'live', pricePaise: 0 });
    await hiddenEverywhere(404);

    const [row] = (await admin('GET', '/admin/desk/applications')).body.filter((item: any) => item.username === 'mira');
    expect(row).toMatchObject({ status: 'pending', emailChecked: true, offers: ['trips'], email: 'mi***@example.com', channels: [{ platform: 'instagram', handle: 'mira', followers: null, connected: false }] });
    expect((await admin('GET', '/admin/desk')).body.applications).toBeGreaterThan(0);

    mails.length = 0;
    expect((await admin('POST', `/admin/desk/applications/${row.id}/decline`, {})).status).toBe(400);
    const no = await admin('POST', `/admin/desk/applications/${row.id}/decline`, { reason: 'Add a few trips first' });
    expect(no.body.emailed).toBe(true);
    expect(mails[0].text).toContain('Add a few trips first');
    await hiddenEverywhere(404);

    const yes = await admin('POST', `/admin/desk/applications/${row.id}/approve`);
    expect(yes.status).toBe(200);
    expect(mails[1].subject).toBe('Asha, you are approved on Travelhues');
    await hiddenEverywhere(200);
    expect((await admin('POST', `/admin/desk/applications/${row.id}/approve`)).status).toBe(400);
    const { body: history } = await admin('GET', '/admin/desk/history');
    expect(history.slice(0, 2).map((line: any) => line.text)).toEqual(['Approved the creator @mira', 'Declined the creator @mira: Add a few trips first']);
  });

  describe('with a traveller account already', () => {
    const traveller = async (id: string, email: string) => {
      const store = app.get(StoreService);
      await store.updateCommunity((draft) => {
        draft.profiles.push({ ...structuredClone(draft.profiles[0]), id, email, role: 'traveler', username: `old-${id.slice(-3)}`, displayName: 'Old Name', bio: '', homeAirport: 'BLR', hobbies: ['Food'], countriesTraveled: ['NP'], socials: [], deletedAt: null, disabled: false });
      });
      await store.update((draft) => {
        draft.stories.push({ slug: `private-${id.slice(-3)}`, title: 'Our own trip', summary: '', coverUrl: '', ownerId: id, destination: { name: 'Goa', country: 'IN' }, creator: { username: `old-${id.slice(-3)}`, displayName: 'Old Name', bio: '', avatarUrl: '' }, spots: [], itineraries: [], blogs: [] } as any);
      });
      return { id, email, role: 'traveler' as const, username: `old-${id.slice(-3)}`, displayName: 'Old Name' };
    };
    let made: any;
    beforeAll(() => {
      const auth = app.get(AuthService);
      made = vi.spyOn(auth, 'makeCreator').mockResolvedValue();
      vi.spyOn(auth, 'syncProfile').mockResolvedValue();
      vi.spyOn(auth, 'login').mockImplementation(async (body: any) => {
        if (body.password !== 'made-up-pass') throw new UnauthorizedException('Email or password was not accepted');
        const row = app.get(StoreService).getProfiles().find((item) => item.email === body.email)!;
        return { accessToken: 'fresh', refreshToken: 'r', user: { id: row.id, email: row.email!, role: 'traveler', username: row.username, displayName: row.displayName } };
      });
    });
    beforeEach(() => made.mockClear());

    it('gives the same account a creator side, and keeps older trips private', async () => {
      const id = '00000000-0000-4000-8000-000000000901';
      await traveller(id, 'both@example.com');
      const token = await invite();
      const wrong = await call('POST', `/invites/${token}/redeem`, account('both', 'both@example.com', { password: 'not-the-one' }));
      expect(wrong.status).toBe(409);
      expect(app.get(StoreService).getProfiles().find((row) => row.id === id)!.role).toBe('traveler');
      expect(made).not.toHaveBeenCalled();

      const done = await call('POST', `/invites/${token}/redeem`, account('both', 'both@example.com'));
      expect(done.status).toBe(201);
      expect(done.body).toMatchObject({ accessToken: 'fresh', user: { id, role: 'tcc', username: 'both' }, approval: { status: 'pending' } });
      expect(made).toHaveBeenCalledWith(id);
      const rows = app.get(StoreService).getProfiles().filter((row) => row.email === 'both@example.com');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ role: 'tcc', homeAirport: 'BLR', hobbies: ['Food'], countriesTraveled: ['NP'] });
      expect((await call('POST', `/invites/${token}/redeem`, account('again', 'both@example.com'))).status).toBe(410);

      expect((await admin('POST', `/admin/desk/applications/${id}/approve`)).status).toBe(200);
      const page = await call('GET', '/profiles/both');
      expect(page.status).toBe(200);
      const front = await call('GET', '/creators/both/storefront');
      const all = await call('GET', '/stories');
      for (const seen of [page, front, all]) expect(JSON.stringify(seen.body)).not.toContain('Our own trip');
      expect((await call('GET', '/stories/private-901')).status).toBe(404);
    });

    it('asks no password of someone signed in', async () => {
      const id = '00000000-0000-4000-8000-000000000902';
      const user = await traveller(id, 'inside@example.com');
      const verify = vi.spyOn(app.get(AuthService), 'verify').mockResolvedValue(user);
      const token = await invite({ email: 'someone.else@example.com' });
      const done = await call('POST', `/invites/${token}/redeem`, account('inside', '', { password: '' }), { authorization: 'Bearer theirs' });
      verify.mockRestore();
      expect(done.status).toBe(201);
      expect(done.body).toMatchObject({ accessToken: 'theirs', user: { id, role: 'tcc', email: 'inside@example.com' } });
      const next = await invite();
      expect((await call('POST', `/invites/${next}/redeem`, account('inside2', 'inside@example.com'))).status).toBe(409);
    });
  });

  it('says when an address is taken or was never checked', async () => {
    const token = await invite();
    expect((await call('POST', `/invites/${token}/email`, { email: 'mira@example.com' })).status).toBe(409);
    expect((await call('GET', `/invites/${token}/handles/mira`)).body.available).toBe(false);
    expect((await call('GET', `/invites/${token}/handles/mira2`)).body.available).toBe(true);
    delete process.env.RESEND_API_KEY;
    expect((await call('POST', `/invites/${token}/email`, { email: 'nocode@example.com' })).body).toEqual({ checked: false, sent: false });
    expect((await call('POST', `/invites/${token}/redeem`, account('nocode', 'nocode@example.com'))).status).toBe(201);
    expect((await admin('GET', '/admin/desk/applications')).body.find((row: any) => row.username === 'nocode').emailChecked).toBe(false);
  });

  it('reads YouTube numbers, and goes on without them', async () => {
    const token = await invite();
    expect((await call('POST', `/invites/${token}/youtube`, { channel: 'youtube.com/@slowtrips' })).body).toEqual({ handle: '@slowtrips', channel: null });
    process.env.SUPADATA_API_KEY = 'made-up';
    answers['https://api.supadata.ai/v1/youtube/channel'] = () => Response.json({ id: 'UC1', name: 'Slow trips', subscriberCount: 48200, videoCount: 61 });
    expect((await call('POST', `/invites/${token}/youtube`, { channel: 'https://www.youtube.com/@slowtrips' })).body.channel).toMatchObject({ name: 'Slow trips', followers: 48200, posts: 61, connected: false });
    expect(outside.at(-1)!.url).toBe('https://api.supadata.ai/v1/youtube/channel?id=%40slowtrips');
    answers['https://api.supadata.ai/v1/youtube/channel'] = () => new Response('{}', { status: 404 });
    expect((await call('POST', `/invites/${token}/youtube`, { channel: '@nobodyhere' })).status).toBe(400);
    expect((await call('GET', `/invites/${token}`)).body.channels).toHaveLength(1);
  });

  it('connects Instagram once per try, and never keeps its token', async () => {
    const token = await invite();
    expect((await call('POST', `/invites/${token}/instagram`)).status).toBe(503);
    Object.assign(process.env, { INSTAGRAM_APP_ID: '123', INSTAGRAM_APP_SECRET: 'made-up-secret', INSTAGRAM_REDIRECT_URL: 'https://app.travelhues.in/join/instagram' });
    const start = async () => new URL((await call('POST', `/invites/${token}/instagram`)).body.url);
    const url = await start();
    expect(url.origin + url.pathname).toBe('https://www.instagram.com/oauth/authorize');
    expect(url.searchParams.get('scope')).toBe('instagram_business_basic');
    expect(url.href).not.toContain(token);
    expect(url.href).not.toContain('made-up-secret');

    answers = {
      'https://api.instagram.com/oauth/access_token': () => Response.json({ data: [{ access_token: 'IG-SECRET', user_id: '1' }] }),
      'https://graph.instagram.com/v27.0/me?': () => Response.json({ username: 'ivy.goes', name: 'Ivy', followers_count: 12400, media_count: 210 }),
      'https://graph.instagram.com/v27.0/me/media': () => Response.json({ data: [{ like_count: 300 }, { like_count: 500 }, { like_count: 9000 }, { id: 'hidden' }] }),
    };
    const state = url.searchParams.get('state');
    expect((await call('POST', '/invites/instagram/finish', { code: 'abc', state })).body).toEqual({ token, connected: true });
    expect((await call('POST', '/invites/instagram/finish', { code: 'abc', state })).status).toBe(410);
    expect((await call('GET', `/invites/${token}`)).body.channels[0]).toMatchObject({ handle: 'ivy.goes', followers: 12400, posts: 210, likes: 500, connected: true });

    // They said no, or Instagram failed: they can go on.
    expect((await call('POST', '/invites/instagram/finish', { state: (await start()).searchParams.get('state') })).body.connected).toBe(false);
    answers['https://api.instagram.com/oauth/access_token'] = () => new Response('{}', { status: 400 });
    expect((await call('POST', '/invites/instagram/finish', { code: 'x', state: (await start()).searchParams.get('state') })).body.connected).toBe(false);

    await call('POST', `/invites/${token}/redeem`, account('ivy', 'ivy@example.com', { socials: [{ platform: 'instagram', url: 'https://www.instagram.com/ivy.goes' }] }));
    const { body } = await admin('GET', '/admin/desk/applications');
    expect(body.find((row: any) => row.username === 'ivy').channels[0]).toMatchObject({ followers: 12400, connected: true });
    for (const file of ['partner-invites.json', 'admin-controls.json']) expect(readFileSync(join(dir, file), 'utf8')).not.toContain('IG-SECRET');
    expect(readFileSync(join(dir, 'partner-invites.json'), 'utf8')).not.toContain(token);
  });

  it('reads names and links the same way', () => {
    expect(instagramHandle('@Asha.Rao')).toBe('asha.rao');
    expect(instagramHandle('https://www.instagram.com/asha/?hl=en')).toBe('asha');
    expect(youtubeChannel('https://m.youtube.com/@asha?x=1')).toBe('@asha');
    expect(youtubeChannel('https://youtube.com/channel/UC1234567890123456789012')).toBe('channel/UC1234567890123456789012');
    expect(() => youtubeChannel('a b')).toThrow();
  });
});
