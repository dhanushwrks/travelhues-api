import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ControlsService } from '../controls/controls.service.js';
import type { AiLimits } from '../controls/controls.types.js';

/**
 * `ask`: what someone asked the AI to do. `guide`: a place guide written when a
 * place is opened, counted apart so that looking around never uses up questions.
 */
export type AiUse = 'ask' | 'guide';

type Counts = Record<string, Partial<Record<AiUse, number>>>;

const fromEnv = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

/** The app launches in India, so a day ends at midnight there. */
const indiaMs = 5.5 * 3_600_000;
export const today = () => new Date(Date.now() + indiaMs).toISOString().slice(0, 10);
/** Why the AI was not asked, for the traveler. `signIn` when an account gives them more. */
export type AiStop = { message: string; signIn: boolean; /** Pro would give them more. */ pro?: boolean };

/** Thrown when nobody may ask the AI now: the day is used up, or AI help is switched off for a while. */
class AiStopped extends HttpException {
  constructor(readonly stop: AiStop) {
    super({ statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'ai_stopped', ...stop }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** For answers that go on without the AI: the reason, or null when it failed for another one. */
export const aiStop = (error: unknown): AiStop | null => (error instanceof AiStopped ? error.stop : null);

const isMember = (who: string) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(who);

/**
 * How many AI requests one person gets in a day. The API is one process, so it
 * is counted in memory and kept in a file next to `STORE_PATH` for restarts.
 * Guests are counted by address, which is only ever stored hashed.
 */
@Injectable()
export class AiAllowance {
  private readonly logger = new Logger(AiAllowance.name);
  private day = '';
  private counts: Counts = {};
  private loaded: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();
  /** Set by the trips: someone on the road asks more, so they get twice as many questions. */
  travelling: (who: string) => boolean = () => false;
  /** Set by the planner: Pro has twice as many questions, also on the road. */
  pro: (who: string) => boolean = () => false;

  constructor(private readonly controls: ControlsService) {}

  /** Set on the admin desk, or else in the server's settings. */
  limits(): AiLimits {
    return (
      this.controls.all.ai ?? {
        memberAsks: fromEnv('AI_DAILY_LIMIT', 40),
        guestAsks: fromEnv('AI_GUEST_DAILY_LIMIT', 15),
        memberGuides: fromEnv('AI_DAILY_GUIDES', 60),
        guestGuides: fromEnv('AI_GUEST_DAILY_GUIDES', 20),
        paused: false,
      }
    );
  }

  /** Today's use for the admin desk. Guests are only ever a number. */
  async today() {
    await this.ready();
    const rows = Object.entries(this.counts);
    const sum = (use: AiUse) => rows.reduce((total, [, row]) => total + (row[use] ?? 0), 0);
    const members = rows.filter(([key, row]) => isMember(key) && (row.ask ?? 0) > 0);
    return {
      asks: sum('ask'),
      guides: sum('guide'),
      people: members.length,
      guests: rows.filter(([key, row]) => !isMember(key) && (row.ask ?? 0) > 0).length,
      top: members
        .map(([id, row]) => ({ id, asks: row.ask ?? 0 }))
        .sort((a, b) => b.asks - a.asks)
        .slice(0, 10),
    };
  }

  limitFor(who: string, use: AiUse = 'ask') {
    const limits = this.limits();
    if (use === 'guide') return isMember(who) ? limits.memberGuides : limits.guestGuides;
    if (!isMember(who)) return limits.guestAsks;
    return limits.memberAsks * (this.travelling(who) ? 2 : 1) * (this.pro(who) ? 2 : 1);
  }

  async view(who: string) {
    await this.ready();
    const limit = this.limitFor(who);
    const used = Math.min(limit, this.counts[this.keyOf(who)]?.ask ?? 0);
    const resetsAt = new Date(Date.parse(`${this.day}T00:00:00Z`) + 86_400_000 - indiaMs).toISOString();
    return { limit, used, left: limit - used, resetsAt };
  }

  /** Says no, in words for the traveler, once the day is used up. */
  async check(who: string, use: AiUse = 'ask') {
    await this.ready();
    this.assertLeft(who, use);
  }

  private assertLeft(who: string, use: AiUse) {
    // The same answer as a used-up day, which every screen already knows how to show.
    if (this.limits().paused) throw new AiStopped({ message: 'AI help is taking a break. Everything else still works.', signIn: false });
    const limit = this.limitFor(who, use);
    if ((this.counts[this.keyOf(who)]?.[use] ?? 0) < limit) return;
    const member = isMember(who);
    const message = member
      ? `You have used today's ${limit} AI requests. You get ${limit} more after midnight, India time.`
      : `Today's ${limit} free AI requests are used up. Sign in for more.`;
    throw new AiStopped({ message, signIn: !member, ...(member && use === 'ask' && !this.pro(who) ? { pro: true } : {}) });
  }

  /** Runs one AI request. It only counts when it gave an answer. */
  async use<T>(who: string, run: () => Promise<T>, use: AiUse = 'ask'): Promise<T> {
    await this.ready();
    // No waiting between the check and the count, or requests sent together all pass.
    this.assertLeft(who, use);
    const day = this.day;
    const key = this.keyOf(who);
    this.add(key, use, 1);
    try {
      return await run();
    } catch (error) {
      if (this.day === day) this.add(key, use, -1);
      throw error;
    } finally {
      this.save();
    }
  }

  private add(key: string, use: AiUse, by: number) {
    const row = (this.counts[key] ??= {});
    row[use] = Math.max(0, (row[use] ?? 0) + by);
  }

  private keyOf(who: string) {
    return isMember(who) ? who : `guest-${createHash('sha256').update(`${this.day}|${who}`).digest('hex').slice(0, 24)}`;
  }

  private async ready() {
    this.loaded ??= this.load();
    await this.loaded;
    if (this.day === today()) return;
    this.day = today();
    this.counts = {};
  }

  private path() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'ai-usage.json');
  }

  private async load() {
    try {
      const saved = JSON.parse(await readFile(this.path(), 'utf8')) as { day?: string; counts?: Counts };
      this.day = saved.day ?? '';
      this.counts = saved.counts ?? {};
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') this.logger.warn(`AI usage starts from zero: ${(error as Error).message}`);
    }
  }

  private save() {
    const path = this.path();
    this.saving = this.saving
      .then(async () => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(`${path}.tmp`, JSON.stringify({ day: this.day, counts: this.counts }));
        await rename(`${path}.tmp`, path);
      })
      .catch((error: Error) => this.logger.warn(`AI usage was not saved: ${error.message}`));
  }
}
