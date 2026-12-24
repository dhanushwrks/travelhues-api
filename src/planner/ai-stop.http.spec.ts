import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { GeminiClient } from '../reels/gemini.client.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-stop-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-stop-files-'));
process.env.AI_DAILY_LIMIT = '1';
process.env.AI_GUEST_DAILY_LIMIT = '1';
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const member = { id: '00000000-0000-4000-8000-0000000000c7', displayName: 'Dev Rao' };
const answers = { destination: 'Thailand', areas: ['Krabi'], dateMode: 'specific', startDate: '2027-03-06', endDate: '2027-03-08', who: 'Couple', travellers: 2, budget: 'Comfort', pace: 'Balanced', interests: [], brief: '' };
const day = { place: 'Krabi', country: 'Thailand', overnight: false, dayTrip: '', items: [{ time: '10:00', kind: 'Sight', title: 'Railay Beach', sub: '' }] };
const plan = { wishes: [], checks: [], question: { ask: '', options: [] }, summary: 'Written by Niya.', days: [day, day, day] };

describe('When the AI requests of the day are used up', () => {
  let app: INestApplication;
  let base = '';
  let user: typeof member | undefined;
  let up = true;
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };

  beforeAll(async () => {
    const guard = { canActivate: (context: ExecutionContext) => ((context.switchToHttp().getRequest().user = user), true) };
    const gemini = {
      configured: () => true,
      generate: async (input: { system: string }) => {
        if (!up || input.system.startsWith('You brief')) throw new Error('busy');
        return { value: plan, tokens: 0, model: 'made-up' };
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard).useValue(guard).overrideGuard(OptionalUserGuard).useValue(guard)
      .overrideProvider(GeminiClient).useValue(gemini)
      .compile();
    app = moduleRef.createNestApplication({ bodyParser: true });
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterAll(() => app.close());

  it('gives a guest our own plan, says why, and points to signing in', async () => {
    user = undefined;
    // Busy is not the same as used up.
    up = false;
    expect((await post('/planner/drafts', { answers })).body).toMatchObject({ source: 'builtin', stopped: null });
    up = true;
    expect((await post('/planner/drafts', { answers })).body.source).toBe('ai');
    const draft = await post('/planner/drafts', { answers });
    expect(draft.status).toBe(200);
    expect(draft.body).toMatchObject({ source: 'builtin', stopped: { signIn: true, message: "Today's 1 free AI requests are used up. Sign in for more." } });
    expect(draft.body.days).toHaveLength(3);
  });

  it('tells a member when they get more, for a trip and for ideas', async () => {
    user = member;
    expect((await post('/planner/drafts', { answers })).body.source).toBe('ai');
    const stopped = { signIn: false, message: expect.stringContaining('after midnight, India time') };
    expect((await post('/planner/drafts', { answers })).body).toMatchObject({ source: 'builtin', stopped });
    const saved = await post('/plans', { answers, mode: 'self' });
    expect(saved.status).toBe(201);
    const ideas = await post(`/plans/${saved.body.id}/days/2/ideas`, { ask: '' });
    expect(ideas.body).toMatchObject({ source: 'builtin', stopped });
  });
});
