import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { CallbacksService } from './callbacks.service.js';
import { asPhone, parseCallback } from './partner-invites.parse.js';
import { PartnerInvitesStore } from './partner-invites.store.js';

const dir = mkdtempSync(join(tmpdir(), 'th-invites-'));
process.env.STORE_PATH = join(dir, 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'RESEND_API_KEY', 'INVITE_MAIL_FROM']) delete process.env[key];

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const ask = (more: object = {}) => ({ name: 'Asha Rao', phone: '98765 43210', email: 'Asha@Example.com', day: today(), slot: 'evening', timeZone: 'Asia/Kolkata', note: 'After six', consent: true, ...more });

describe('partner invites over HTTP', () => {
  let app: INestApplication;
  let base = '';
  let answer: () => Response | Promise<Response>;
  const sent: { headers: Record<string, string>; body: any }[] = [];
  const realFetch = globalThis.fetch;

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { authorization: 'Bearer test-admin' }) => {
    const response = await realFetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const invite = (body: object = {}) => call('POST', '/admin/invites', { expiresInDays: 7, ...body });

  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url) !== 'https://api.resend.com/emails') return realFetch(url, init);
      sent.push({ headers: init!.headers as Record<string, string>, body: JSON.parse(String(init!.body)) });
      return answer();
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  beforeEach(() => {
    sent.length = 0;
    process.env.RESEND_API_KEY = 'made-up-for-tests';
    answer = () => Response.json({ id: 'x' });
  });
  afterAll(() => app.close());

  it('emails the creator when the invite is made, and hides the address afterwards', async () => {
    const made = await invite({ email: ' Asha@Example.com ', name: 'Asha Rao' });
    expect(made.status).toBe(201);
    expect(made.body.mail).toMatchObject({ state: 'sent', sends: 1, to: 'as***@example.com' });
    expect(sent).toHaveLength(1);
    const { body, headers } = sent[0];
    expect(body).toMatchObject({ from: 'Travelhues <partner-invites@travelhues.in>', to: ['asha@example.com'], subject: 'Asha, your early access to Travelhues' });
    expect(headers['idempotency-key']).not.toContain(made.body.token);
    for (const part of [body.html, body.text]) {
      expect(part).toContain(made.body.url);
      expect(part).toContain(`/partners?invite=${made.body.token}#call`);
      expect(part).toContain('/get/android');
      expect(part).toContain('/get/ios');
      expect(part).not.toMatch(/\{\{|undefined/);
    }
    const list = await call('GET', '/admin/invites');
    expect(list.body.find((row: any) => row.token === made.body.token).mail).toMatchObject({ state: 'sent' });
    expect(JSON.stringify(list.body)).not.toMatch(/asha@/i);
  });

  it('tells the admin what is missing by name, never a value, and sends a test', async () => {
    process.env.INSTAGRAM_APP_SECRET = 'made-up-secret';
    process.env.INSTAGRAM_REDIRECT_URL = 'https://elsewhere.example/join/instagram';
    try {
      const setup = await call('GET', '/admin/creator-setup');
      expect(setup.body.email).toEqual({ missing: [], from: 'Travelhues <partner-invites@travelhues.in>' });
      expect(setup.body.instagram).toMatchObject({ missing: ['INSTAGRAM_APP_ID'], wrongReturnUrl: true, returnUrl: `${setup.body.siteUrl}/join/instagram` });
      expect(JSON.stringify(setup.body)).not.toMatch(/made-up/);
      expect((await call('GET', '/admin/creator-setup', undefined, {})).status).toBe(401);
    } finally {
      delete process.env.INSTAGRAM_APP_SECRET;
      delete process.env.INSTAGRAM_REDIRECT_URL;
    }
    const test = (email: string) => call('POST', '/admin/creator-setup/test-email', { email });
    expect((await test('me@example.com')).body).toEqual({ sent: true });
    expect(sent[0].body).toMatchObject({ to: ['me@example.com'], subject: 'Travelhues test email' });
    expect((await test('not an address')).status).toBe(400);
    answer = () => Response.json({ name: 'validation_error' }, { status: 403 });
    expect((await test('me@example.com')).body.message).toMatch(/refused our key/);
    delete process.env.RESEND_API_KEY;
    expect((await test('me@example.com')).body.message).toMatch(/not switched on/);
    expect((await call('GET', '/admin/creator-setup')).body.email.missing).toEqual(['RESEND_API_KEY']);
    expect((await call('GET', '/admin/desk')).body.emailOn).toBe(false);
  });

  it('does not let a name write into the page', async () => {
    await invite({ email: 'b@example.com', name: '<img/src=x>' });
    expect(sent[0].body.html).not.toContain('<img/src=x>');
    expect(sent[0].body.html).toContain('&#60;img/src=x&#62;');
  });

  it('is only a link without an address, and refuses a wrong one before making the invite', async () => {
    expect((await invite()).body.mail).toBeNull();
    const before = (await call('GET', '/admin/invites')).body.length;
    expect((await invite({ email: 'asha at example' })).status).toBe(400);
    expect((await call('GET', '/admin/invites')).body).toHaveLength(before);
    expect(sent).toHaveLength(0);
  });

  it('keeps the invite when the email cannot go, says why, and tries again', async () => {
    answer = () => Response.json({ name: 'validation_error' }, { status: 403 });
    const made = (await invite({ email: 'c@example.com', name: 'Cara' })).body;
    expect(made.mail).toMatchObject({ state: 'failed', sends: 0, problem: expect.stringMatching(/refused our key/) });
    expect((await call('GET', `/invites/${made.token}`)).status).toBe(200);

    answer = () => Response.json({ id: 'x' });
    expect((await call('POST', `/admin/invites/${made.token}/send`, { email: 'cara@example.com' })).body).toMatchObject({ state: 'sent', sends: 1, to: 'ca***@example.com' });
    expect(sent.at(-1)!.body).toMatchObject({ to: ['cara@example.com'], subject: expect.stringMatching(/^Cara,/) });
    expect((await call('POST', `/admin/invites/${made.token}/send`, {})).status).toBe(429);
  });

  it('says so when no mail service is set up', async () => {
    delete process.env.RESEND_API_KEY;
    expect((await invite({ email: 'd@example.com' })).body.mail).toMatchObject({ state: 'off', sends: 0 });
    expect(sent).toHaveLength(0);
  });

  it('forgets the address with the invite', async () => {
    const { token } = (await invite({ email: 'gone@example.com' })).body;
    const rows = app.get(PartnerInvitesStore);
    expect((await rows.list('mails')).some((row) => row.token === token)).toBe(true);
    expect((await call('DELETE', `/admin/invites/${token}`)).status).toBe(204);
    expect((await rows.list('mails')).some((row) => row.token === token)).toBe(false);
    expect((await call('POST', `/admin/invites/${token}/send`, {})).status).toBe(404);
    await app.get(CallbacksService).clean(Date.now() + 8 * 86_400_000);
    expect(await rows.list('mails')).toEqual([]);
  });

  it('takes a callback request, hides it, and shows it with a reason that is written down', async () => {
    const { token } = (await invite()).body;
    expect(await call('POST', '/callback-requests', ask({ invite: token }), {})).toEqual({ status: 201, body: { ok: true } });
    // Another time from the same person is the same request.
    await call('POST', '/callback-requests', ask({ slot: 'morning' }), {});
    // Bots fill in the hidden field.
    expect((await call('POST', '/callback-requests', ask({ website: 'x' }), {})).status).toBe(201);

    const { body: list } = await call('GET', '/admin/callback-requests');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ slot: 'morning', invited: true, status: 'new', hasNote: true, phone: '+91***10', email: 'as***@example.com', name: 'A*** R***' });
    expect(JSON.stringify(list)).not.toMatch(/Asha|98765|After six/i);
    expect((await call('GET', '/admin/desk')).body.calls).toBe(1);

    expect((await call('POST', `/admin/callback-requests/${list[0].id}/unmask`, {})).status).toBe(400);
    expect((await call('POST', `/admin/callback-requests/${list[0].id}/unmask`, { reason: 'To call them' })).body).toMatchObject({ phone: '+919876543210', email: 'asha@example.com', note: 'After six' });
    expect(readFileSync(join(dir, 'admin-controls.json'), 'utf8')).toMatch(/phone number of a callback request .*To call them/);

    expect((await call('POST', `/admin/callback-requests/${list[0].id}/status`, { status: 'called' })).body[0].status).toBe('called');
    await app.get(CallbacksService).clean(Date.now() + 31 * 86_400_000);
    expect((await call('GET', '/admin/callback-requests')).body).toEqual([]);
  });

  it('keeps the desk for admins and slows down whoever asks too often', async () => {
    for (const [method, path] of [['GET', '/admin/callback-requests'], ['GET', '/admin/invite-mail/preview'], ['POST', '/admin/invites/x/send'], ['POST', '/admin/callback-requests/x/unmask']]) expect((await call(method, path, method === 'POST' ? {} : undefined, {})).status).toBe(401);
    const tries = [];
    for (let i = 0; i < 6; i += 1) tries.push((await call('POST', '/callback-requests', {}, {})).status);
    expect(tries.at(-1)).toBe(429);
    expect((await call('GET', '/admin/invite-mail/preview?name=Asha')).body.html).toContain('Asha, you are invited');
  });
});

