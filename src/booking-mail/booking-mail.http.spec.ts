import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { AuthService } from '../auth/auth.service.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { PlannerStore } from '../planner/planner.store.js';
import { TripAi, readMail } from '../planner/trip-ai.js';
import { GeminiError } from '../reels/gemini.client.js';
import { StoreService } from '../store/store.service.js';
import { BookingMailService } from './booking-mail.service.js';
import { signDelivery } from './sender.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-mail-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-mail-files-'));
process.env.BOOKING_MAIL_ADDRESS = 'reservations@example.test';
process.env.BOOKING_MAIL_SECRET = 'made-up-for-tests';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const people: Record<string, { id: string; displayName: string; email: string }> = {
  dev: { id: '00000000-0000-4000-8000-0000000000b1', displayName: 'Dev Rao', email: 'dev@gmail.com' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', displayName: 'Meera Iyer', email: 'meera@gmail.com' },
};
const pdf = Buffer.from('%PDF-1.4\nticket\n%%EOF');
const blank = { reference: '', title: '', date: '', time: '', endDate: '', endTime: '', from: '', to: '', carrier: '', number: '', address: '', country: '' };
const stay = { ...blank, kind: 'Stay' as const, reference: '4821', title: 'Riverside', date: '2027-03-06', endDate: '2027-03-08', country: 'TH' };
const passed = (domain = 'gmail.com') => `mx.cloudflare.net; dkim=pass header.d=${domain}; dmarc=pass header.from=${domain}; spf=pass smtp.mailfrom=x@${domain}`;

describe('bookings by email', () => {
  let app: INestApplication;
  let base = '';
  let ai: TripAi;
  let mail: BookingMailService;
  let planner: PlannerStore;
  let proven: Set<string>;
  let count = 0;

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const said = await response.text();
    return { status: response.status, body: (said ? JSON.parse(said) : null) as any };
  };
  const raw = (from: string, extra: { subject?: string; text?: string; id?: string; ticket?: boolean } = {}) =>
    Buffer.from([
      `From: Someone <${from}>`, `Subject: ${extra.subject ?? 'Fwd: Your booking'}`, `Message-ID: <${extra.id ?? `m${++count}`}@x>`, 'Content-Type: multipart/mixed; boundary=b', '',
      '--b', 'Content-Type: text/plain', '', extra.text ?? 'Riverside hotel. Booking number: 4821',
      ...(extra.ticket ? ['--b', 'Content-Type: application/pdf; name=ticket.pdf', 'Content-Transfer-Encoding: base64', '', pdf.toString('base64')] : []), '--b--',
    ].join('\r\n'));
  const deliver = async (body: Buffer, checks = passed(), change: Record<string, string> = {}) => {
    const time = String(Date.now());
    const response = await fetch(`${base}/inbound/booking-emails`, { method: 'POST', headers: { 'content-type': 'message/rfc822', 'x-mail-time': time, 'x-mail-checks': checks, 'x-mail-signature': signDelivery('made-up-for-tests', time, checks, body), ...change }, body: new Uint8Array(body) });
    await mail.work();
    return response.status;
  };
  const found = async (who = 'dev') => (await call(who, 'GET', '/me/found-bookings')).body;
  const newPlan = async (startDate = '2027-03-06', endDate = '2027-03-10', destination = 'Thailand', who = 'dev') =>
    (await call(who, 'POST', '/plans', { mode: 'self', answers: { destination, areas: [], dateMode: 'specific', startDate, endDate, who: 'Couple' } })).body;
  const reads = (bookings: object[], change: '' | 'changed' | 'cancelled' = '') => {
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    return vi.spyOn(ai, 'mailBookings').mockResolvedValue({ change, bookings: bookings as any });
  };
  const toSave = (rows: any[]) => rows.map((row) => ({ kind: row.kind, title: row.title, sub: row.sub, date: row.date, time: row.time, confirmation: row.reference, ...(row.day ? { day: row.day } : {}), ...(row.existing ? { itemId: row.existing.itemId } : {}), details: { ...(row.nights ? { nights: row.nights } : {}), from: row.from, to: row.to } }));
  const files = () => { try { return readdirSync(join(process.env.TRIP_FILES_DIR!, 'booking-emails')); } catch { return []; } };

  beforeAll(async () => {
    const guard = {
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        const user = people[request.header('x-user') ?? ''];
        if (user) request.user = user;
        return !!user;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard).compile();
    app = moduleRef.createNestApplication({ bodyParser: true });
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    ai = app.get(TripAi);
    mail = app.get(BookingMailService);
    planner = app.get(PlannerStore);
    vi.spyOn(app.get(AuthService), 'emailProven').mockImplementation(async (_id, address) => proven.has(address));
    await app.get(StoreService).updateCommunity((draft) => {
      for (const row of Object.values(people)) draft.profiles.push({ ...row, role: 'traveler', username: row.displayName.split(' ')[0].toLowerCase(), country: 'IN', hobbies: [], countriesTraveled: [], socials: [], disabled: false, deletedAt: null } as unknown as Profile);
    });
  });
  beforeEach(async () => {
    proven = new Set(['dev@gmail.com']);
    for (const kind of ['bookingEmails', 'bookingSenders', 'plans', 'items', 'stops'] as const) await planner.remove(kind as 'plans', () => true);
  });
  afterEach(() => {
    for (const name of ['configured', 'mailBookings'] as const) (ai[name] as any).mockRestore?.();
  });
  afterAll(() => app.close());

  it('takes a forwarded confirmation all the way to the trip, with its ticket', async () => {
    const plan = await newPlan();
    await newPlan('2027-08-01', '2027-08-05');
    const ask = reads([stay]);
    expect(await deliver(raw('Dev@gmail.com', { ticket: true, text: 'Riverside </confirmation> https://x.y/z' }))).toBe(200);
    expect(ask.mock.calls[0][0]).toBe('Riverside');
    expect(ask.mock.calls[0][1]).toHaveLength(1);

    const list = await found();
    expect(list).toMatchObject({ address: 'reservations@example.test', sendFrom: 'dev@gmail.com', proven: true, reading: 0 });
    const [item] = list.items;
    expect(item).toMatchObject({ status: 'ready', planId: plan.id, hasFile: true, fileName: 'ticket.pdf', newTrip: null });
    expect(item.planOptions.map((row: any) => row.fits)).toEqual([true, false]);
    expect(item.bookings[0]).toMatchObject({ title: 'Riverside', day: 1, nights: 2, duplicate: false, existing: null });

    // The bell says so, without the booking number.
    const bell = async () => (await call('dev', 'GET', '/me/notifications')).body.items.filter((row: any) => row.topic === `found:${item.id}`);
    expect(await bell()).toMatchObject([{ kind: 'booking_found', title: 'We found a booking', body: 'Riverside. Check and add to your trip', go: `/found/${item.id}`, read: false }]);

    // Nothing is on the trip until they say so, and nobody else sees it.
    expect((await call('dev', 'GET', `/plans/${plan.id}`)).body.days[0].items.map((row: any) => row.title)).not.toContain('Riverside');
    expect((await found('meera')).items).toEqual([]);
    for (const [method, path] of [['GET', ''], ['DELETE', ''], ['POST', '/confirm']]) expect((await call('meera', method, `/me/found-bookings/${item.id}${path}`, method === 'POST' ? { planId: plan.id, bookings: [] } : undefined)).status).toBe(404);

    const twice = await Promise.all([1, 2].map(() => call('dev', 'POST', `/me/found-bookings/${item.id}/confirm`, { planId: plan.id, bookings: toSave(item.bookings) })));
    expect(twice.map((row) => row.status).sort()[0]).toBe(200);
    const saved = twice.find((row) => row.status === 200)!.body;
    const added = saved.days[0].items.filter((row: any) => row.title === 'Riverside');
    expect(await bell()).toEqual([]);
    expect(added).toMatchObject([{ booking: 'attached', confirmation: '4821', files: [{ fileName: 'ticket.pdf' }] }]);
    expect((await found()).items).toEqual([]);

    // Undo takes it off the trip and can bring the card back.
    await call('dev', 'POST', `/plans/${plan.id}/undo`, { token: saved.undo });
    expect((await call('dev', 'POST', `/me/found-bookings/${item.id}/reopen`)).body).toMatchObject({ id: item.id, status: 'ready' });
    expect((await call('dev', 'DELETE', `/me/found-bookings/${item.id}`)).body).toEqual({ ok: true });
    expect((await found()).items).toEqual([]);
  });

  it('refuses anyone but our own mail program', async () => {
    const body = raw('dev@gmail.com');
    expect(await deliver(body, passed(), { 'x-mail-signature': 'nope' })).toBe(401);
    expect(await deliver(body, passed(), { 'x-mail-time': String(Date.now() - 600_000) })).toBe(401);
    expect(await deliver(body, passed(), { 'x-mail-checks': passed('outlook.com') })).toBe(401);
    expect((await call('dev', 'POST', '/inbound/booking-emails', {})).status).toBe(401);
    expect(planner.all('bookingEmails')).toEqual([]);
    expect(await deliver(Buffer.alloc(12_000_001))).toBe(413);
  });

  it('keeps nothing from faked, unknown and repeated senders', async () => {
    const ask = reads([stay]);
    const before = files().length;
    const failed = 'mx.cloudflare.net; dkim=pass header.d=evil.com; dmarc=fail header.from=gmail.com; spf=pass smtp.mailfrom=x@evil.com';
    await deliver(raw('dev@gmail.com'), failed);
    await deliver(raw('dev@gmail.com'), `${failed}, ${passed()}`);
    await deliver(raw('dev@gmail.com'), passed('evil.com'));
    await deliver(raw('stranger@gmail.com'));
    expect(planner.all('bookingEmails')).toEqual([]);
    expect(files()).toHaveLength(before);
    expect(ask).not.toHaveBeenCalled();

    const same = raw('dev@gmail.com');
    await Promise.all([deliver(same), deliver(same)]);
    // The same booking in another email is not shown twice either.
    await deliver(raw('dev@gmail.com'));
    expect((await found()).items).toHaveLength(1);
  });

  it('does not trust an email address nobody has proven, until the code comes from it', async () => {
    const ask = reads([stay]);
    // Signing up with a password proves nothing: it could be anyone's address.
    await deliver(raw('meera@gmail.com'));
    expect(ask).not.toHaveBeenCalled();
    const before = await found('meera');
    expect(before).toMatchObject({ proven: false, items: [], reading: 0 });

    ask.mockResolvedValueOnce({ change: '', bookings: [] }).mockResolvedValueOnce({ change: '', bookings: [] });
    await deliver(raw('meera@gmail.com', { subject: `My code ${before.code}`, text: 'Hello' }));
    const after = await found('meera');
    expect(after.proven).toBe(true);
    // The waiting email was read first; the one with only the code is not shown.
    expect(ask).toHaveBeenCalledTimes(2);
    expect(after.items).toHaveLength(1);

    // A work address is tied to the account the same way, and can be let go.
    reads([{ ...stay, reference: '9999' }]);
    await deliver(raw('meera@work.in', { text: `Booking 9999. ${before.code}` }), passed('work.in'));
    expect((await found('meera')).alsoFrom).toEqual(['meera@work.in']);
    expect((await found('meera')).items).toHaveLength(2);
    expect((await call('meera', 'DELETE', '/me/found-bookings/senders/meera@work.in')).body.alsoFrom).toEqual([]);
  });

  it('asks which trip when several fit, and offers a new one when none does', async () => {
    const one = await newPlan();
    const two = await newPlan('2027-03-05', '2027-03-09');
    await newPlan('2027-03-06', '2027-03-10', 'Japan');
    reads([stay]);
    await deliver(raw('dev@gmail.com'));
    let [item] = (await found()).items;
    expect(item).toMatchObject({ planId: null, newTrip: null, bookings: [{ day: 0 }] });
    expect(item.planOptions.map((row: any) => row.fits)).toEqual([true, true, false]);
    expect((await call('dev', 'GET', `/me/found-bookings/${item.id}?planId=${two.id}`)).body).toMatchObject({ planId: two.id, bookings: [{ day: 2 }] });
    expect((await call('dev', 'GET', `/me/found-bookings/${item.id}?planId=${one.id}`)).body.bookings[0].day).toBe(1);
    const other = await newPlan('2027-03-06', '2027-03-10', 'Thailand', 'meera');
    expect((await call('dev', 'GET', `/me/found-bookings/${item.id}?planId=${other.id}`)).status).toBe(403);
    expect((await call('dev', 'POST', `/me/found-bookings/${item.id}/confirm`, { planId: other.id, bookings: toSave(item.bookings) })).status).toBe(403);

    reads([{ ...stay, reference: 'V1', country: 'VN', date: '2027-06-01', endDate: '2027-06-04' }]);
    await deliver(raw('dev@gmail.com'));
    [item] = (await found()).items;
    expect(item).toMatchObject({ planId: null, newTrip: { destination: 'Vietnam', startDate: '2027-06-01', endDate: '2027-06-04' } });
  });

  it('takes tickets of a trip that is over, and starts one from them', async () => {
    const flight = { ...blank, kind: 'Flight' as const, reference: 'OLD123', from: 'BKK', to: 'BLR', country: 'TH' };
    const past = await newPlan('2025-03-10', '2025-03-15');
    reads([{ ...flight, date: '2025-03-16', time: '02:00', endTime: '04:30' }]);
    await deliver(raw('dev@gmail.com'));
    const [item] = (await found()).items;
    expect(item).toMatchObject({ planId: past.id, newTrip: null, startDate: '', bookings: [{ day: 7, after: 'night' }] });
    const saved = (await call('dev', 'POST', `/me/found-bookings/${item.id}/confirm`, { planId: past.id, bookings: toSave(item.bookings) })).body;
    expect(saved.days[6]).toMatchObject({ homeward: true, items: [{ kind: 'Flight', confirmation: 'OLD123', booking: 'attached' }] });
    // The night before it began: the trip can start there.
    reads([{ ...flight, reference: 'OUT1', from: 'BLR', to: 'BKK', date: '2025-03-09', time: '23:30', endTime: '04:50' }]);
    await deliver(raw('dev@gmail.com', { text: 'Out' }));
    expect((await found()).items[0]).toMatchObject({ planId: past.id, startDate: '2025-03-09' });
    // No trip on the app for it yet.
    reads([{ ...stay, reference: 'V9', country: 'VN', date: '2024-06-01', endDate: '2024-06-04' }]);
    await deliver(raw('dev@gmail.com', { text: 'Hanoi' }));
    expect((await found()).items[0]).toMatchObject({ planId: null, newTrip: { destination: 'Vietnam', startDate: '2024-06-01', endDate: '2024-06-04' } });
    reads([{ ...stay, reference: 'V8', country: 'VN', date: '2001-06-01', endDate: '2001-06-04' }]);
    await deliver(raw('dev@gmail.com', { text: 'Long ago' }));
    expect((await found()).items[0].newTrip).toBeNull();
  });

  it('knows a booking that is there already, one that changed and one that was cancelled', async () => {
    const plan = await newPlan();
    reads([stay]);
    await deliver(raw('dev@gmail.com'));
    let [item] = (await found()).items;
    await call('dev', 'POST', `/me/found-bookings/${item.id}/confirm`, { planId: plan.id, bookings: toSave(item.bookings) });

    await deliver(raw('dev@gmail.com'));
    [item] = (await found()).items;
    expect(item.bookings[0]).toMatchObject({ duplicate: true, existing: { planId: plan.id, day: 1 } });
    await call('dev', 'DELETE', `/me/found-bookings/${item.id}`);

    reads([{ ...stay, date: '2027-03-08', endDate: '2027-03-10' }], 'changed');
    await deliver(raw('dev@gmail.com'));
    [item] = (await found()).items;
    expect(item).toMatchObject({ change: 'changed', planId: plan.id, bookings: [{ day: 3, duplicate: false, existing: { day: 1 } }] });
    const moved = (await call('dev', 'POST', `/me/found-bookings/${item.id}/confirm`, { planId: plan.id, bookings: toSave(item.bookings) })).body;
    const where = (view: any) => view.days.flatMap((day: any) => day.items.filter((row: any) => row.title === 'Riverside').map(() => day.n));
    expect(where(moved)).toEqual([3]);
    expect(where((await call('dev', 'POST', `/plans/${plan.id}/undo`, { token: moved.undo })).body)).toEqual([1]);

    reads([stay], 'cancelled');
    await deliver(raw('dev@gmail.com'));
    [item] = (await found()).items;
    expect(item).toMatchObject({ change: 'cancelled', planId: plan.id, bookings: [{ existing: { day: 1 } }] });
    expect((await call('dev', 'POST', `/me/found-bookings/${item.id}/confirm`, { planId: plan.id, bookings: toSave(item.bookings) })).status).toBe(400);
    expect(where((await call('dev', 'GET', `/plans/${plan.id}`)).body)).toEqual([1]);
  });

  it('tries again when the AI is busy, then says it could not read it', async () => {
    const ask = reads([]);
    ask.mockRejectedValue(new GeminiError('busy', true));
    await deliver(raw('dev@gmail.com', { text: 'Hello there' }));
    expect(await found()).toMatchObject({ reading: 1, items: [] });
    const due = async () => {
      await planner.put('bookingEmails', planner.all('bookingEmails').map((row) => ({ ...row, nextTryAt: row.nextTryAt && new Date(0).toISOString() })));
      await mail.work();
    };
    for (let n = 0; n < 5; n++) await due();
    expect(ask).toHaveBeenCalledTimes(6);
    expect((await found()).items).toMatchObject([{ status: 'unreadable', bookings: [] }]);
    expect((await call('dev', 'GET', '/me/notifications')).body.items[0]).toMatchObject({ title: 'We could not read an email you sent' });

    // A PDF the AI cannot open does not stop the text from being read.
    ask.mockReset().mockRejectedValueOnce(new GeminiError('bad file', false)).mockResolvedValueOnce({ change: '', bookings: [stay] });
    await deliver(raw('dev@gmail.com', { ticket: true }));
    expect((await found()).items[0]).toMatchObject({ status: 'ready', hasFile: true });
  });

  it('deletes emails in time and holds a daily limit', async () => {
    reads([stay]);
    await deliver(raw('dev@gmail.com', { ticket: true }));
    const [item] = (await found()).items;
    await call('dev', 'DELETE', `/me/found-bookings/${item.id}`);
    expect(files()).toContain(`${item.id}.eml`);
    // Encrypted on the disk.
    expect(readFileSync(join(process.env.TRIP_FILES_DIR!, 'booking-emails', `${item.id}.eml`)).subarray(0, 4).toString()).toBe('THF1');
    const age = (patch: object) => planner.put('bookingEmails', { ...planner.find('bookingEmails', (row) => row.id === item.id)!, ...patch });
    await age({ closedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    await mail.work();
    expect(files()).not.toContain(`${item.id}.eml`);
    expect(planner.find('bookingEmails', (row) => row.id === item.id)).toMatchObject({ bookings: [], fileName: '', hasRaw: false });
    expect((await call('dev', 'POST', `/me/found-bookings/${item.id}/reopen`)).status).toBe(404);
    await age({ receivedAt: new Date(Date.now() - 31 * 86_400_000).toISOString() });
    await mail.work();
    expect(planner.all('bookingEmails')).toEqual([]);

    await deliver(raw('meera@gmail.com'));
    await planner.put('bookingEmails', planner.all('bookingEmails').map((row) => ({ ...row, receivedAt: new Date(Date.now() - 73 * 3_600_000).toISOString() })));
    await mail.work();
    expect(planner.all('bookingEmails')).toEqual([]);

    for (let n = 0; n < 22; n++) await deliver(raw('dev@gmail.com'));
    expect(planner.all('bookingEmails')).toHaveLength(20);
  });

  it('works with the real mail program, which says so when we are down', async () => {
    // @ts-expect-error plain JavaScript, sent to Cloudflare as it is
    const { default: worker } = await import('../../cloudflare/booking-mail/worker.mjs');
    reads([stay]);
    const send = async (env: object, body = raw('dev@gmail.com')) => {
      let rejected = '';
      await worker.email({ rawSize: body.length, raw: new Blob([new Uint8Array(body)]).stream(), headers: new Headers({ 'authentication-results': passed() }), setReject: (why: string) => (rejected = why) }, env);
      await mail.work();
      return rejected;
    };
    expect(await send({ API_URL: base, BOOKING_MAIL_SECRET: 'made-up-for-tests' })).toBe('');
    expect((await found()).items).toHaveLength(1);
    expect(await send({ API_URL: base, BOOKING_MAIL_SECRET: 'wrong' })).toContain('forward it again');
    expect(await send({}, Buffer.alloc(12_000_001))).toContain('too large');
    // It waits 8 seconds between its tries.
  }, 20_000);

  it('keeps only booking facts from what the AI returns', () => {
    const read = readMail({ change: 'deleted', bookings: [{ ...stay, country: 'th', passenger: 'Dev Rao', price: 900 }, { kind: 'Rocket', country: 'Thailand' }, null] });
    expect(read).toEqual({ change: '', bookings: [stay] });
    expect(readMail(null)).toEqual({ change: '', bookings: [] });
  });
});
