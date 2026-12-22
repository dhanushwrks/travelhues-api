import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { asSuggestion, readWish, readWishText, TripAi, type AskTrip } from './trip-ai.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-together-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-together-files-'));
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; displayName: string }> = {
  dev: { id: '00000000-0000-4000-8000-0000000000b1', displayName: 'Dev Rao' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', displayName: 'Meera Iyer' },
  zoya: { id: '00000000-0000-4000-8000-0000000000e1', displayName: 'Zoya <b>K</b>' },
};
const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%%EOF').toString('base64')}`;

describe('planning together, the assistant and bookings', () => {
  let app: INestApplication;
  let base = '';
  let ai: TripAi;

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const said = await response.text();
    return { status: response.status, body: (said.startsWith('<') ? said : said ? JSON.parse(said) : null) as any };
  };
  const newPlan = async (who = 'dev', extra: object = {}) =>
    (await call(who, 'POST', '/plans', { mode: 'self', answers: { destination: 'Thailand', areas: ['Bangkok', 'Krabi'], dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-10', who: 'Couple' }, ...extra })).body;
  const titles = (plan: any, day: number) => plan.days[day - 1].items.map((row: any) => row.title);

  beforeAll(async () => {
    const guard = (optional: boolean) => ({
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        const user = people[request.header('x-user') ?? ''];
        if (user) request.user = user;
        return optional || !!user;
      },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard(false)).overrideGuard(OptionalUserGuard).useValue(guard(true)).compile();
    app = moduleRef.createNestApplication({ bodyParser: true });
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    ai = app.get(TripAi);
    await app.get(StoreService).update((draft) => {
      for (const [username, person] of Object.entries(people)) {
        draft.profiles.push({ ...person, username, email: `${username}@x.test`, role: 'traveler', headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
      }
    });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => app.close());

  it('shares a trip by link: edit, only look, leave, and turn it off', async () => {
    const plan = await newPlan('dev', { items: [{ day: 1, kind: 'Stay', title: 'Riverside', booking: 'attached', confirmation: 'SECRET1', note: 'Room 4', details: { nights: 2 } }, { day: 2, kind: 'Sight', title: '<i>Wat Pho</i>', time: '09:00' }] });
    expect(plan.share).toMatchObject({ role: 'owner', invite: null, people: [{ name: 'Dev Rao', you: true }] });

    const shared = (await call('dev', 'PUT', `/plans/${plan.id}/invite`, { role: 'viewer' })).body;
    const { code } = shared.share.invite;
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    const card = await call('', 'GET', `/plan-invites/${code.toLowerCase()}`);
    expect(card.body).toMatchObject({ title: plan.title, owner: 'Dev Rao', role: 'viewer', planId: null });
    expect(JSON.stringify(card.body)).not.toContain(plan.id);

    // The web page shows the days, never stays, codes or notes, and escapes what people typed.
    const page = await call('', 'GET', `/trip/${code}`);
    expect(page.body).toContain('&#60;i&#62;Wat Pho');
    expect(page.body).not.toMatch(/Riverside|SECRET1|Room 4|<i>/);
    expect((await call('', 'GET', '/trip/NOPE2345')).status).toBe(404);

    expect((await call('meera', 'GET', `/plans/${plan.id}`)).status).toBe(403);
    // A double tap joins once.
    const joined = await Promise.all([call('meera', 'POST', `/plan-invites/${code}/join`), call('meera', 'POST', `/plan-invites/${code}/join`)]);
    expect(joined.map((row) => row.status).sort()[0]).toBe(200);
    let seen = (await call('meera', 'GET', `/plans/${plan.id}`)).body;
    expect(seen.share).toMatchObject({ role: 'viewer', invite: null });
    expect(seen.share.people).toHaveLength(2);
    expect(JSON.stringify(seen)).not.toMatch(/SECRET1|Room 4/);
    expect((await call('meera', 'GET', '/me/plans')).body.map((row: any) => row.id)).toContain(plan.id);
    expect((await call('meera', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Food', title: 'Jay Fai' })).status).toBe(403);
    expect((await call('meera', 'POST', `/plans/${plan.id}/ask`, { message: 'hi' })).status).toBe(403);

    await call('dev', 'PATCH', `/plans/${plan.id}/people/${people.meera.id}`, { role: 'editor' });
    seen = (await call('meera', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Food', title: 'Jay Fai' })).body;
    expect(seen.days[1].items.map((row: any) => row.addedBy)).toEqual(['Dev', 'You']);
    expect(seen.days[0].items[0].confirmation).toBe('SECRET1');
    // A partner cannot run the trip.
    expect((await call('meera', 'DELETE', `/plans/${plan.id}`)).status).toBe(403);
    expect((await call('meera', 'PUT', `/plans/${plan.id}/invite`, { on: false })).status).toBe(403);
    expect((await call('meera', 'DELETE', `/plans/${plan.id}/people/${people.dev.id}`)).status).toBe(403);

    expect((await call('meera', 'DELETE', `/plans/${plan.id}/people/${people.meera.id}`)).body).toEqual({ ok: true });
    expect((await call('meera', 'GET', `/plans/${plan.id}`)).status).toBe(403);
    const off = await call('dev', 'PUT', `/plans/${plan.id}/invite`, { on: false });
    expect(off.body.share.invite).toBeNull();
    expect((await call('zoya', 'POST', `/plan-invites/${code}/join`)).status).toBe(404);
    // Off means no code at all: an empty one never matches.
    expect((await call('zoya', 'POST', '/plan-invites/-/join')).status).toBe(404);
  });

  it('keeps the order the traveler dragged, and moves things with their place', async () => {
    const plan = await newPlan('dev', { items: [{ day: 2, kind: 'Sight', title: 'A', time: '09:00' }, { day: 2, kind: 'Food', title: 'B', time: '13:00' }, { day: 2, kind: 'Food', title: 'C' }] });
    const [a, c, b] = plan.days[1].items.map((row: any) => row.id);
    const moved = await call('dev', 'PUT', `/plans/${plan.id}/days/2/order`, { ids: [b, a, c], moved: b });
    expect(titles(moved.body, 2)).toEqual(['B', 'A', 'C']);
    expect(moved.body.days[1].items[0].time).toBe('');
    expect((await call('dev', 'PUT', `/plans/${plan.id}/days/2/order`, { ids: [a, b] })).status).toBe(409);

    const krabi = plan.days.find((day: any) => day.place === 'Krabi').n;
    await call('dev', 'POST', `/plans/${plan.id}/items`, { day: krabi, kind: 'Sight', title: 'Railay' });
    const longer = await call('dev', 'PATCH', `/plans/${plan.id}/stops/${plan.stops[0].id}`, { nights: plan.stops[0].nights + 1 });
    expect(titles(longer.body, krabi + 1)).toEqual(['Railay']);
  });

  it('counts what is on the trip but not booked as still to sort', async () => {
    const plan = await newPlan('dev', { items: [{ day: 1, kind: 'Stay', title: 'Riverside hotel', booking: 'to_book', details: { nights: 2 } }, { day: 3, kind: 'Commute', title: 'Bangkok to Krabi', booking: 'to_book' }, { day: 2, kind: 'Sight', title: 'Wat Pho' }] });
    const offline = (await call('dev', 'POST', `/plans/${plan.id}/ask`, { message: 'What is still to book?' })).body.answer;
    expect(offline).toContain('flight to Bangkok');
    expect(offline).toContain('book Riverside hotel on day 1');
    expect(offline).toContain('book Bangkok to Krabi on day 3');
    expect(offline).not.toContain('Wat Pho');

    let told: AskTrip | undefined;
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    vi.spyOn(ai, 'ask').mockImplementation(async (trip) => ((told = trip), { answer: 'ok', changes: [] }));
    await call('dev', 'POST', `/plans/${plan.id}/ask`, { message: 'What is still to book?' });
    expect(told!.open).toContain('book Riverside hotel on day 1');
    expect(told!.days[0].items.join()).toContain('Riverside hotel (not booked yet)');
    expect(told!.days[1].items.join()).not.toContain('not booked');
  });

  it('asks the assistant, applies what was ticked, and undoes it', async () => {
    const plan = await newPlan('dev', { items: [{ day: 1, kind: 'Stay', title: 'Riverside', booking: 'attached', confirmation: 'SECRET1', details: { nights: 2 } }, { day: 2, kind: 'Sight', title: 'Wat Pho', time: '09:00' }, { day: 2, kind: 'Food', title: 'Jay Fai', time: '19:00' }] });
    const offline = await call('dev', 'POST', `/plans/${plan.id}/ask`, { message: 'What is left?' });
    expect(offline.body).toMatchObject({ source: 'builtin', changes: [] });
    expect(offline.body.answer).toContain('stay in Krabi');

    let told: AskTrip | undefined;
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    vi.spyOn(ai, 'ask').mockImplementation(async (trip) => {
      told = trip;
      const none = { item: '', day: 0, time: '', kind: 'Sight' as const, title: '', sub: '', place: '', nights: 0 };
      return {
        answer: 'I can slow it down.',
        changes: [
          { ...none, type: 'nights', place: 'krabi', nights: plan.stops[1].nights + 1 },
          { ...none, type: 'remove', item: 'a1' }, // booked: not offered
          { ...none, type: 'remove', item: 'a2' },
          { ...none, type: 'move', item: 'a3', day: 3, time: '18:00' },
          { ...none, type: 'add', day: 6, time: '10:00', title: 'Railay Beach', sub: 'By longtail boat' },
          { ...none, type: 'add', day: 40, title: 'Nowhere' },
          { ...none, type: 'move', item: 'a99', day: 1 },
        ],
      };
    });
    const asked = await call('dev', 'POST', `/plans/${plan.id}/ask`, { message: 'Slower please', history: [{ me: true, text: 'hi' }], day: 2 });
    expect(JSON.stringify(told)).not.toContain('SECRET1');
    expect(told!.days[0].items[0]).toContain('(booked)');
    expect(asked.body.changes.map((row: any) => row.label)).toEqual([
      `Krabi: ${plan.stops[1].nights + 1} nights instead of ${plan.stops[1].nights}`,
      'Remove Wat Pho',
      `Move Jay Fai to ${plan.days[2].label}, 18:00`,
      'Add Railay Beach · Thu 11 Mar, 10:00',
    ]);
    // Asking changes nothing.
    expect(titles((await call('dev', 'GET', `/plans/${plan.id}`)).body, 2)).toEqual(['Wat Pho', 'Jay Fai']);

    const done = (await call('dev', 'POST', `/plans/${plan.id}/changes`, { changes: asked.body.changes })).body;
    expect(done.days).toHaveLength(6);
    expect(titles(done, 2)).toEqual([]);
    expect(titles(done, 3)).toEqual(['Jay Fai']);
    expect(titles(done, 6)).toEqual(['Railay Beach']);

    // Something added since stays; only the assistant's changes go back.
    await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Note', title: 'Carry cash' });
    const undone = (await call('dev', 'POST', `/plans/${plan.id}/undo`, { token: done.undo })).body;
    expect(undone.days).toHaveLength(5);
    expect(titles(undone, 2).sort()).toEqual(['Carry cash', 'Jay Fai', 'Wat Pho']);
    expect(undone.days.flatMap((day: any) => day.items.map((row: any) => row.title))).not.toContain('Railay Beach');
    expect((await call('dev', 'POST', `/plans/${plan.id}/undo`, { token: done.undo })).status).toBe(404);
    expect((await call('dev', 'POST', `/plans/${plan.id}/changes`, { changes: [{ type: 'remove', itemId: plan.days[0].items[0].id }] })).body.days[0].items).toHaveLength(1);
  });

  it('reads any confirmation and files each booking on its day', async () => {
    const plan = (await call('dev', 'POST', '/plans', { mode: 'self', answers: { destination: 'Thailand', areas: ['Bangkok', 'Krabi'], dateMode: 'flexible', days: 5, month: 'Mar 2027', who: 'Couple' }, items: [{ key: 'f', day: 1, kind: 'Flight', title: 'Lowest fare', booking: 'to_book' }] })).body;
    const blank = { reference: '', title: '', date: '', time: '', endDate: '', endTime: '', from: '', to: '', carrier: '', number: '', address: '' };
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    vi.spyOn(ai, 'bookings').mockResolvedValue([
      { ...blank, kind: 'Flight', reference: 'AB12CD', date: '2027-03-20', time: '06:30', endTime: '12:10', from: 'BLR', to: 'BKK', number: 'TG 326' },
      { ...blank, kind: 'Stay', reference: '4821', title: 'Riverside', date: '2027-03-20', endDate: '2027-03-22' },
      { ...blank, kind: 'Activity', title: 'Four islands tour', date: '2027-04-30' },
    ]);
    const read = (await call('dev', 'POST', `/plans/${plan.id}/read-bookings`, { text: 'Your trip' })).body;
    expect(read).toMatchObject({ source: 'ai', startDate: '2027-03-20', startLabel: 'Sat 20 Mar' });
    expect(read.bookings[0]).toMatchObject({ title: 'BLR to BKK', sub: 'TG 326', day: 0 });
    expect(read.bookings[1].nights).toBe(2);

    const body = (rows: any[]) => rows.map((row) => ({ kind: row.kind, title: row.title, sub: row.sub, date: row.date, time: row.time, confirmation: row.reference, ...(row.day ? { day: row.day } : {}), details: { ...(row.nights ? { nights: row.nights } : {}), from: row.from, to: row.to, number: row.number } }));
    const lost = await call('dev', 'POST', `/plans/${plan.id}/bookings`, { bookings: body(read.bookings), startDate: read.startDate });
    expect(lost.status).toBe(400);
    expect(lost.body.message).toBe('Pick a day for Four islands tour');

    read.bookings[2].day = 4;
    const saved = (await call('dev', 'POST', `/plans/${plan.id}/bookings`, { bookings: body(read.bookings), startDate: read.startDate, file: { fileName: 'ticket.pdf', dataUrl: pdf } })).body;
    expect(saved).toMatchObject({ dateMode: 'specific', startDate: '2027-03-20' });
    // The flight waiting to be booked was filled in, not doubled.
    expect(saved.days[0].items.map((row: any) => [row.kind, row.title, row.booking, row.confirmation, row.files.length])).toEqual(
      expect.arrayContaining([['Flight', 'BLR to BKK', 'attached', 'AB12CD', 1], ['Stay', 'Riverside', 'attached', '4821', 1]]),
    );
    expect(saved.days[0].items).toHaveLength(2);
    expect(titles(saved, 4)).toEqual(['Four islands tour']);
    // Nights and flights nobody added yet still count: three are booked, the trip is not done.
    const open = saved.todo.filter((row: any) => row.kind !== 'Move').length;
    expect(open).toBeGreaterThan(0);
    expect(saved.bookings).toMatchObject({ done: 3, total: 3 + open, text: `3 of ${3 + open} booked` });

    // The same email again adds nothing.
    const again = (await call('dev', 'POST', `/plans/${plan.id}/bookings`, { bookings: body(read.bookings.slice(0, 2)) })).body;
    expect(again.days[0].items).toHaveLength(2);
    const undone = (await call('dev', 'POST', `/plans/${plan.id}/undo`, { token: saved.undo })).body;
    expect(undone).toMatchObject({ dateMode: 'flexible' });
    expect(undone.days[0].items.map((row: any) => row.title)).toEqual(['Lowest fare']);
  });

  it('never says a proposed change is already made', () => {
    expect(asSuggestion('I have added a beach day on day 4. It opens at 8.30 and is quiet early!')).toBe('Here is what I suggest. It opens at 8.30 and is quiet early!');
    expect(asSuggestion('I can swap dinner for a boat trip. It costs about 1.5 times more.')).toBe('I can swap dinner for a boat trip. It costs about 1.5 times more.');
  });

  it('reads only the code without the AI', async () => {
    const plan = await newPlan();
    const read = await call('dev', 'POST', `/plans/${plan.id}/read-bookings`, { text: 'Your PNR: AB12CD. Flight 6E 1057' });
    expect(read.body).toMatchObject({ source: 'text', bookings: [{ kind: 'Flight', reference: 'AB12CD', day: 0 }] });
    expect((await call('dev', 'POST', `/plans/${plan.id}/read-bookings`, { text: 'hello' })).body.bookings).toEqual([]);
    expect((await call('dev', 'POST', `/plans/${plan.id}/read-bookings`, {})).status).toBe(400);
  });

  it('understands a trip in one sentence, with or without the AI', async () => {
    const today = '2026-12-22';
    const read = (said: string) => readWishText(said, ['Thailand', 'Vietnam'], today);
    expect(read('7 days in Thailand in March with my wife, beaches and food')).toMatchObject({ destination: 'Thailand', days: 7, month: 'Mar 2027', who: 'Couple', interests: ['Food', 'Beaches'] });
    expect(read('We may go to the market in Vietnam, two weeks with kids')).toMatchObject({ destination: 'Vietnam', month: '', days: 14, who: 'Family' });
    expect(read('5 nights in december')).toMatchObject({ days: 6, month: 'Dec 2026', destination: '' });
    expect(readWish({ destination: 'Japan', startDate: '2026-01-04', endDate: '2026-01-09', month: 'Mar 2025', days: 90, who: 'Aliens', interests: ['Food', 'Crime'] }, today)).toMatchObject({ startDate: '', endDate: '', month: '', days: 31, who: '', interests: ['Food'] });
    const guest = await call('', 'POST', '/planner/wish', { text: 'A slow week in Thailand' });
    expect(guest.body).toMatchObject({ source: 'text', wish: { destination: 'Thailand', days: 7, pace: 'Relaxed' } });
  });
});
