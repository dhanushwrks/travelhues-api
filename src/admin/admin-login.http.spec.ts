import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { newSession, sessionOk } from './admin-session.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-login-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-key';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const hashed = (password: string) => {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}.${scryptSync(password, salt, 64).toString('hex')}`;
};

describe('admin sign-in', () => {
  let app: INestApplication;
  let base = '';
  const login = (body: unknown, ip: string) =>
    fetch(`${base}/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
  const settings = async (token: string) => (await fetch(`${base}/admin/settings`, { headers: { authorization: `Bearer ${token}` } })).status;

  beforeEach(() => {
    process.env.ADMIN_EMAIL = 'boss@x.test';
    process.env.ADMIN_PASSWORD_HASH = hashed('made-up-password');
  });
  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });
  afterAll(() => app.close());

  it('gives a pass for the right email and password', async () => {
    const response = await login({ email: ' Boss@x.test ', password: 'made-up-password' }, '10.0.0.1');
    expect(response.status).toBe(200);
    const { token } = (await response.json()) as { token: string };
    expect(await settings(token)).toBe(200);
    expect(await settings('test-key')).toBe(200);
  });

  it('says the same for a wrong email, a wrong password and rubbish', async () => {
    for (const body of [{ email: 'no@x.test', password: 'made-up-password' }, { email: 'boss@x.test', password: 'wrong' }, { email: 1 }, {}]) {
      const response = await login(body, '10.0.0.2');
      expect(response.status).toBe(401);
      expect(((await response.json()) as { message: string }).message).toBe('That email or password is not right');
    }
  });

  it('stops guessing after five tries in a minute', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await login({ email: 'boss@x.test', password: 'wrong' }, '10.0.0.3')).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('refuses a pass that is old, changed, or from before a new password', async () => {
    const { token } = newSession();
    expect(sessionOk(token)).toBe(true);
    expect(sessionOk(token, Date.now() + 13 * 3_600_000)).toBe(false);
    expect(sessionOk(`${Date.now() + 9e9}.${token.split('.')[1]}`)).toBe(false);
    process.env.ADMIN_PASSWORD_HASH = hashed('another-password');
    expect(await settings(token)).toBe(401);
  });

  it('lets nobody in while no password is set', async () => {
    delete process.env.ADMIN_PASSWORD_HASH;
    expect((await login({ email: 'boss@x.test', password: '' }, '10.0.0.4')).status).toBe(503);
    expect(sessionOk(newSession().token)).toBe(false);
    expect(await settings('')).toBe(401);
  });
});
