import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { GeminiClient } from '../reels/gemini.client.js';
import { addDays } from './plan-builder.js';
import { askText, readWish, readWishText, TripAi, type AskTrip } from './trip-ai.js';
import { isOver } from './trip-mode.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-past-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-past-files-'));
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const people: Record<string, { id: string; displayName: string }> = { dev: { id: '00000000-0000-4000-8000-0000000000b1', displayName: 'Dev Rao' } };

describe('a trip that has already happened', () => {
  let app: INestApplication;
  let base = '';
  const today = new Date().toISOString().slice(0, 10);
  const answersFrom = (startDate: string) => ({ destination: 'Thailand', areas: ['Bangkok', 'Krabi'], dateMode: 'specific', startDate, endDate: addDays(startDate, 4), who: 'Couple', getting: { from: 'Bengaluru', mode: 'Flight', arrive: 'Morning', leave: 'Evening' } });

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': 'dev' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const said = await response.text();
    return { status: response.status, body: (said ? JSON.parse(said) : null) as any };
  };
  const make = (startDate: string, more: object = {}) => call('POST', '/plans', { mode: 'self', answers: answersFrom(startDate), items: [{ day: 1, time: '09:00', kind: 'Sight', title: 'Wat Pho' }, { day: 2, kind: 'Stay', title: 'Riverside Hotel', booking: 'to_book' }], ...more });

  beforeAll(async () => {
    const guard = {
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        request.user = people[request.header('x-user') ?? ''];
        return !!request.user;
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => app.close());

  it('is over once its last day has passed everywhere on earth', () => {
    const noon = Date.parse('2026-12-28T11:00:00Z');
    expect([isOver('2026-12-27', noon), isOver('2026-12-26', noon), isOver('', noon)]).toEqual([false, true, false]);
  });

  it('can be made, up to ten years back', async () => {
    const start = addDays(today, -400);
    const made = await make(start);
    expect(made.status).toBe(201);
    expect(made.body.startDate).toBe(start);
    expect(made.body.dateRange).toMatch(new RegExp(` ${addDays(start, 4).slice(0, 4)}$`));
    expect((await make(`${Number(today.slice(0, 4)) - 10}-12-31`)).status).toBe(201);
    const early = await make(`${Number(today.slice(0, 4)) - 11}-01-01`);
    expect([early.status, early.body.message]).toEqual([400, 'Trips can go back up to 10 years']);
  });

  it('asks for nothing: no journeys, bookings, checks or weather', async () => {
    const { body } = await make(addDays(today, -100));
    expect([body.todo, body.nudges, body.checks]).toEqual([[], [], []]);
    const items = body.days.flatMap((day: any) => day.items);
    expect(items.map((row: any) => row.title)).toEqual(['Wat Pho', 'Riverside Hotel']);
    expect(items.some((row: any) => row.bookAt || row.ride || row.creatorLink)).toBe(false);
    expect(body.bookings).toMatchObject({ total: 0, done: 0, text: 'No bookings kept' });
    expect((await call('GET', `/plans/${body.id}/weather`)).body.days).toEqual([]);
    const coming = (await make(addDays(today, 60))).body;
    expect(coming.todo.length).toBeGreaterThan(0);
    expect(coming.checks.length).toBeGreaterThan(0);
  });

  it('keeps ticks and lines without being started', async () => {
    const { body } = await make(addDays(today, -100));
    const wat = body.days[0].items[0].id;
    const kept = await call('PUT', `/plans/${body.id}/days/1/close`, { line: 'Hot and golden', visited: [wat] });
    expect(kept.status).toBe(200);
    expect(kept.body.days[0]).toMatchObject({ line: 'Hot and golden' });
    expect(kept.body.days[0].items[0].visit).toBe('visited');
    const last = await call('PUT', `/plans/${body.id}/days/5/close`, { line: 'Home' });
    expect([last.status, last.body.progress]).toEqual([200, { startedAt: '', endedAt: '' }]);
    expect((await call('DELETE', `/plans/${body.id}/days/5/close`)).status).toBe(200);
  });

  it('can become one by its dates, and come back', async () => {
    const { body } = await make(addDays(today, 60));
    const past = (await call('PUT', `/plans/${body.id}/dates`, { startDate: addDays(today, -60) })).body;
    expect([past.todo, past.checks]).toEqual([[], []]);
    const again = (await call('PUT', `/plans/${body.id}/dates`, { startDate: addDays(today, 60) })).body;
    expect(again.todo.length).toBeGreaterThan(0);
    expect((await call('PUT', `/plans/${body.id}/dates`, { startDate: '1999-01-01' })).status).toBe(400);
  });

  it('never makes up days without Niya', async () => {
    const past = (await call('POST', '/planner/drafts', { answers: { ...answersFrom(addDays(today, -100)), getting: null } })).body;
    expect(past.days).toHaveLength(5);
    expect(past.days.every((day: any) => day.items.length === 0)).toBe(true);
    const coming = (await call('POST', '/planner/drafts', { answers: { ...answersFrom(addDays(today, 60)), getting: null } })).body;
    expect(coming.days.some((day: any) => day.items.length > 0)).toBe(true);
  });

  it('tells Niya that it is over', async () => {
    const ai = app.get(TripAi);
    vi.spyOn(ai, 'configured').mockReturnValue(true);
    const ask = vi.spyOn(ai, 'ask').mockResolvedValue({ answer: 'What did you do that day?', changes: [] });
    const { body } = await make(addDays(today, -100));
    await call('POST', `/plans/${body.id}/ask`, { message: 'What is still to book?' });
    const told = ask.mock.calls[0][0] as AskTrip;
    expect([told.over, told.open]).toEqual([true, []]);
    expect(askText(told, 'What is still to book?', [], 0)).not.toMatch(/to sort/);

    const generate = vi.spyOn((ai as unknown as { gemini: GeminiClient }).gemini, 'generate').mockRejectedValue(new Error('stop'));
    const systemFor = async (startDate: string) => {
      generate.mockClear();
      await ai.trip({ ...told.answers, startDate, days: 5 }).catch(() => null);
      return generate.mock.calls[0][0].system;
    };
    expect(await systemFor(addDays(today, -100))).toContain('already happened');
    expect(await systemFor(addDays(today, 60))).not.toContain('already happened');
  });

  it('reads a sentence about a trip they made', () => {
    const on = '2026-12-28';
    const bali = { countries: ['Indonesia'], startDate: '2026-03-04', endDate: '2026-03-09', month: 'Mar 2027' };
    expect(readWish({ ...bali, past: true }, on)).toMatchObject({ past: true, startDate: '2026-03-04', endDate: '2026-03-09', month: '' });
    expect(readWish(bali, on)).toMatchObject({ past: false, startDate: '', month: 'Mar 2027' });
    expect(readWish({ ...bali, startDate: '2027-03-04', endDate: '2027-03-09', past: true }, on)).toMatchObject({ startDate: '', endDate: '' });
    const read = (said: string) => readWishText(said, ['Thailand'], on);
    expect(read('We went to Thailand for 6 days in March')).toMatchObject({ past: true, destination: 'Thailand', days: 6, month: '' });
    expect(read('We want to see Thailand in March, my sister went last year')).toMatchObject({ past: false, month: 'Mar 2027' });
  });
});
