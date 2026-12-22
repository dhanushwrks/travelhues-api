import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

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
const today = () => new Date(Date.now() + indiaMs).toISOString().slice(0, 10);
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

  limitFor(who: string, use: AiUse = 'ask') {
    if (use === 'guide') return isMember(who) ? fromEnv('AI_DAILY_GUIDES', 60) : fromEnv('AI_GUEST_DAILY_GUIDES', 20);
    return isMember(who) ? fromEnv('AI_DAILY_LIMIT', 40) : fromEnv('AI_GUEST_DAILY_LIMIT', 15);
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
    const limit = this.limitFor(who, use);
    if ((this.counts[this.keyOf(who)]?.[use] ?? 0) < limit) return;
    const message = isMember(who)
      ? `You have used today's ${limit} AI requests. You get ${limit} more after midnight, India time.`
      : `You have used today's ${limit} free AI requests. Sign in for more.`;
    throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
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
