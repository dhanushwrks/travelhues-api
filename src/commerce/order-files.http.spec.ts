import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { CommerceStore } from './commerce.store.js';
import { maxFilesPerAsk, maxOrderFileBytes } from './order-files.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-order-files-')), 'store.json');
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
const pdf = (size = 200) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(size - 9, 'x')]);

describe('files in a Priority DM', () => {
  let app: INestApplication;
  let base = '';
  let order = '';

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const send = async (who: string, bytes: Buffer, { type = 'application/pdf', name = 'Hotel booking.pdf' } = {}) => {
    const response = await fetch(`${base}/orders/${order}/files`, { method: 'POST', headers: { 'content-type': type, 'x-file-name': encodeURIComponent(name), 'x-user': who }, body: new Uint8Array(bytes) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const ask = (note = 'Your hotel booking') => call('aarav', 'POST', `/me/creator/orders/${order}/ask-files`, { note });
  const onDisk = () => (existsSync(join(process.env.TRIP_FILES_DIR!, 'plans')) ? readdirSync(join(process.env.TRIP_FILES_DIR!, 'plans')) : []);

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
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) draft.profiles.push({ ...person, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
    });
    expect((await call('aarav', 'PUT', '/me/services/dm', { enabled: true, priceInr: 499 })).body).toMatchObject({ enabled: true });
    expect((await call('aarav', 'PATCH', '/me/creator/settings', { livesIn: 'IN', timezone: 'Asia/Kolkata', status: 'live' })).body).toMatchObject({ status: 'live' });
  }, 30_000);

  beforeEach(async () => {
    const made = await call('tara', 'POST', '/orders', { kind: 'dm', creator: 'aarav', details: { question: 'Is my hotel in the right area?' } });
    order = made.body.order.id;
    await call('tara', 'POST', `/payments/mock/${order}/confirm`, {});
  });

  afterAll(() => app.close());

  it('lets the traveller send files only after the creator asks, without answering the DM', async () => {
    expect((await send('tara', pdf())).body.message).toMatch(/once the creator asks/);
    const before = (await call('aarav', 'GET', `/orders/${order}`)).body;
    expect((await call('tara', 'POST', `/me/creator/orders/${order}/ask-files`, {})).status).not.toBe(200);

    const asked = await ask();
    expect(asked.body).toMatchObject({ status: 'in_progress', dueAt: before.dueAt, fileAsk: { note: 'Your hotel booking', sent: 0, left: maxFilesPerAsk, open: true } });
    expect(asked.body.details.fileAsk).toBeUndefined();
    const news = (await call('tara', 'GET', '/me/notifications')).body.items[0];
    expect(news).toMatchObject({ title: 'Aarav asked you for files', go: `/orders/${order}` });
    expect(JSON.stringify(news)).not.toContain('hotel booking');

    const sent = await send('tara', pdf(), { name: 'Höt/el "booking".pdf' });
    expect(sent.status).toBe(201);
    expect(sent.body.attachments).toEqual([{ id: expect.any(String), name: 'Höt_el _booking_.pdf', mimeType: 'application/pdf', sizeBytes: 200 }]);
    expect((await call('aarav', 'GET', '/me/notifications')).body.items[0].title).toBe('Tara sent you a file');
    expect((await call('tara', 'GET', `/orders/${order}`)).body).toMatchObject({ status: 'in_progress', fileAsk: { sent: 1, left: 4 } });
  });

  it('gives both sides a short link, and nobody else', async () => {
    await ask();
    const file = (await send('tara', pdf())).body.attachments[0];
    expect(readFileSync(join(process.env.TRIP_FILES_DIR!, 'plans', `${file.id}.pdf`)).toString('latin1')).not.toContain('%PDF');
    for (const who of ['aarav', 'tara']) {
      const link = await call(who, 'GET', `/orders/${order}/files/${file.id}/link`);
      const opened = await fetch(`${base}${link.body.url}`);
      expect(opened.headers.get('content-type')).toBe('application/pdf');
      expect(Buffer.from(await opened.arrayBuffer()).equals(pdf())).toBe(true);
    }
    expect((await call('vik', 'GET', `/orders/${order}/files/${file.id}/link`)).status).toBe(404);
    expect((await fetch(`${base}/order-files/${file.id}?exp=9999999999&sig=no`)).status).toBe(404);
    // Someone who gave the money back cannot open them any more.
    await call('aarav', 'POST', `/me/creator/orders/${order}/decline`, {});
    expect((await call('aarav', 'GET', `/orders/${order}/files/${file.id}/link`)).status).toBe(400);
    expect((await call('tara', 'GET', `/orders/${order}/files/${file.id}/link`)).status).toBe(200);
    expect((await send('tara', pdf())).body.message).toMatch(/closed/);
    expect((await ask()).status).toBe(400);
  });

  it('takes 10 MB and refuses more, other kinds of files, and other people', async () => {
    await ask();
    expect((await send('tara', pdf(maxOrderFileBytes))).status).toBe(201);
    expect((await send('tara', pdf(maxOrderFileBytes + 1))).body.message).toBe('Files can be up to 10 MB');
    // Without a length the bytes are counted as they come.
    const endless = await fetch(`${base}/orders/${order}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-user': 'tara' },
      body: new Blob([new Uint8Array(pdf(maxOrderFileBytes + 1))]).stream(),
      duplex: 'half',
    } as RequestInit).then((response) => response.status, () => 400);
    expect(endless).toBe(400);
    expect((await send('tara', Buffer.from('MZ program'))).body.message).toMatch(/real PDF/);
    expect((await send('tara', Buffer.from('<html>'), { type: 'text/html' })).status).toBe(400);
    expect((await send('tara', Buffer.alloc(0))).status).toBe(400);
    expect((await send('vik', pdf())).status).toBe(404);
    expect((await send('aarav', pdf())).status).toBe(400);
  });

  it('counts five files for each ask, also when they arrive together', async () => {
    await ask();
    const had = onDisk().length;
    const all = await Promise.all(Array.from({ length: maxFilesPerAsk + 2 }, () => send('tara', pdf())));
    expect(all.filter((row) => row.status === 201)).toHaveLength(maxFilesPerAsk);
    expect(onDisk()).toHaveLength(had + maxFilesPerAsk);
    expect((await ask('One more, please')).body.fileAsk).toMatchObject({ note: 'One more, please', sent: 0, left: maxFilesPerAsk });
    expect((await send('tara', pdf())).status).toBe(201);
  });

  it('lets the traveller take a file back', async () => {
    await ask();
    const file = (await send('tara', pdf())).body.attachments[0];
    expect((await call('aarav', 'DELETE', `/orders/${order}/files/${file.id}`)).status).toBe(404);
    expect((await call('tara', 'DELETE', `/orders/${order}/files/${file.id}`)).status).toBe(204);
    expect((await call('aarav', 'GET', `/orders/${order}/messages`)).body[0]).toMatchObject({ body: 'File removed', attachments: [] });
    expect(onDisk().some((name) => name.startsWith(file.id))).toBe(false);
    expect((await call('tara', 'GET', `/orders/${order}`)).body.fileAsk.left).toBe(maxFilesPerAsk);
  });

  it('does not take a file from the body of a message', async () => {
    await call('tara', 'POST', `/orders/${order}/messages`, { attachments: [{ id: 'x', name: 'a.pdf', url: 'https://example.com/a.pdf', mimeType: 'application/pdf' }] });
    expect(app.get(CommerceStore).find('messages', (row) => row.orderId === order)?.attachments).toEqual([{ name: 'a.pdf', url: 'https://example.com/a.pdf' }]);
  });
});
