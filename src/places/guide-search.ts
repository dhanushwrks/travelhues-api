import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { guidePlaces, islands } from '../month-guides/places.js';
import { AiAllowance } from '../planner/ai-allowance.js';
import { openDays } from '../planner/creator-days.js';
import { PlannerService } from '../planner/planner.service.js';
import { GeminiClient } from '../reels/gemini.client.js';
import { PlaceContent, slug } from './place-content.js';
import { PlacesService } from './places.service.js';
import { StatesService } from './states.js';

export type FoundKind = 'state' | 'sight' | 'country' | 'place' | 'trip';
/** `item` is what the lists of that kind already give, so the app reads it the same way. */
export type Found = { kind: FoundKind; item: object };
type Page = Found & { id: string; title: string; text: string; hash: string };

/** The model reads far more; a page says what it is about well before this. */
const maxText = 2000;
/** Asked for together. The free plan counts every text, 100 a minute. */
const together = 50;
/** Below this a page has nothing to do with the words. Measured, see wiki/concepts/smart-search.md. */
const alike = 0.61;
/** And this far behind the best one, it only shares a word or two with them. */
const behind = 0.03;
/** But one card is little to choose from, so the best three may be further apart. */
const atLeast = 3;
const shown = 12;

const dot = (a: Float32Array, b: Float32Array) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};
const wordsOf = (text: string) => text.toLowerCase().normalize('NFKD').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const pack = (vector: Float32Array) => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength).toString('base64');
const unpack = (text: string) => new Float32Array(new Uint8Array(Buffer.from(text, 'base64')).buffer);

/**
 * Finds pages and trips by what they are about: "quiet beaches", "snow in
 * December". There are a few hundred of them, so their vectors are kept in
 * memory and in one file, and compared one by one. The pages are the truth:
 * a vector only counts while the text it was made from is still there.
 */
@Injectable()
export class GuideSearch implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(GuideSearch.name);
  private readonly vectors = new Map<string, Float32Array>();
  /** What was asked before, newest last. */
  private readonly asked = new Map<string, Float32Array>();
  private syncing: Promise<void> | null = null;
  private loaded: Promise<void> | null = null;
  private timer?: NodeJS.Timeout;
  private warned = '';

  constructor(
    private readonly content: PlaceContent,
    private readonly places: PlacesService,
    private readonly states: StatesService,
    private readonly planner: PlannerService,
    private readonly gemini: GeminiClient,
    private readonly allowance: AiAllowance,
  ) {}

  onApplicationBootstrap() {
    void this.sync();
    this.timer = setInterval(() => void this.sync(), 600_000).unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  /** Makes the vectors that are missing. Cheap when nothing changed. */
  sync() {
    if (!this.on()) return Promise.resolve();
    this.syncing ??= this.run()
      .then(() => void (this.warned = ''))
      .catch((error: Error) => this.warn('Some pages have no vector yet', error))
      .finally(() => (this.syncing = null));
    return this.syncing;
  }

  /** Never fails: without the AI it looks for the words themselves. */
  async find(query: string): Promise<{ by: 'meaning' | 'words'; results: Found[] }> {
    const q = query.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (q.length < 3) return { by: 'words', results: [] };
    const pages = this.pages();
    const answer = (by: 'meaning' | 'words', found: Page[]) => ({ by, results: found.slice(0, shown).map(({ kind, item }) => ({ kind, item })) });
    try {
      if (this.on()) {
        const vector = await this.vectorOf(q);
        const scored = pages.flatMap((page) => {
          const own = this.vectors.get(page.hash);
          return own ? [{ page, score: dot(own, vector) }] : [];
        });
        // Half made, the list would leave out pages without saying so.
        if (scored.length > pages.length / 2) {
          scored.sort((a, b) => b.score - a.score);
          const near = scored[0].score - behind;
          return answer('meaning', scored.filter((row, i) => row.score >= alike && (i < atLeast || row.score >= near)).map((row) => row.page));
        }
      }
    } catch (error) {
      this.warn('Searched by words', error as Error);
    }
    return answer('words', byWords(pages, q));
  }

  private on() {
    return this.gemini.configured() && !this.allowance.limits().paused;
  }

  private pages(): Page[] {
    const cards = new Map(this.planner.catalog({}).map((card) => [card.id, card]));
    const trips = this.planner.liveTemplates().flatMap((trip) => {
      const item = cards.get(trip.id);
      // Only what anybody may read of it.
      const text = `Trip in ${trip.country}: ${trip.places.join(', ')}. For: ${[trip.who, trip.mood, ...trip.styles].filter(Boolean).join(', ')}. ${openDays(trip).map((day) => day.text).join(' ')}`;
      return item ? [page('trip', trip.id, trip.title, text, item)] : [];
    });
    return [...pagesOf(this.content, this.places, this.states), ...trips];
  }

  private async vectorOf(q: string) {
    const key = q.toLowerCase();
    const known = this.asked.get(key);
    const vector = known ?? (await this.gemini.embed([{ text: q }], 'query', 3_000))[0];
    this.asked.delete(key);
    this.asked.set(key, vector);
    if (this.asked.size > 1_000) this.asked.delete(this.asked.keys().next().value!);
    return vector;
  }

  private async run() {
    this.loaded ??= this.load();
    await this.loaded;
    const pages = this.pages();
    const missing = pages.filter((row) => !this.vectors.has(row.hash));
    if (!missing.length) return;
    const keep = new Set(pages.map((row) => row.hash));
    for (const hash of this.vectors.keys()) if (!keep.has(hash)) this.vectors.delete(hash);
    for (let i = 0; i < missing.length; i += together) {
      // Room for travellers' own searches within the same minute.
      if (i) await new Promise((done) => setTimeout(done, this.pauseMs).unref());
      const part = missing.slice(i, i + together);
      const made = await this.gemini.embed(part, 'page', 30_000);
      part.forEach((row, at) => this.vectors.set(row.hash, made[at]));
      await this.save();
    }
    this.logger.log(`${missing.length} pages and trips can be found by meaning`);
  }

  /** Tests do not wait. */
  pauseMs = 45_000;

  private path() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'guide-vectors.json');
  }

  private async load() {
    try {
      const saved = JSON.parse(await readFile(this.path(), 'utf8')) as { model?: string; vectors?: Record<string, string> };
      // Vectors of two models cannot be compared.
      if (saved.model === this.gemini.embedModel()) for (const [hash, text] of Object.entries(saved.vectors ?? {})) this.vectors.set(hash, unpack(text));
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') this.logger.warn(`Vectors are made again: ${(error as Error).message}`);
    }
  }

  private async save() {
    const path = this.path();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify({ model: this.gemini.embedModel(), vectors: Object.fromEntries([...this.vectors].map(([hash, vector]) => [hash, pack(vector)])) }));
    await rename(`${path}.tmp`, path);
  }

  /** The same trouble is logged once, not on every search. Never the words somebody typed. */
  private warn(what: string, error: Error) {
    const line = `${what}: ${error.message}`;
    if (this.warned !== line) this.logger.warn(line);
    this.warned = line;
  }
}