describe('what a callback request may hold', () => {
  it('reads phone numbers the way people type them', () => {
    for (const typed of ['98765 43210', '098765-43210', '91 98765 43210', '+91 (98765) 43210', '0091 9876543210']) expect(asPhone(typed), typed).toBe('+919876543210');
    expect(asPhone('+44 20 7946 0958')).toBe('+442079460958');
    for (const typed of ['12345', '555 0100 2222', 'call me', '+0 123456789', '98765 43210 x2']) expect(() => asPhone(typed), typed).toThrow(/phone number/);
  });

  it('takes a day in the next two weeks, as it is where they are', () => {
    // 22:00 UTC on 1 January is already the 2nd in India.
    const now = Date.UTC(2027, 0, 1, 22);
    expect(() => parseCallback(ask({ day: '2027-01-01' }), now)).toThrow(/two weeks/);
    expect(parseCallback(ask({ day: '2027-01-02' }), now).day).toBe('2027-01-02');
    expect(parseCallback(ask({ day: '2027-01-01', timeZone: 'America/New_York' }), now).timeZone).toBe('America/New_York');
    expect(parseCallback(ask({ day: '2027-01-02', timeZone: 'Mars/Base' }), now).timeZone).toBe('Asia/Kolkata');
    expect(() => parseCallback(ask({ day: '2027-01-17' }), now)).toThrow(/two weeks/);
    expect(() => parseCallback(ask({ day: '2027-01-02', consent: false }), now)).toThrow(/may call/);
  });
});
