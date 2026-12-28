import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import compression from 'compression';
import { AppModule } from '../app.module.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { CommerceStore } from './commerce.store.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-live-')), 'store.json');
process.env.TRIP_FILES_DIR = join(process.env.STORE_PATH, '..', 'files');
process.env.ADMIN_TOKEN = 'test-token';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const people: Record<string, { id: string; username: string; displayName: string; email: string; role: 'traveler' | 'tcc' }> = {
  aarav: { id: id(1), username: 'aarav', displayName: 'Aarav', email: 'a@x.test', role: 'tcc' },
  tara: { id: id(2), username: 'tara', displayName: 'Tara', email: 't@x.test', role: 'traveler' },
  vik: { id: id(3), username: 'vik', displayName: 'Vik', email: 'v@x.test', role: 'traveler' },
};
type Event = { type: string; data: any };

describe('a Priority DM as it happens', () => {
  let app: INestApplication;
  let base = '';
  let order = '';
  const lines: Awaited<ReturnType<typeof listen>>[] = [];

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };

  /** The app with its line open. `until` waits for the first event that fits. */
  async function listen(who: string) {
    const stop = new AbortController();
    const response = await fetch(`${base}/me/orders/live`, { headers: { 'x-user': who, accept: 'text/event-stream' }, signal: stop.signal });
    const events: Event[] = [];
    let ended = false;
    void (async () => {
      let rest = '';
      const decoder = new TextDecoder();
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        rest += decoder.decode(chunk, { stream: true });
        const parts = rest.split('\n\n');
        rest = parts.pop()!;
        for (const part of parts) {
          const field = (name: string) => part.split('\n').find((row) => row.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
          if (field('data')) events.push({ type: field('event'), data: JSON.parse(field('data')) });
        }
      }
      ended = true;
    })().catch(() => undefined);
    const until = async (fits: (event: Event) => boolean) => {
      for (let i = 0; i < 100; i++) {
        const found = events.find(fits);
        if (found) return found;
        await new Promise((done) => setTimeout(done, 20));
      }
      throw new Error(`Nothing fits in ${JSON.stringify(events.map((row) => row.type))}`);
    };
    const line = { headers: response.headers, events, until, ended: () => ended, stop: () => stop.abort() };
    lines.push(line);
    await until((event) => event.type === 'hello');
    return line;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const request = context.switchToHttp().getRequest();
          request.user = people[request.header('x-user') ?? ''];
          return Boolean(request.user);
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    // As in main.ts: it must not hold events back.
    app.use(compression());
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) draft.profiles.push({ ...person, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
    });
    await call('aarav', 'PUT', '/me/services/dm', { enabled: true, priceInr: 499 });
    await call('aarav', 'PATCH', '/me/creator/settings', { livesIn: 'IN', timezone: 'Asia/Kolkata', status: 'live' });
  }, 30_000);

  beforeEach(async () => {
    order = (await call('tara', 'POST', '/orders', { kind: 'dm', creator: 'aarav', details: { question: 'Is Lanta calm in July?' } })).body.order.id;
  });

  afterEach(() => lines.splice(0).forEach((line) => line.stop()));
  afterAll(() => app.close());

  it('needs a sign-in, and is never packed or kept on the way', async () => {
    expect((await fetch(`${base}/me/orders/live`)).status).toBe(403);
    const line = await listen('tara');
    expect(line.headers.get('content-type')).toMatch(/text\/event-stream/);
    expect(line.headers.get('cache-control')).toMatch(/no-transform/);
    expect(line.headers.get('content-encoding')).toBeNull();
  });

  it('brings the DM, each message and the answer to both, and to nobody else', async () => {
    const [aarav, tara, vik] = await Promise.all([listen('aarav'), listen('tara'), listen('vik')]);
    await call('tara', 'POST', `/payments/mock/${order}/confirm`, {});
    const arrived = await aarav.until((event) => event.type === 'order');
    expect(arrived.data.order).toMatchObject({ id: order, role: 'creator', status: 'in_progress', unread: 0, details: { question: 'Is Lanta calm in July?' } });
    // The unpaid order was never shown.
    expect(aarav.events.filter((event) => event.data.order?.status === 'pending_payment')).toEqual([]);

    await call('tara', 'POST', `/orders/${order}/messages`, { body: 'We are three' });
    const got = await aarav.until((event) => event.type === 'message');
    expect(got.data).toMatchObject({ message: { orderId: order, senderId: people.tara!.id, body: 'We are three' }, order: { unread: 1, last: { body: 'We are three', mine: false, file: false } } });

    await call('aarav', 'POST', `/orders/${order}/messages`, { body: 'Mornings are calm' });
    const answer = await tara.until((event) => event.type === 'message' && event.data.message.body === 'Mornings are calm');
    expect(answer.data.order).toMatchObject({ role: 'buyer', unread: 1 });
    // What the creator gets is only for the creator.
    expect(answer.data.order.youGetInr).toBeUndefined();
    await tara.until((event) => event.type === 'order' && event.data.order.status === 'delivered');
    expect(vik.events.map((event) => event.type)).toEqual(['hello']);
  });

  it('shows who is writing and what was read', async () => {
    await call('tara', 'POST', `/payments/mock/${order}/confirm`, {});
    const [aarav, tara] = await Promise.all([listen('aarav'), listen('tara')]);
    expect((await call('aarav', 'POST', `/orders/${order}/typing`)).status).toBe(204);
    expect((await tara.until((event) => event.type === 'typing')).data).toEqual({ orderId: order });
    expect(aarav.events.some((event) => event.type === 'typing')).toBe(false);
    expect((await call('vik', 'POST', `/orders/${order}/typing`)).status).toBe(404);
    expect((await call('vik', 'POST', `/orders/${order}/seen`)).status).toBe(404);

    const sent = (await call('tara', 'POST', `/orders/${order}/messages`, { body: 'Hello?' })).body;
    expect((await call('aarav', 'GET', `/me/creator/orders?kind=dm`)).body.find((row: any) => row.id === order).unread).toBe(1);
    expect((await call('aarav', 'POST', `/orders/${order}/seen`)).status).toBe(204);
    await tara.until((event) => event.type === 'order' && event.data.order.seenAt === sent.createdAt);
    const after = (await call('aarav', 'GET', `/orders/${order}`)).body;
    expect(after).toMatchObject({ unread: 0, status: 'in_progress' });
    expect(after.details.seen).toBeUndefined();
    expect((await call('aarav', 'GET', '/me/notifications')).body.items.filter((row: any) => row.topic === `order:${order}` && !row.read)).toEqual([]);
    // Asking for files, and answering, keep what was read.
    await call('aarav', 'POST', `/me/creator/orders/${order}/ask-files`, { note: 'Your booking' });
    expect((await call('tara', 'GET', `/orders/${order}`)).body.seenAt).toBe(sent.createdAt);
  });

  it('keeps a message that is sent twice as one, even at the same time', async () => {
    await call('tara', 'POST', `/payments/mock/${order}/confirm`, {});
    const own = 'a0000000-0000-4000-8000-000000000001';
    const both = await Promise.all([1, 2].map(() => call('aarav', 'POST', `/orders/${order}/messages`, { id: own, body: 'Yes, it is' })));
    expect(both.map((row) => row.body.id)).toEqual([own, own]);
    expect((await call('aarav', 'POST', `/orders/${order}/messages`, { id: own, body: 'Yes, it is' })).body.id).toBe(own);
    expect((await call('tara', 'GET', `/orders/${order}/messages`)).body).toHaveLength(1);
    expect((await call('tara', 'GET', `/orders/${order}`)).body.status).toBe('delivered');
    expect((await call('tara', 'GET', '/me/notifications')).body.items.filter((row: any) => row.topic === `order:${order}`)).toHaveLength(1);
    // Someone else's message cannot be claimed.
    expect((await call('tara', 'POST', `/orders/${order}/messages`, { id: own, body: 'Mine' })).status).toBe(409);
    expect((await call('tara', 'POST', `/orders/${order}/messages`, { id: 'x', body: 'Mine' })).status).toBe(400);
  });

  it('lets the oldest line go when someone has too many', async () => {
    const first = await listen('vik');
    for (let i = 0; i < 6; i++) await listen('vik');
    for (let i = 0; i < 50 && !first.ended(); i++) await new Promise((done) => setTimeout(done, 20));
    expect(first.ended()).toBe(true);
    expect(lines.at(-1)!.ended()).toBe(false);
  });

  it('changes a row as it is when its turn comes', async () => {
    const store = app.get(CommerceStore);
    const add = (key: string) => store.edit('orders', (row) => row.id === order, (row) => ({ ...row, details: { ...row.details, [key]: 1 } }));
    await Promise.all([add('one'), add('two'), add('three')]);
    expect(store.find('orders', (row) => row.id === order)!.details).toMatchObject({ one: 1, two: 1, three: 1 });
    expect(await store.edit('orders', () => false, (row) => row)).toBeUndefined();
  });
});
