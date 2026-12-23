import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AiAllowance } from '../planner/ai-allowance.js';
import { metresBetween } from '../planner/nearby.js';
import { PlannerStore } from '../planner/planner.store.js';
import { PlaceContent, slug } from '../places/place-content.js';
import { GeminiClient, GeminiError } from '../reels/gemini.client.js';
import { choose, comingMonth, monthAfter, dryLine, monthName, monthNames, seasonsIn, type Candidate } from './choose.js';
import type { GuideData, GuideFestival, GuidePoint, GuideSource, GuideTrend, MonthGuide } from './month-guides.types.js';
import { guidePlaces, landOf, type GuidePlace } from './places.js';
import { prepared } from './prepared.js';
import { GuideSources, type Entity, type WikiPage } from './sources.js';
import { listings, plain, section, type Listing } from './wikitext.js';
import { complete, guidePrompt, guideSchema, guideSystem, readGuide, type SourceText } from './write.js';

const hour = 3_600_000;
const week = 7 * 24 * hour;
/** Percent more readers from which something counts as trending. The app has the same number. */
const rising = 10;
/** Fewer places than this with known weather: a source is down, so choose another time. */
const enough = 20;

/** What the AI may read of an article, and how many letters of each part. */
const parts: [string[], number][] = [
  [['Understand'], 7000],
  [['Get in'], 8000],
  [['Get around'], 10_000],
  [['See'], 4000],
  [['Do'], 5000],
  [['Eat'], 6000],
  [['Drink'], 1500],
  [['Stay safe'], 10_000],
  [['Respect', 'Cope'], 3000],
  [['Stay healthy'], 3000],
];
const landParts: [string[], number][] = [
  [['Stay safe'], 9000],
  [['Respect'], 6000],
];

const voyage = (page: string): GuideSource => ({ label: `Wikivoyage: ${page.replace('/', ', ')}`, url: `https://en.wikivoyage.org/wiki/${encodeURIComponent(page.replaceAll(' ', '_')).replaceAll('%2F', '/')}` });
const uk = (slug: string): GuideSource => ({ label: 'UK government travel advice', url: `https://www.gov.uk/foreign-travel-advice/${slug}/safety-and-security` });
const nasa: GuideSource = { label: 'Weather: NASA POWER, averages of 2001 to 2025', url: 'https://power.larc.nasa.gov/' };
const readers: GuideSource = { label: 'What people read: Wikipedia page views', url: 'https://pageviews.wmcloud.org/' };
const calendar: GuideSource = { label: 'Public holiday calendar', url: '' };
const own: GuideSource = { label: 'Travelhues season guide', url: '' };

const today = () => new Date(Date.now() + 5.5 * hour).toISOString().slice(0, 10);

/**
 * Once a week: choose the best places of the coming month and write a guide to
 * each, from open sources only. It can stop at any point and goes on an hour
 * later, so a busy AI or a source that is down only delays it.
 */
