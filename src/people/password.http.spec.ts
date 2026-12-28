import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ServiceUnavailableException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { RateLimit } from '../maps/rate-limit.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-password-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'ACCOUNT_MAIL_FROM']) delete process.env[key];

describe('a forgotten password', () => {
  let app: INestApplication;
  let base = '';
  const mails: { from: string; to: string[]; subject: string; html: string; text: string }[] = [];
  const passwords = new Map([['traveller@example.com', 'the-old-one'], ['creator@example.com', 'the-old-one'], ['down@example.com', 'the-old-one']]);
  const realFetch = globalThis.fetch;
  const post = async (path: string, body: unknown) => {
    const response = await realFetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const forgot = (email: unknown) => post('/auth/password/forgot', { email });
  const reset = (email: string, code: string, password = 'a-new-password') => post('/auth/password/reset', { email, code, password });
  const mailTo = async (email: string) => {
    await vi.waitFor(() => expect(mails.some((mail) => mail.to[0] === email)).toBe(true));
    return mails.findLast((mail) => mail.to[0] === email)!;
  };
  const other = (code: string) => (code === '000000' ? '111111' : '000000');

  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input) !== 'https://api.resend.com/emails') throw new Error(`Unexpected call to ${String(input)}`);
      mails.push(JSON.parse(String(init!.body)));
      return Response.json({ id: 'x' });
    });
    vi.spyOn(RateLimit.prototype, 'take').mockImplementation(() => undefined);
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    const auth = app.get(AuthService);
    vi.spyOn(auth, 'accountWith').mockImplementation(async (email) => {
      if (email === 'down@example.com') throw new ServiceUnavailableException('Could not look up the account');
      return passwords.has(email) ? email : null;
    });
    vi.spyOn(auth, 'updatePassword').mockImplementation(async (id, password) => void passwords.set(id, password));
    vi.spyOn(auth, 'login').mockImplementation(async (body) => {
      const { email } = body as { email: string };
      return { accessToken: 'token', refreshToken: 'again', user: { id: email, email, role: email.startsWith('creator') ? 'tcc' : 'traveler', username: 'x', displayName: 'X' } } as any;
    });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  beforeEach(() => {
    mails.length = 0;
    process.env.RESEND_API_KEY = 'made-up-for-tests';
  });
  afterAll(() => app.close());

  it.each([['traveller@example.com', 'traveler'], ['creator@example.com', 'tcc']])('lets %s choose a new one with the emailed code', async (email, role) => {
    expect((await forgot(` ${email.toUpperCase()} `)).body).toEqual({ sent: true });
    const mail = await mailTo(email);
    const code = mail.subject.slice(0, 6);
    expect(code).toMatch(/^\d{6}$/);
    expect(mail.from).toBe('Travelhues <account@travelhues.in>');
    expect(mail.html).toContain(code);
    expect(mail.html).not.toMatch(/\{\{|button -->/);
    expect((await forgot(email)).status).toBe(429);

    expect((await reset(email, other(code))).status).toBe(400);
    // Too short does not use the code up.
    expect((await reset(email, code, 'short')).status).toBe(400);
    expect(passwords.get(email)).toBe('the-old-one');
    const done = await reset(email, `${code.slice(0, 3)} ${code.slice(3)}`);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ accessToken: 'token', user: { role } });
    expect(passwords.get(email)).toBe('a-new-password');
    expect((await reset(email, code, 'another-password')).status).toBe(400);
  });

  it('does not show who has an account', async () => {
    expect(await forgot('nobody@example.com')).toEqual({ status: 200, body: { sent: true } });
    expect(await forgot('down@example.com')).toEqual({ status: 200, body: { sent: true } });
    expect((await forgot('nobody@example.com')).status).toBe(429);
    const wrong = await reset('nobody@example.com', '123456');
    expect(wrong).toMatchObject({ status: 400, body: { message: 'That code is not right, or it is too old' } });
    expect((await reset('never-asked@example.com', '123456')).body.message).toBe(wrong.body.message);
    expect(mails).toHaveLength(0);
  });

  it('stops guessing, and says when it cannot send emails', async () => {
    passwords.set('guess@example.com', 'the-old-one');
    await forgot('guess@example.com');
    const code = (await mailTo('guess@example.com')).subject.slice(0, 6);
    for (let i = 0; i < 5; i += 1) await reset('guess@example.com', other(code));
    expect((await reset('guess@example.com', code)).body.message).toBe('Too many tries. Ask for a new code');
    expect(passwords.get('guess@example.com')).toBe('the-old-one');
    expect((await forgot('not an email')).status).toBe(400);
    delete process.env.RESEND_API_KEY;
    expect((await forgot('traveller@example.com')).status).toBe(503);
  });

  it('sends six codes a day to one address at most', async () => {
    const { PasswordResets } = await import('./password-resets.js');
    const resets = app.get(PasswordResets);
    const start = Date.now();
    for (let i = 0; i < 6; i += 1) resets.ask({ email: 'often@example.com' }, start + i * 61_000);
    expect(() => resets.ask({ email: 'often@example.com' }, start + 7 * 61_000)).toThrow('Try again tomorrow');
    expect(resets.ask({ email: 'often@example.com' }, start + 2 * 86_400_000)).toEqual({ sent: true });
  });
});