const page = (kind: FoundKind, id: string, title: string, about: string, item: object): Page => {
  const text = about.replace(/\s+/g, ' ').trim().slice(0, maxText);
  return { kind, id: `${kind}:${id}`, title, text, item, hash: createHash('sha256').update(`${title}|${text}`).digest('hex').slice(0, 24) };
};

function pagesOf(content: PlaceContent, places: PlacesService, states: StatesService): Page[] {
  const list = places.list();
  const stateCards = new Map(states.list().states.map((row) => [row.id, row]));
  const sights = new Map(states.places().places.map((row) => [`${row.stateId}/${row.name}`, row]));
  const names = (rows: { name?: string; title?: string }[]) => rows.map((row) => row.name ?? row.title).join(', ');
  return [
    ...[...content.states.values()].flatMap((file) => [
      page('state', file.id, file.name, `State of India. ${file.culture}. ${file.tagline}. ${file.intro} Festivals: ${names(file.festivals)}. Food: ${names(file.food)}. Arts: ${names(file.arts)}.`, stateCards.get(file.id)!),
      ...file.sights.map((row) => page('sight', `${file.id}/${slug(row.name)}`, row.name, `${row.type} in ${row.area}, ${file.name}, India. ${row.text}`, sights.get(`${file.id}/${row.name}`)!)),
    ]),
    ...list.countries.map((row) => page('country', row.id, row.name, `Country. ${row.tagline}. ${content.countries.get(row.id)!.intro}`, row)),
    ...list.places.map((row) => {
      const file = content.places.get(row.id);
      const beach = [...guidePlaces, ...islands].find((at) => slug(at.name) === row.id)?.beach;
      return page('place', row.id, row.place, `${beach ? 'Beach place' : 'Town'} in ${row.country}. ${file ? `${file.tagline}. ${file.intro} To see: ${names(file.sights)}.` : ''}`, row);
    }),
  ];
}

/** Every word has to be there; those in the name come first. */
function byWords(pages: Page[], q: string) {
  const words = wordsOf(q);
  if (!words.length) return [];
  return pages
    .flatMap((row) => {
      const title = row.title.toLowerCase();
      const all = `${title} ${row.text.toLowerCase()}`;
      return words.every((word) => all.includes(word)) ? [{ row, score: words.filter((word) => title.includes(word)).length }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .map((at) => at.row);
}