@Injectable()
export class MonthGuidesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonthGuidesService.name);
  private timers: NodeJS.Timeout[] = [];
  private running: Promise<void> | null = null;
  private problem = '';

  constructor(
    private readonly store: PlannerStore,
    private readonly sources: GuideSources,
    private readonly gemini: GeminiClient,
    private readonly allowance: AiAllowance,
    private readonly content: PlaceContent,
  ) {}

  onModuleInit() {
    if (!this.on()) return;
    this.timers = [setTimeout(() => void this.work(), 2 * 60_000), setInterval(() => void this.work(), hour)];
    for (const timer of this.timers) timer.unref();
  }

  onModuleDestroy() {
    for (const timer of this.timers) clearTimeout(timer);
  }

  private on() {
    return process.env.MONTH_GUIDES?.trim() === 'on';
  }

  /** A month we researched is served from our own files. The store then only knows what is trending, and what an admin took off. */
  private rows(month: string): MonthGuide[] {
    const held = this.store.filter('monthGuides', (row) => row.month === month);
    const made = prepared(this.content, month);
    if (!made.length) return held.sort((a, b) => a.position - b.position);
    return made.map((row) => {
      const now = held.find((one) => one.id === row.id);
      if (!now) return row;
      const more = (now.data?.points ?? []).filter((point) => point.kind !== 'see' && !row.data!.points.some((other) => other.name === point.name));
      return { ...row, status: now.status === 'hidden' ? 'hidden' : 'live', data: { ...row.data!, points: [...row.data!.points, ...more], trending: now.data?.trending ?? [] } };
    });
  }

  /** `months`: the coming month and the two after it, as far as they are ready. The rest is the first of them, or this month while the coming one is still being written. */
  list() {
    const coming = comingMonth(today());
    const month = [coming, today().slice(0, 7)].find((one) => this.rows(one).some((row) => row.status === 'live')) ?? coming;
    const view = (one: string) => ({ month: one, label: `${monthName(one)} ${one.slice(0, 4)}`, name: monthName(one), guides: this.rows(one).filter((row) => row.status === 'live').map(card) });
    return { ...view(month), months: [month, monthAfter(month), monthAfter(month, 2)].map(view).filter((row) => row.guides.length) };
  }

  one(id: string) {
    const row = this.rows(id.slice(-7)).find((item) => item.id === id && item.status === 'live');
    if (!row?.data || row.month < today().slice(0, 7)) throw new NotFoundException('This guide is no longer here. See the new ones on Home');
    return { ...card(row), ...row.data, monthIndex: Number(row.month.slice(5)) - 1, name: monthName(row.month), writtenAt: row.writtenAt };
  }

  // ---- Admin ----

  desk() {
    const month = comingMonth(today());
    const rows = this.rows(month);
    const last = rows.map((row) => row.chosenAt).sort().at(-1) ?? null;
    return {
      on: this.on(),
      running: this.running !== null,
      problem: this.problem,
      month: `${monthName(month)} ${month.slice(0, 4)}`,
      lastRunAt: last,
      nextRunAt: last && new Date(Date.parse(last) + week).toISOString(),
      guides: rows.map((row) => ({ ...card(row), status: row.status, position: row.position, writtenAt: row.writtenAt, data: row.data })),
    };
  }

  /** Starts a run now and answers at once: it takes some minutes. */
  start() {
    if (this.running) throw new ConflictException('It is already running');
    void this.work(true);
    return this.desk();
  }

  async show(id: string, body: unknown) {
    const status = (body as { status?: unknown } | null)?.status;
    if (status !== 'live' && status !== 'hidden') throw new BadRequestException('Status is live or hidden');
    const row = this.rows(id.slice(-7)).find((item) => item.id === id);
    if (!row) throw new NotFoundException('Guide not found');
    if (status === 'live' && !row.data) throw new BadRequestException('It is still being written');
    await this.store.put('monthGuides', { ...row, status });
    return this.desk();
  }

  // ---- The weekly work ----

  /** One run at a time. `now`: choose again even if the week is not over. */
  work(now = false): Promise<void> {
    this.running ??= this.run(now)
      .catch((error: Error) => {
        this.problem = error.message;
        this.logger.warn(`Month guides: ${error.message}`);
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async run(now: boolean) {
    this.problem = '';
    const month = comingMonth(today());
    const last = this.store.filter('monthGuides', (row) => row.month === month).map((row) => Date.parse(row.chosenAt)).sort((a, b) => b - a)[0];
    const due = now || last === undefined || Date.now() - last >= week;
    if (prepared(this.content, month).length) {
      if (due) await this.refresh([month, monthAfter(month), monthAfter(month, 2)]);
    } else {
      if (due) await this.pickPlaces(month);
      await this.writeAll(month);
    }
    // The month before the current one is over for everyone.
    await this.store.remove('monthGuides', (row) => row.month < today().slice(0, 7));
  }

  /** Researched months need no AI. Only what people read about right now is looked up again. */
  private async refresh(months: string[]) {
    const rows = months.filter((month) => prepared(this.content, month).length).flatMap((month) => this.rows(month));
    for (const name of new Set(rows.map((row) => row.place))) {
      const place = guidePlaces.find((one) => one.name === name);
      const page = place && (await this.sources.pages([place.page])).get(place.page);
      if (!page) continue;
      const names = place.towns.length ? place.towns : districts(page);
      const near = names.length ? [...(await this.sources.pages(names)).values()] : [];
      const { points, trending } = await this.onTheMap(place, [page, ...near]);
      const chosenAt = new Date().toISOString();
      await this.store.put('monthGuides', rows.filter((row) => row.place === name).map((row) => ({ ...row, status: this.store.find('monthGuides', (one) => one.id === row.id)?.status === 'hidden' ? ('hidden' as const) : row.status, chosenAt, data: { ...row.data!, points: points.filter((one) => one.kind !== 'see'), trending } })));
    }
  }

  private async pickPlaces(month: string) {
    const pages = await this.sources.pages(guidePlaces.map((row) => row.page));
    const entities = await this.sources.entities([...new Set([...pages.values()].map((page) => page.item).filter(Boolean))]);
    const reads = await this.sources.reads([...new Set([...entities.values()].map((entity) => entity.article).filter(Boolean))]);
    const candidates: Candidate[] = [];
    for (const place of guidePlaces) {
      const page = pages.get(place.page);
      const climate = page && (await this.sources.climate(place.lat, place.lng));
      if (!page || !climate || (!place.towns.length && thin(page))) continue;
      candidates.push({ place, climate, reads: reads.get(entities.get(page.item)?.article ?? '') ?? null });
    }
    if (candidates.length < enough) throw new Error(`Only ${candidates.length} places could be looked at. Trying again in an hour`);
    const chosenAt = new Date().toISOString();
    const held = new Map(this.rows(month).map((row) => [row.id, row]));
    const m = Number(month.slice(5)) - 1;
    const rows = choose(candidates, month).map((row, i): MonthGuide => {
      const id = `${slug(row.place.name)}-${month}`;
      const before = held.get(id);
      return {
        id,
        month,
        land: row.place.land,
        place: row.place.name,
        lat: row.place.lat,
        lng: row.place.lng,
        position: i + 1,
        status: before?.status ?? 'writing',
        reason: row.reason,
        high: row.climate.high[m],
        rain: row.climate.rain[m],
        growth: row.growth,
        fingerprint: before?.fingerprint ?? '',
        data: before?.data ?? null,
        chosenAt,
        writtenAt: before?.writtenAt ?? null,
      };
    });
    await this.store.put('monthGuides', rows);
    const kept = new Set(rows.map((row) => row.id));
    // A place taken off by a person stays known, so it does not come back next week.
    await this.store.remove('monthGuides', (row) => row.month === month && !kept.has(row.id) && row.status !== 'hidden');
  }

  private async writeAll(month: string) {
    for (const row of this.rows(month)) {
      if (row.status === 'hidden' || (row.writtenAt && row.writtenAt >= row.chosenAt)) continue;
      if (this.gemini.configured() && this.allowance.limits().paused) throw new Error('The AI is paused by an admin');
      try {
        await this.write(row);
      } catch (error) {
        // A busy AI is busy for all of them. Anything else is about this place, so the others go on.
        if (error instanceof GeminiError) throw error;
        this.problem = (error as Error).message;
        this.logger.warn(`Month guides: ${this.problem}`);
      }
    }
  }

  private async write(row: MonthGuide) {
    const place = guidePlaces.find((one) => one.land === row.land && one.name === row.place);
    if (!place) return;
    const land = landOf(place.land);
    const pages = await this.sources.pages([place.page, ...(land.page ? [land.page] : [])]);
    const page = pages.get(place.page);
    if (!page) throw new Error(`${place.name}: its article did not load`);
    // Big cities and islands keep their sights in articles of their own.
    const names = place.towns.length ? place.towns : districts(page);
    const near = names.length ? [...(await this.sources.pages(names)).values()] : [];
    const advice = await this.sources.advice(land.advice);
    const events = land.name === 'Thailand' ? await this.sources.thaiFestivals(row.month, monthName(row.month)) : null;
    const country = land.page ? pages.get(land.page) : undefined;
    const fingerprint = createHash('sha256')
      .update([...[page, country, ...near].map((one) => one?.revision ?? 0), advice?.updatedAt ?? '', events?.url ?? ''].join('|'))
      .digest('hex')
      .slice(0, 24);
    const { points, trending } = await this.onTheMap(place, [page, ...near]);
    const dated = await this.dated(land.name, place.name, land.holidays, row.month);
    const climate = (await this.sources.climate(place.lat, place.lng)) ?? row.data?.climate;
    if (!climate) throw new Error(`${place.name}: its weather did not load`);
    const fresh = { points, trending, climate };
    const writtenAt = new Date().toISOString();

    if (row.data && row.fingerprint === fingerprint) {
      await this.save(row, { data: { ...row.data, ...fresh, festivals: merge(dated, row.data.festivals) }, writtenAt });
      return;
    }
    const texts: SourceText[] = [
      { id: 'place', ...voyage(page.title), text: excerpt(page, parts) },
      ...near.map((one, i) => ({ id: `part${i + 1}`, ...voyage(one.title), text: excerpt(one, [[['See'], 2500], [['Do'], 1500], [['Eat'], 2500]]) })),
      ...(country ? [{ id: 'country', ...voyage(country.title), text: excerpt(country, landParts) }] : []),
      ...(advice ? [{ id: 'advice', ...uk(land.advice), text: advice.text.slice(0, 14_000) }] : []),
      ...(events ? [{ id: 'events', label: 'Tourism Authority of Thailand news', url: events.url, text: events.text.slice(0, 12_000) }] : []),
    ].filter((one) => one.text);
    const name = monthName(row.month);
    const { value } = await this.gemini.generate({ system: guideSystem, parts: [{ text: guidePrompt(place.name, land.name, name, texts) }], schema: guideSchema, temperature: 0.2, timeoutMs: 150_000, backupAfterMs: 140_000 });
    const { dropped, ...said } = readGuide(value, texts, name);
    const dry = dryLine(climate, Number(row.month.slice(5)) - 1);
    if (dry) said.why = [{ ...dry, source: nasa }, ...said.why.filter((line) => !/dr(y|ie)/i.test(line.title))].slice(0, 3);
    const data: GuideData = { ...said, ...fresh, festivals: merge(dated, said.festivals), sources: used(texts, trending.length > 0) };
    const ready = complete(data);
    this.logger.log(`${place.name}, ${name}: ${ready ? 'ready' : 'too thin, to be looked at'}, ${dropped} lines without proof left out`);
    // A thinner answer never takes the place of a good guide.
    if (!ready && row.data && complete(row.data)) return this.save(row, { data: { ...row.data, ...fresh }, writtenAt });
    return this.save(row, { data, fingerprint, writtenAt, status: ready ? 'live' : 'review' });
  }

  /** What an admin decided while it was being written wins. */
  private async save(row: MonthGuide, change: Partial<MonthGuide>) {
    const now = this.store.find('monthGuides', (item) => item.id === row.id);
    if (!now) return;
    const status = now.status === 'hidden' || (now.status === 'live' && change.status === 'review') ? now.status : (change.status ?? now.status);
    await this.store.put('monthGuides', { ...now, ...change, status });
  }

  private async onTheMap(place: GuidePlace, pages: WikiPage[]): Promise<{ points: GuidePoint[]; trending: GuideTrend[] }> {
    const rows = pages.flatMap((page) => listings(page.text));
    const ids = [...new Set(rows.map((row) => row.wikidata).filter(Boolean))].slice(0, 50);
    const entities = ids.length ? await this.sources.entities(ids) : new Map<string, Entity>();
    const placed = rows.map((row) => ({ ...row, ...where(row, entities.get(row.wikidata)), article: entities.get(row.wikidata)?.article ?? '' }));
    const reach = placed.filter((row) => row.lat === null || metresBetween(place, { lat: row.lat, lng: row.lng! }) < 60_000);
    const reads = await this.sources.reads([...new Set(reach.map((row) => row.article).filter(Boolean))]);
    const views = (article: string) => reads.get(article)?.now ?? 0;
    const pinned = reach.filter((row) => row.lat !== null).sort((a, b) => views(b.article) - views(a.article));
    const room = { see: 8, do: 4, eat: 4 };
    const points = pinned.filter((row) => (room[row.kind] -= 1) >= 0).map(({ name, kind, lat, lng }) => ({ name, kind, lat: lat!, lng: lng! }));
    const trending = reach
      .flatMap((row): GuideTrend[] => {
        const read = reads.get(row.article);
        if (!read || read.now < 300 || read.before < 200) return [];
        const growth = Math.round((read.now / read.before - 1) * 100);
        return [{ name: row.name, kind: row.kind, growth, views: read.now, lat: row.lat, lng: row.lng, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(row.article.replaceAll(' ', '_'))}` }];
      })
      // What is rising comes first, then what is read most.
      .sort((a, b) => Number(b.growth >= rising) - Number(a.growth >= rising) || (a.growth >= rising ? b.growth - a.growth : b.views - a.views))
      .filter((row, i, all) => all.findIndex((other) => other.url === row.url) === i)
      .slice(0, 8);
    return { points, trending };
  }

  /** Holidays and our own seasons: these have dates, so they need no AI. */
  private async dated(land: string, place: string, holidays: string, month: string): Promise<GuideFestival[]> {
    const found = await this.sources.holidays(holidays, month);
    return [
      ...seasonsIn(land, month, place).map((row) => ({ title: row.why.replace(/^(for|to) (the )?/, '').replace(/^./, (c) => c.toUpperCase()), when: row.when, text: `One of our reasons to go to ${land}.`, source: own })),
      ...found.map((row) => ({ title: row.name, when: `${Number(row.date.slice(8))} ${monthNames[Number(row.date.slice(5, 7)) - 1]}`, text: 'Public holiday. Banks and offices can be closed, and trains and hotels fill up.', source: calendar })),
    ].slice(0, 8);
  }
}

/** `page`: its own page, when we looked into the place ourselves. */
function card(row: MonthGuide) {
  return { id: row.id, place: row.place, country: row.land, month: `${monthName(row.month)} ${row.month.slice(0, 4)}`, cover: landOf(row.land)?.cover ?? 'dunes', lat: row.lat, lng: row.lng, reason: row.reason, high: Math.round(row.high), rain: row.rain, growth: row.growth, summary: row.data?.summary ?? '', page: row.fingerprint.startsWith('researched') ? row.id.slice(0, -8) : '' };
}

/** The four parts of a big city its own article names most. */
export function districts(page: WikiPage) {
  const count = new Map<string, number>();
  for (const [, name] of page.text.matchAll(/\[\[([^\]|#]+\/[^\]|#]+)/g)) if (name.startsWith(`${page.title}/`)) count.set(name, (count.get(name) ?? 0) + 1);
  return count.size < 3 ? [] : [...count].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name]) => name);
}

/** Too little about getting around, or to put on a map, for a guide. */
export function thin(page: WikiPage) {
  if (districts(page).length) return false;
  return section(page.text, 'Get around').length < 350 || listings(page.text).filter((row) => row.lat !== null || row.wikidata).length < 5;
}

function excerpt(page: WikiPage, wanted: [string[], number][]) {
  return wanted
    .map(([headings, max]) => {
      const text = plain(section(page.text, ...headings)).slice(0, max);
      return text && `## ${headings[0]}\n${text}`;
    })
    .filter(Boolean)
    .join('\n\n');
}

function where(row: Listing, entity: Entity | undefined) {
  return row.lat !== null ? { lat: row.lat, lng: row.lng } : { lat: entity?.lat ?? null, lng: entity?.lng ?? null };
}

/** Dated ones first; the same festival told twice keeps its date. */
export function merge(dated: GuideFestival[], told: GuideFestival[]) {
  const key = (title: string) => title.toLowerCase().replace(/\b(day|festival|the|eve)\b|[^a-z]/g, '');
  const rows = [...dated, ...told.filter((row) => row.source.label !== own.label && row.source.label !== calendar.label)];
  return rows.filter((row, i) => rows.findIndex((other) => key(other.title) === key(row.title)) === i).slice(0, 10);
}

function used(texts: SourceText[], trends: boolean): GuideSource[] {
  return [...texts.map(({ label, url }) => ({ label, url })), nasa, ...(trends ? [readers] : [])];
}
