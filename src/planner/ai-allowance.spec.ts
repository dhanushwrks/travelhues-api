import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ControlsService } from '../controls/controls.service.js';
import { AiAllowance } from './ai-allowance.js';

const member = '00000000-0000-4000-8000-0000000000b1';

describe('AI requests in a day', () => {
  const dir = mkdtempSync(join(tmpdir(), 'th-ai-'));
  const before = { ...process.env };

  beforeEach(() => {
    process.env.STORE_PATH = join(dir, `${Math.random()}`, 'store.json');
    process.env.AI_DAILY_LIMIT = '2';
    process.env.AI_GUEST_DAILY_LIMIT = '1';
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env = { ...before };
  });

  it('stops at the limit, says why, and starts again after midnight in India', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T18:00:00Z') });
    const allowance = new AiAllowance(new ControlsService());
    await allowance.use(member, async () => 'a');
    await allowance.use(member, async () => 'b');
    expect(await allowance.view(member)).toEqual({ limit: 2, used: 2, left: 0, resetsAt: '2027-01-10T18:30:00.000Z' });
    await expect(allowance.use(member, async () => 'c')).rejects.toMatchObject({ status: 429, message: expect.stringContaining("today's 2 AI requests") });
    vi.setSystemTime(new Date('2027-01-10T18:31:00Z'));
    expect((await allowance.view(member)).left).toBe(2);
  });

  it('does not count a request that failed, nor place guides as questions', async () => {
    const allowance = new AiAllowance(new ControlsService());
    await expect(allowance.use(member, () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    await allowance.use(member, async () => 'guide', 'guide');
    expect((await allowance.view(member)).left).toBe(2);
  });

  it('counts requests that run at the same time', async () => {
    const allowance = new AiAllowance(new ControlsService());
    const slow = () => new Promise((done) => setTimeout(done, 20));
    const all = await Promise.allSettled([1, 2, 3, 4].map(() => allowance.use(member, slow)));
    expect(all.filter((row) => row.status === 'fulfilled')).toHaveLength(2);
  });

  it('survives a restart and never writes down a guest address', async () => {
    const allowance = new AiAllowance(new ControlsService());
    await allowance.use('203.0.113.7', async () => 'x');
    const file = join(process.env.STORE_PATH!, '..', 'ai-usage.json');
    await vi.waitFor(() => expect(readFileSync(file, 'utf8')).toContain('guest-'));
    expect(readFileSync(file, 'utf8')).not.toContain('203.0.113.7');
    await expect(new AiAllowance(new ControlsService()).use('203.0.113.7', async () => 'y')).rejects.toThrow('Sign in for more');
  });
});
