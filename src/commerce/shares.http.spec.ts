import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { CommerceStore } from './commerce.store.js';
import type { CommerceSettings, Order } from './commerce.types.js';
import { CreatorsService } from './creators.service.js';
import { SharesService } from './shares.service.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-shares-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-token';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = (n: number, username: string, role: 'tcc' | 'traveler') => ({ id: id(n), username, displayName: username, email: `${username}@x.test`, role });
const people = { ana: person(1, 'ana', 'tcc'), ben: person(2, 'ben', 'tcc'), tom: person(3, 'tom', 'traveler') };
const crowd = Array.from({ length: 20 }, (_, i) => person(100 + i, `crowd${i}`, 'tcc'));

describe("a creator's own share", () => {
  let app: INestApplication;
  let base = '';
  let commerce: CommerceStore;

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who === 'admin') headers.authorization = 'Bearer test-token';
    else if (who) headers['x-user'] = who;
    const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const give = (who: { id: string }, body: unknown) => call('admin', 'PUT', `/admin/creators/${who.id}/share`, body);
  const history = async () => (await call('admin', 'GET', '/admin/desk/history')).body.map((row: any) => row.text) as string[];
  /** A paid Priority DM, as the creator sees it. */
  const sell = async (creator: string) => {
    const made = await call('tom', 'POST', '/orders', { kind: 'dm', creator, details: { question: 'When?' } });
    expect(made.status).toBe(201);
    await call('tom', 'POST', `/payments/mock/${made.body.order.id}/confirm`, {});
    return (await call(creator, 'GET', `/orders/${made.body.order.id}`)).body;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const request = context.switchToHttp().getRequest();
          request.user = people[request.header('x-user') as keyof typeof people];
          return !!request.user;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    commerce = app.get(CommerceStore);
    await app.get(StoreService).update((draft) => {
      for (const row of [...Object.values(people), ...crowd]) draft.profiles.push({ ...row, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
    });
  });

  beforeEach(async () => {
    for (const kind of ['shares', 'settings', 'orders'] as const) await commerce.remove(kind, () => true);
    for (const who of ['ana', 'ben']) {
      await call(who, 'PUT', '/me/services/dm', { enabled: true, priceInr: 499 });
      await call(who, 'PATCH', '/me/creator/settings', { status: 'live' });
    }
  });

  afterAll(() => app.close());

  it('is 85% after the payment fee for everyone else', async () => {
    const set = await call('admin', 'PUT', '/admin/commerce/settings', { paymentFeeBps: { dm: 1500 } });
    expect(set.body).toMatchObject({ platformFeeBps: 1500, platformFeePercent: 15, paymentFeeBps: { dm: 1500, call: 0 }, paymentsOpenedAt: null });
    // 499 - 74.85 = 424.15, and 85% of that.
    const service = (await call('ana', 'GET', '/me/services')).body.find((row: any) => row.kind === 'dm');
    expect(service).toMatchObject({ priceInr: 499, youGetInr: 360.53, paymentFeeInr: 74.85, sharePercent: 85 });
    expect(await sell('ana')).toMatchObject({ feeInr: 138.47, youGetInr: 360.53, paymentFeeInr: 74.85, travelhuesFeeInr: 63.62, sharePercent: 85 });
    const setup = (await call('ana', 'GET', '/me/studio/setup')).body;
    expect(setup).toMatchObject({ platformFeePercent: 15, share: { sharePercent: 85, standardSharePercent: 85, founding: false, endsAt: null }, keepPercent: { dm: 72.25, trip: 85 } });
    expect((await call('ana', 'GET', '/me/creator/earnings')).body).toMatchObject({ platformFeePercent: 15, share: { sharePercent: 85 }, pendingInr: 360.53 });
    // The public settings do not carry what admins set.
    expect((await call('', 'GET', '/commerce/settings')).body).not.toHaveProperty('paymentFeeBps');
  });

  it('gives a founding creator 90% before payments open, and only them', async () => {
    const given = await give(people.ana, { reason: 'Founding' });
    expect(given.status).toBe(200);
    expect(given.body).toMatchObject({ username: 'ana', sharePercent: 90, founding: true, startsAt: null, endsAt: null, months: 12, shares: [{ state: 'active', reason: 'founding' }] });
    expect((await history())[0]).toBe('@ana keeps 90% for 12 months from the day payments open: founding');
    expect(await sell('ana')).toMatchObject({ youGetInr: 449.1, sharePercent: 90 });
    expect(await sell('ben')).toMatchObject({ youGetInr: 424.15, sharePercent: 85 });
    expect((await call('ana', 'GET', '/me/studio/setup')).body).toMatchObject({ platformFeePercent: 10, share: { founding: true, months: 12 } });
    expect((await call('ana', 'GET', '/me/creator/earnings')).body.platformFeePercent).toBe(10);

    // Its months are counted once the day is known. A plain date is that day in India.
    const opened = await call('admin', 'PUT', '/admin/commerce/settings', { paymentsOpenedAt: '2027-02-02' });
    expect(opened.body.paymentsOpenedAt).toBe('2027-02-01T18:30:00.000Z');
    expect((await history())[0]).toBe('Fees: payments open on 2 Feb 2027');
    expect((await call('admin', 'GET', `/admin/creators/${people.ana.id}/share`)).body).toMatchObject({ startsAt: '2027-02-01T18:30:00.000Z', endsAt: '2028-02-01T18:30:00.000Z' });
    const creators = app.get(CreatorsService);
    expect(creators.split(people.ana.id, 'dm', 10_000, new Date('2028-02-01T18:29:59Z')).feePaise).toBe(1000);
    expect(creators.split(people.ana.id, 'dm', 10_000, new Date('2028-02-01T18:30:00Z')).feePaise).toBe(1500);
    // Nobody becomes a founding creator after that.
    await expect(app.get(SharesService).setShare(people.ben.id, { reason: 'founding' }, new Date('2028-03-01'))).rejects.toThrow('The founding months are over');
  });

  it('never changes an order that exists', async () => {
    const first = await sell('ana');
    const before = structuredClone(commerce.find('orders', (row) => row.id === first.id)!);
    await give(people.ana, { reason: 'founding' });
    await call('admin', 'PUT', '/admin/commerce/settings', { platformFeeBps: 3000, paymentFeeBps: { dm: 2000 } });
    expect(commerce.find('orders', (row) => row.id === first.id)).toEqual(before);
    expect((await call('ana', 'GET', `/orders/${first.id}`)).body).toMatchObject({ feeInr: 74.85, youGetInr: 424.15, sharePercent: 85 });

    // One from before the split was kept only knows its fee, also in what is owed.
    const { paymentFeePaise: _fee, shareBps: _share, ...older } = before;
    await commerce.put('orders', { ...older, status: 'completed', feePaise: 7485 } as Order);
    const seen = (await call('ana', 'GET', `/orders/${first.id}`)).body;
    expect(seen).toMatchObject({ feeInr: 74.85, youGetInr: 424.15 });
    expect(seen).not.toHaveProperty('sharePercent');
    expect((await call('ana', 'GET', '/me/creator/earnings')).body.availableInr).toBe(424.15);
    expect((await call('admin', 'GET', '/admin/desk/payouts')).body.due).toEqual([{ username: 'ana', orders: 1, amount: 424.15 }]);
  });

  it('holds 20 founding places', async () => {
    const got = [];
    for (const row of crowd) got.push((await give(row, { reason: 'founding' })).status);
    expect(new Set(got)).toEqual(new Set([200]));
    expect((await give(people.ana, { reason: 'founding' })).status).toBe(409);
    expect((await give(crowd[0], { reason: 'founding' })).status).toBe(409);
    const list = (await call('admin', 'GET', '/admin/founding-creators')).body;
    expect(list).toMatchObject({ places: 20, taken: 20, left: 0, sharePercent: 90, months: 12, paymentsOpenedAt: null });
    expect(list.creators[0]).toMatchObject({ username: 'crowd0', state: 'active', endsAt: null });
    // Any other share is still possible, and an ended one gives its place back.
    expect((await give(people.ana, { reason: 'campaign', sharePercent: 88, endsAt: '2999-01-01' })).status).toBe(200);
    expect((await call('admin', 'DELETE', `/admin/creators/${crowd[0].id}/share`)).body.sharePercent).toBe(85);
    expect((await give(people.ana, { reason: 'founding' })).body.sharePercent).toBe(90);
    expect((await call('admin', 'GET', '/admin/founding-creators')).body.taken).toBe(20);
  });

  it('starts, replaces and ends a share with its own dates', async () => {
    const shares = app.get(SharesService);
    const creators = app.get(CreatorsService);
    const percentOn = (day: string) => creators.shareBps(people.ana.id, new Date(day)) / 100;
    const now = new Date('2027-01-10T00:00:00Z');
    await shares.setShare(people.ana.id, { reason: 'launch', sharePercent: 92.5, endsAt: '2027-06-01T00:00:00Z' }, now);
    // The next one takes over on its first day, not before.
    await shares.setShare(people.ana.id, { reason: 'summer', sharePercent: 95, startsAt: '2027-03-01T00:00:00Z', endsAt: '2027-04-01T00:00:00Z' }, now);
    expect(['2027-01-11', '2027-02-28', '2027-03-01', '2027-04-01', '2027-05-01'].map(percentOn)).toEqual([92.5, 92.5, 95, 85, 85]);
    expect((await history())[0]).toBe('@ana keeps 95% from 1 Mar 2027 to 1 Apr 2027: summer');
    await shares.endShare(people.ana.id, new Date('2027-01-12T00:00:00Z'));
    expect(['2027-01-11', '2027-01-13', '2027-03-15'].map(percentOn)).toEqual([92.5, 85, 85]);
    expect((await history())[0]).toBe('@ana is back to the standard share');
    await expect(shares.endShare(people.ana.id, new Date('2027-01-13T00:00:00Z'))).rejects.toThrow('standard share already');
  });

  it('refuses what makes no sense', async () => {
    const later = '2999-01-01';
    for (const body of [
      {},
      { reason: 'x', endsAt: later },
      { reason: 'x', sharePercent: 101, endsAt: later },
      { reason: 'x', sharePercent: 49, endsAt: later },
      { reason: 'x', sharePercent: 88.555, endsAt: later },
      { reason: 'x', sharePercent: 88 },
      { reason: 'x', sharePercent: 88, endsAt: '2020-01-01' },
      { reason: 'x', sharePercent: 88, startsAt: later, endsAt: later },
      { reason: 'founding', sharePercent: 95 },
    ]) expect((await give(people.ana, body)).status, JSON.stringify(body)).toBe(400);
    expect((await give(people.tom, { reason: 'founding' })).status).toBe(404);
    for (const body of [{}, { paymentFeeBps: { gold: 5 } }, { paymentFeeBps: { dm: 1.5 } }, { paymentsOpenedAt: 'soon' }]) expect((await call('admin', 'PUT', '/admin/commerce/settings', body)).status).toBe(400);
    expect(commerce.all('shares')).toEqual([]);
    expect((await call('ana', 'PUT', `/admin/creators/${people.ana.id}/share`, { reason: 'founding' })).status).toBe(401);
  });

  it('reads settings saved before the fees were there', async () => {
    await commerce.put('settings', { id: 'default', platformFeeBps: 1500, paymentProvider: 'mock', updatedAt: new Date().toISOString() } as CommerceSettings);
    expect(await sell('ana')).toMatchObject({ youGetInr: 424.15, paymentFeeInr: 0 });
  });
});
