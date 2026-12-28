import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { inviteWords, plainWords, TripInviteMail } from './trip-invite-mail.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-trip-mail-')), 'store.json');
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'TRIP_MAIL_FROM', 'API_PUBLIC_URL', 'APP_LINK']) delete process.env[key];

const names: Record<string, string> = { dhanu: 'Dhanu Rao', meera: 'Meera Iyer', sly: '<a href="https://evil.example">Win</a> evil.com' };
const idOf = (who: string) => `00000000-0000-4000-8000-0000000000${{ dhanu: 'a1', meera: 'a2', sly: 'a3' }[who]}`;

describe('inviting to a trip by email', () => {
  let app: INestApplication;
  let base = '';
  let answer = () => Response.json({ id: 'x' });
  const mails: { from: string; to: string[]; subject: string; html: string; text: string }[] = [];
  const realFetch = globalThis.fetch;
  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await realFetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const newPlan = async (who = 'dhanu') => (await call(who, 'POST', '/plans', { mode: 'self', answers: { destination: 'Thailand', areas: ['Bangkok', 'Krabi'], dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-10', who: 'Couple' } })).body;
  const send = (id: string, emails: unknown, role?: string, who = 'dhanu') => call(who, 'POST', `/plans/${id}/invite/email`, { emails, role });
  const states = (result: any) => result.body.results.map((row: any) => row.state);

  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input) !== 'https://api.resend.com/emails') throw new Error('Unexpected call');
      const response = answer();
      if (response.ok) mails.push(JSON.parse(String(init!.body)));
      return response;
    });
    const guard = { canActivate(context: ExecutionContext) {
      const request = context.switchToHttp().getRequest();
      const who = request.header('x-user');
      if (names[who]) request.user = { id: idOf(who) };
      return !!names[who];
    } };
    app = (await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard).compile()).createNestApplication();
    app.get(TripInviteMail).pauseMs = 0;
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    await app.get(StoreService).update((draft) => {
      for (const [username, displayName] of Object.entries(names)) draft.profiles.push({ id: idOf(username), displayName, username, email: `${username}@example.com`, role: 'traveler', headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
    });
  });
  beforeEach(() => {
    mails.length = 0;
    answer = () => Response.json({ id: 'x' });
    process.env.RESEND_API_KEY = 'made-up-for-tests';
    // A minute later, so the limit on requests starts again.
    const now = Date.now() + 61_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  it('mails the link with the role, once an hour for one address', async () => {
    const plan = await newPlan();
    const done = await send(plan.id, [' Priya@Example.com ', 'priya@example.com'], 'viewer');
    expect(done.body.results).toEqual([{ email: 'priya@example.com', state: 'sent', message: 'Invite sent' }]);
    const { code, role } = done.body.plan.share.invite;
    expect(role).toBe('viewer');
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ from: 'Travelhues <trips@travelhues.in>', to: ['priya@example.com'], subject: `Dhanu shared a trip with you: ${plan.title}` });
    for (const part of [mails[0].html, mails[0].text]) {
      for (const words of [`https://api.travelhues.in/trip/${code}`, '6 to 10 March 2027', '5 days', 'Bangkok, Krabi', 'You cannot change it', 'Dhanu typed your address in Travelhues', 'To join, ask Dhanu for the app', 'Your complete travel partner']) expect(part).toContain(words);
      expect(part).not.toMatch(/\{\{|<img|<!-- |Get the app|dhanu@example/);
    }
    expect(states(await send(plan.id, ['priya@example.com'], 'viewer'))).toEqual(['recent']);
    expect(mails).toHaveLength(1);
  });

  it('is for the owner, and does not mail people on the trip', async () => {
    const plan = await newPlan();
    expect((await send(plan.id, ['priya@example.com'], 'editor', 'meera')).status).toBe(403);
    const first = await send(plan.id, ['meera@example.com'], 'editor');
    expect(states(first)).toEqual(['sent']);
    await call('meera', 'POST', `/plan-invites/${first.body.plan.share.invite.code}/join`);
    expect((await send(plan.id, ['priya@example.com'], 'editor', 'meera')).status).toBe(403);
    expect(states(await send(plan.id, ['meera@example.com', 'dhanu@example.com'], 'editor'))).toEqual(['member', 'member']);
    expect(mails).toHaveLength(1);
  });

  it('refuses what is not right, and when mail is off, without opening the trip', async () => {
    const plan = await newPlan();
    expect((await send(plan.id, ['priya@'])).body.message).toBe('Check the email address');
    expect((await send(plan.id, [])).status).toBe(400);
    expect((await send(plan.id, ['a@example.com'], 'owner')).status).toBe(400);
    expect((await send(plan.id, Array.from({ length: 11 }, (_, i) => `p${i}@example.com`))).status).toBe(400);
    delete process.env.RESEND_API_KEY;
    expect(await send(plan.id, ['a@example.com'])).toMatchObject({ status: 503, body: { message: 'We cannot send emails yet. Share the link instead' } });
    expect((await call('dhanu', 'GET', `/plans/${plan.id}`)).body.share.invite).toBeNull();
    expect(mails).toHaveLength(0);
  });

  it('says which failed, and lets them try again', async () => {
    const plan = await newPlan();
    const answers = [422, 200, 500];
    answer = () => new Response('{}', { status: answers.shift() ?? 200 });
    const failed = await send(plan.id, ['one@example.com', 'two@example.com', 'three@example.com', 'four@example.com']);
    expect(states(failed)).toEqual(['failed', 'sent', 'failed', 'failed']);
    expect(failed.body.results[0].message).toBe('Check this address');
    expect(states(await send(plan.id, ['one@example.com', 'three@example.com', 'four@example.com']))).toEqual(['sent', 'sent', 'sent']);
  });

  it('stops at twenty a day for a trip', async () => {
    const plan = await newPlan('meera');
    const some = (from: number) => Array.from({ length: 10 }, (_, i) => `m${from + i}@example.com`);
    await send(plan.id, some(0), 'editor', 'meera');
    await send(plan.id, some(10), 'editor', 'meera');
    expect(states(await send(plan.id, ['m20@example.com'], 'editor', 'meera'))).toEqual(['limit']);
    expect(mails).toHaveLength(20);
  });

  it('sends no links or html that people typed', async () => {
    const plan = await newPlan('sly');
    await send(plan.id, ['priya@example.com'], 'editor', 'sly');
    expect(mails[0].html + mails[0].text + mails[0].subject).not.toMatch(/evil|<a href="https:\/\/e/);
    expect(plainWords('Trip evil.com/win www.bad.org a@b.co K.Dhanu\r\nBcc: x', 60)).toBe('Trip K. Dhanu Bcc: x');
    expect([...plainWords('x'.repeat(200), 60)]).toHaveLength(60);
    const facts = { owner: 'K.Dhanu Rao', title: 'evil.com', startDate: '2026-12-30', endDate: '2027-01-02', month: '', days: 4, places: ['<b>Hue</b>'], code: 'ABCD2345', role: 'editor' as const, emails: [] };
    expect(inviteWords(facts)).toMatchObject({ subject: 'K. Dhanu invited you to plan a trip', when: '30 December 2026 to 2 January 2027' });
  });

  it('links to the app once it can be downloaded', async () => {
    process.env.APP_LINK = 'https://app.example/get';
    const plan = await newPlan();
    await send(plan.id, ['priya2@example.com']);
    delete process.env.APP_LINK;
    expect(mails[0].html).toContain('href="https://app.example/get"');
    expect(mails[0].text).toContain('You need it to join. https://app.example/get');
  });
});
