import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DayVectors, type DayRow } from './day-vectors.js';
import type { Answers, TripTemplate } from './planner.types.js';

/** A creator's day that is like what the traveller asked for. */
export type LikeDay = { template: TripTemplate; day: number; place: string; text: string; names: string[] };

const plain = (value: string) => value.trim().toLowerCase();
/** The model reads about 500 tokens. */
const maxText = 1500;
/** How many days Niya sees, and how alike they must be. Real days in the same place score 0.86 to 0.94 whatever was asked, so the order says more than the score. */
const shown = 3;
const alike = 0.78;

/** The days anybody may read: all of a free trip, only the open ones of a paid trip. */
export function openDays(template: TripTemplate): (Omit<LikeDay, 'template'> & { hash: string })[] {
  const open = template.pricePaise > 0 ? template.dayPlan.slice(0, template.freeDays) : template.dayPlan;
  return open.flatMap((row, i) => {
    // A day with only tips, such as the flight home, teaches nothing and crowds out better ones.
    if (!row.place || row.items.every((at) => at.kind === 'Tip')) return [];
    const about = [template.who, template.mood, ...template.styles].filter(Boolean).join(', ');
    const text = `${row.place}, ${template.country}. For: ${about}. ${row.title}${row.sub ? `, ${row.sub}` : ''}. ${row.items.map((at) => `${at.kind}: ${at.name}${at.sub ? ` (${at.sub})` : ''}`).join('; ')}`.replace(/[<>]/g, '').slice(0, maxText);
    return [{ day: i + 1, place: row.place, text, names: row.items.map((at) => at.name), hash: createHash('sha256').update(`${template.country}|${text}`).digest('hex').slice(0, 24) }];
  });
}

/**
 * Finds days creators planned that are like a new trip. The trips are the
 * truth: `sync` makes the vectors follow them, and a match only counts while
 * its trip is live and its day unchanged, so a trip taken down is never used.
 */
@Injectable()
export class CreatorDays {
  private readonly logger = new Logger(CreatorDays.name);
  private syncing: Promise<void> | null = null;
  private warned = '';

  constructor(private readonly vectors: DayVectors) {}

  /** Adds, refreshes and removes days. Cheap when nothing changed. */
  sync(live: () => TripTemplate[]) {
    if (!this.vectors.configured()) return Promise.resolve();
    this.syncing ??= this.run(live())
      .then(() => void (this.warned = ''))
      .catch((error: Error) => this.warn("Creators' days were not updated", error))
      .finally(() => (this.syncing = null));
    return this.syncing;
  }

  private async run(templates: TripTemplate[]) {
    const stored = await this.vectors.keys();
    const keyOf = (row: { templateId: string; day: number }) => `${row.templateId}:${row.day}`;
    const have = new Map(stored.map((row) => [keyOf(row), row.hash]));
    const wanted = templates.filter((row) => row.creatorId).flatMap((template) => openDays(template).map((row) => ({ ...row, templateId: template.id, country: plain(template.country), place: plain(row.place) })));
    const keep = new Set(wanted.map(keyOf));
    for (const row of stored) if (!keep.has(keyOf(row))) await this.vectors.remove(row);
    const changed = wanted.filter((row) => have.get(keyOf(row)) !== row.hash);
    for (let i = 0; i < changed.length; i += 4) {
      const part = changed.slice(i, i + 4);
      const vectors = await this.vectors.embed(part.map((row) => row.text));
      await this.vectors.save(part.map(({ templateId, day, hash, country, place }, at): DayRow => ({ templateId, day, hash, country, place, vector: vectors[at] })));
    }
    if (changed.length) this.logger.log(`${changed.length} creator days stored`);
  }

  /** Never fails and never holds a plan up for long: without an answer Niya plans without examples. */
  async near(answers: Answers, live: () => TripTemplate[]): Promise<LikeDay[]> {
    if (!this.vectors.configured()) return [];
    try {
      const countries = (answers.countries?.length ? answers.countries : [answers.destination]).map(plain);
      const words = `${answers.areas.join(', ') || answers.destination}. For: ${[answers.who, answers.pace, ...answers.interests].filter(Boolean).join(', ')}. ${answers.brief}`.slice(0, maxText);
      const [vector] = await this.vectors.embed([words], 3_000);
      const found = await this.vectors.match(vector, countries, answers.areas.map(plain), shown * 3, 2_000);
      const trips = new Map(live().map((row) => [row.id, row]));
      return found
        .filter((row) => row.score >= alike)
        .flatMap((row) => {
          const template = trips.get(row.templateId);
          const day = template && openDays(template).find((at) => at.day === row.day && at.hash === row.hash);
          return template && day ? [{ template, day: day.day, place: day.place, text: day.text, names: day.names }] : [];
        })
        .slice(0, shown);
    } catch (error) {
      this.warn("Planned without creators' days", error as Error);
      return [];
    }
  }

  /** The same trouble is logged once, not on every plan. */
  private warn(what: string, error: Error) {
    const line = `${what}: ${error.message}`;
    if (this.warned !== line) this.logger.warn(line);
    this.warned = line;
  }
}
