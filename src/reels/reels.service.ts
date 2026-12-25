import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { AuthUser } from '../auth/auth.user.js';
import { GeminiClient, GeminiError } from './gemini.client.js';
import { PlacesSearch, confidentMatch } from './places-search.js';
import { ReelsStore } from './reels.store.js';
import { placeCategories, type MentionedPlace, type PlaceCategory, type ReelAnalysis, type ReelPlatform, type ReelSource, type SavedPlace, type SavedReel } from './reels.types.js';
import { ourName } from '../planner/country-names.js';
import { codeOf } from '../planner/entry-rules.js';
import { SupadataClient, SupadataError } from './supadata.client.js';

const CONCURRENCY = 3;
const MAX_ATTEMPTS = 3;
/** A person can try a reel again by hand up to this many tries, then once a day. */
const HAND_ATTEMPTS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 30 * DAY_MS;

/** Links one person can keep in a day, read or not. */
const maxKept = 100;

/** Places one person can keep, and add in a day: each new one may cost a search on Google. */
const maxPlaces = 1000;
const maxPlacesADay = 150;

/** Starts the id of a place that Google does not know. It keeps one per person, as Google's id does. */
const ownId = 'own:';
/** The same, when we only know the town it is in: a boat tour, a cooking class. */
const townId = 'town:';

/** Reels whose places are looked for in a day (re-opening a reel you already saved is free). */
const dailyLimit = (user: AuthUser) => (user.role === 'tcc' ? 30 : 10);

const progress: Record<ReelSource['status'], { stage: string; percent: number }> = {
  queued: { stage: 'Waiting to start', percent: 5 },
  reading: { stage: 'Reading the reel', percent: 25 },
  finding: { stage: 'Finding places', percent: 55 },
  pinning: { stage: 'Pinning on the map', percent: 80 },
  ready: { stage: 'Ready', percent: 100 },
  failed: { stage: 'Could not read this reel', percent: 100 },
};

/**
 * Reel → saved places. Supadata reads the reel (caption + transcript),
 * Gemini picks the places day by day, Google Places pins them. The analysis
 * is cached per reel URL and shared; each user reviews it and saves their
 * own copy of the places, grouped by country in Saved → From reels.
 */
@Injectable()
export class ReelsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReelsService.name);
  private running = new Set<string>();
  private waiting: string[] = [];
  private timers = new Set<NodeJS.Timeout>();
  private stopped = false;
  /** Set false in tests to drive the pipeline by hand. */
  autoRun = true;

  constructor(
    private readonly store: ReelsStore,
    private readonly supadata: SupadataClient,
    private readonly gemini: GeminiClient,
    private readonly places: PlacesSearch,
    private readonly notifications: NotificationsService,
  ) {}

  async onModuleInit() {
    await this.store.whenReady();
    // Resume anything a restart interrupted.
    for (const source of this.store.filter('sources', (row) => !['ready', 'failed'].includes(row.status))) {
      this.enqueue(source.id);
    }
  }

  onModuleDestroy() {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
  }

  // ---- user routes -------------------------------------------------------------

  async add(user: AuthUser, body: unknown) {
    const raw = typeof (body as { url?: unknown })?.url === 'string' ? ((body as { url: string }).url).trim() : '';
    if (!raw) throw new BadRequestException('Paste a reel link');
    const { platform, url, urlKey } = normalizeReelUrl(raw);
    let source = this.store.find('sources', (row) => row.urlKey === urlKey);
    const existing = source && this.store.find('reels', (row) => row.userId === user.id && row.sourceId === source!.id);
    if (existing) {
      if (existing.status === 'failed' && source && this.retryable(source) && !this.unread(user)) await this.requeue(source);
      return this.reelView(this.own(user, existing.id));
    }

    const since = Date.now() - DAY_MS;
    if (this.store.filter('reels', (row) => row.userId === user.id && Date.parse(row.createdAt) > since).length >= maxKept) throw new HttpException(`You can save up to ${maxKept} reels a day`, HttpStatus.TOO_MANY_REQUESTS);
    // The link is kept either way. This is why its places are not looked for now.
    const unread = this.unread(user);

    const now = new Date().toISOString();
    if (!source) {
      source = {
        id: randomUUID(),
        urlKey,
        platform,
        url,
        authorHandle: '',
        caption: '',
        thumbnailUrl: '',
        durationS: null,
        transcript: null,
        analysis: null,
        status: unread ? 'failed' : 'queued',
        error: unread,
        attempts: 0,
        cost: {},
        createdAt: now,
        updatedAt: now,
      };
      await this.store.put('sources', source);
      if (!unread) this.enqueue(source.id);
    } else if (!unread && source.status === 'ready' && Date.now() - Date.parse(source.updatedAt) > CACHE_MS) {
      await this.requeue(source, true);
    } else if (!unread && source.status === 'failed' && this.retryable(source)) {
      await this.requeue(source);
    }
    source = this.store.find('sources', (row) => row.id === source!.id)!;
    const ready = source.status === 'ready';
    const reel: SavedReel = {
      id: randomUUID(),
      userId: user.id,
      sourceId: source.id,
      country: ready ? (source.analysis?.country ?? '') : '',
      destination: ready ? (source.analysis?.destination ?? '') : '',
      status: ready ? 'review' : source.status === 'failed' ? 'failed' : 'processing',
      createdAt: now,
      updatedAt: now,
    };
    await this.store.put('reels', reel);
    return this.reelView(reel);
  }

  /** This person's reels being read now, or read in the last day. A second try counts too. */
  private readToday(user: AuthUser) {
    const since = Date.now() - DAY_MS;
    return this.store.filter('reels', (row) => {
      if (row.userId !== user.id) return false;
      const { status, attempts, updatedAt } = this.source(row);
      return !['ready', 'failed'].includes(status) || (attempts > 0 && Date.parse(updatedAt) > since);
    }).length;
  }

  /** Why a new reel's places cannot be looked for right now; empty when they can. */
  private unread(user: AuthUser) {
    if (!this.supadata.configured() || !this.gemini.configured()) return 'Finding the places in reels is not switched on yet';
    return this.readToday(user) >= dailyLimit(user) ? `Places are found in ${dailyLimit(user)} new reels a day. Try this one again tomorrow` : '';
  }

  list(user: AuthUser) {
    return this.store
      .filter('reels', (row) => row.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => this.reelView(row));
  }

  one(user: AuthUser, id: string) {
    return this.reelView(this.own(user, id), true);
  }

  /** Saves the chosen places. `places` omitted = every confident match. */
  async save(user: AuthUser, id: string, body: unknown) {
    const reel = this.own(user, id);
    const source = this.source(reel);
    if (!source.analysis || source.status !== 'ready') throw new BadRequestException('This reel is still being read');
    const choices = Array.isArray((body as { places?: unknown })?.places) ? ((body as { places: unknown[] }).places as unknown[]) : null;
    const picked = new Map<string, string | null>();
    if (choices) {
      for (const item of choices) {
        const choice = (item ?? {}) as Record<string, unknown>;
        if (typeof choice.key !== 'string') throw new BadRequestException('Each place needs its key');
        picked.set(choice.key, typeof choice.placeId === 'string' && choice.placeId ? choice.placeId : null);
      }
    }
    const now = new Date().toISOString();
    const mine = new Map(this.store.filter('places', (row) => row.userId === user.id).map((row) => [row.googlePlaceId, row]));
    const rows: SavedPlace[] = [];
    for (const day of source.analysis.days) {
      for (const place of day.places) {
        const chosenId = choices ? picked.get(place.key) : place.match?.googlePlaceId;
        if (!chosenId) continue;
        const match = [place.match, ...place.options].find((option) => option?.googlePlaceId === chosenId);
        if (!match) throw new BadRequestException(`Pick one of the suggested places for ${place.name}`);
        if (mine.has(match.googlePlaceId) || rows.some((row) => row.googlePlaceId === match.googlePlaceId)) continue;
        rows.push({
          id: randomUUID(),
          userId: user.id,
          googlePlaceId: match.googlePlaceId,
          name: match.name || place.name,
          category: place.category,
          lat: match.lat,
          lng: match.lng,
          address: match.address,
          city: match.city || place.area,
          country: match.country || source.analysis.country,
          rating: match.rating,
          mapsUrl: match.mapsUrl,
          photoName: match.photoName,
          savedReelId: reel.id,
          day: day.day,
          quote: place.quote,
          tip: place.tip,
          note: '',
          createdAt: now,
        });
      }
    }
    if (rows.length) await this.store.put('places', rows);
    const linked = this.store.filter('places', (row) => row.savedReelId === reel.id);
    const country = source.analysis.country || mostCommon(linked.map((row) => row.country)) || reel.country;
    const next: SavedReel = { ...reel, status: 'saved', country, destination: source.analysis.destination, updatedAt: now };
    await this.store.put('reels', next);
    return { ...this.reelView(next, true), added: rows.length, alreadySaved: linked.length - rows.length };
  }

  async removeReel(user: AuthUser, id: string) {
    const reel = this.own(user, id);
    await this.store.remove('places', (row) => row.userId === user.id && row.savedReelId === reel.id);
    await this.store.remove('reels', (row) => row.id === reel.id);
  }

  countries(user: AuthUser) {
    const counts = new Map<string, { country: string; places: number; reels: number }>();
    const bump = (country: string, field: 'places' | 'reels') => {
      const key = country || '';
      const row = counts.get(key) ?? { country: key, places: 0, reels: 0 };
      row[field] += 1;
      counts.set(key, row);
    };
    for (const row of this.store.filter('places', (item) => item.userId === user.id)) bump(row.country, 'places');
    for (const row of this.store.filter('reels', (item) => item.userId === user.id && item.status === 'saved')) bump(row.country, 'reels');
    return [...counts.values()].sort((a, b) => b.places - a.places || a.country.localeCompare(b.country));
  }

  savedReels(user: AuthUser, country?: string) {
    return this.store
      .filter('reels', (row) => row.userId === user.id && row.status === 'saved' && (!country || row.country === country.toUpperCase()))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((reel) => {
        const places = this.store.filter('places', (row) => row.savedReelId === reel.id);
        const days = [...new Set(places.map((row) => row.day ?? 1))]
          .sort((a, b) => a - b)
          .map((day) => ({
            day,
            title: this.source(reel).analysis?.days.find((item) => item.day === day)?.title ?? '',
            places: places.filter((row) => (row.day ?? 1) === day).map(placeView),
          }));
        return { ...this.reelView(reel), days };
      });
  }

  savedPlaces(user: AuthUser, country?: string) {
    return this.store
      .filter('places', (row) => row.userId === user.id && (!country || row.country === country.toUpperCase()))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(placeView);
  }

  /**
   * Keeps any place for later. Saving it again gives the one already kept.
   * Google's photo and rating are not stored: the app reads them live.
   */
  async savePlace(user: AuthUser, body: unknown) {
    const row = (body ?? {}) as Record<string, unknown>;
    const text = (key: string, max: number) => (typeof row[key] === 'string' ? (row[key] as string).replace(/\s+/g, ' ').trim().slice(0, max) : '');
    const name = text('name', 160);
    const category = row.category as PlaceCategory;
    const town = text('place', 100);
    const destination = ourName(text('destination', 80));
    if (!name) throw new BadRequestException('A place needs a name');
    if (!placeCategories.includes(category)) throw new BadRequestException('Unknown kind of place');
    const placeId = /^[A-Za-z0-9_-]{10,300}$/.test(text('placeId', 301)) ? text('placeId', 300) : '';
    const mine = this.store.filter('places', (item) => item.userId === user.id);
    const kept = mine.find((item) => (placeId ? item.googlePlaceId === placeId : same(item.name, name) && (!town || same(item.city, town))));
    if (kept) return placeView(kept);
    if (mine.length >= maxPlaces) throw new BadRequestException(`You can save up to ${maxPlaces} places. Remove some first`);
    const since = Date.now() - DAY_MS;
    if (mine.filter((item) => !item.savedReelId && Date.parse(item.createdAt) > since).length >= maxPlacesADay) throw new HttpException(`You can save up to ${maxPlacesADay} places a day`, HttpStatus.TOO_MANY_REQUESTS);

    const country = codeOf(destination);
    const known = point(row.lat, row.lng);
    let match = null;
    if (!placeId || !known) {
      const found = await this.places.search([name, town, destination].filter((part, i, all) => part && all.indexOf(part) === i).join(', '), country, known).catch(() => []);
      match = found.find((option) => option.googlePlaceId === placeId) ?? found.find((option) => confidentMatch(name, option, country)) ?? null;
    }
    const spot = known ?? (match && { lat: match.lat, lng: match.lng });
    const at = spot ?? (town || destination ? await this.places.center(town || destination, country).catch(() => null) : null);
    if (!at) throw new BadRequestException(`We could not find ${name} on the map, so it is not saved`);
    const googlePlaceId = placeId || match?.googlePlaceId || `${spot ? ownId : townId}${[country, town, name].join('|').toLowerCase()}`.slice(0, 300);
    const again = this.store.find('places', (item) => item.userId === user.id && item.googlePlaceId === googlePlaceId);
    if (again) return placeView(again);
    const mapsUrl = text('mapsUrl', 500);
    const place: SavedPlace = {
      id: randomUUID(),
      userId: user.id,
      googlePlaceId,
      name,
      category,
      ...at,
      address: text('address', 300) || (match?.address ?? ''),
      city: town || (match?.city ?? ''),
      country: country || (match?.country ?? ''),
      rating: null,
      mapsUrl: /^https:\/\/(www\.|maps\.)?google\.com\//.test(mapsUrl) ? mapsUrl : (match?.mapsUrl ?? ''),
      photoName: '',
      savedReelId: null,
      day: null,
      quote: '',
      tip: '',
      note: '',
      createdAt: new Date().toISOString(),
    };
    await this.store.put('places', place);
    return placeView(place);
  }

  async updatePlace(user: AuthUser, id: string, body: unknown) {
    const row = this.store.find('places', (item) => item.id === id && item.userId === user.id);
    if (!row) throw new NotFoundException('That place was not found');
    const note = (body as { note?: unknown })?.note;
    if (typeof note !== 'string' || note.length > 500) throw new BadRequestException('Note must be text up to 500 characters');
    const next = { ...row, note: note.trim() };
    await this.store.put('places', next);
    return placeView(next);
  }

  async removePlace(user: AuthUser, id: string) {
    if (!this.store.find('places', (item) => item.id === id && item.userId === user.id)) throw new NotFoundException('That place was not found');
    await this.store.remove('places', (item) => item.id === id);
  }

  // ---- pipeline -----------------------------------------------------------------

  enqueue(sourceId: string) {
    if (this.running.has(sourceId) || this.waiting.includes(sourceId)) return;
    this.waiting.push(sourceId);
    if (this.autoRun) this.pump();
  }

  private pump() {
    while (!this.stopped && this.running.size < CONCURRENCY && this.waiting.length) {
      const id = this.waiting.shift()!;
      this.running.add(id);
      this.process(id)
        .catch((error: unknown) => this.logger.error(`Reel ${id} crashed`, error as Error))
        .finally(() => {
          this.running.delete(id);
          this.pump();
        });
    }
  }

  /** Runs every queued reel to the end. For tests. */
  async drain() {
    while (this.waiting.length) await this.process(this.waiting.shift()!);
  }

  async process(sourceId: string) {
    let source = this.store.find('sources', (row) => row.id === sourceId);
    if (!source || source.status === 'ready' || source.status === 'failed') return;
    const step = async (patch: Partial<ReelSource>) => {
      source = { ...source!, ...patch, updatedAt: new Date().toISOString() };
      await this.store.put('sources', source);
    };
    try {
      await step({ status: 'reading', attempts: source.attempts + 1, error: '' });
      // A try that got the words but no places does not pay to read the reel again.
      const again = source.attempts > 1 && Boolean(source.caption || source.transcript);
      if (!again) await this.read(source, step);
      await step({ status: 'finding' });
      if (!source.caption && !source.transcript) throw new SupadataError('This reel has no caption or speech to read', 'not_found');

      const found = await this.gemini.extractPlaces({ caption: source.caption, transcript: source.transcript?.lines ?? [], authorHandle: source.authorHandle });
      await step({ status: 'pinning', cost: { ...source.cost, geminiTokens: (source.cost.geminiTokens ?? 0) + found.tokens } });

      const callsBefore = this.places.calls;
      const center = await this.places.center(found.destination, found.country).catch(() => null);
      const days: ReelAnalysis['days'] = [];
      let index = 0;
      for (const day of found.days) {
        const places: MentionedPlace[] = [];
        for (const place of day.places) {
          const query = [place.name, place.area].filter(Boolean).join(', ');
          const options = await this.places.search(query, found.country, center).catch(() => []);
          const top = options[0];
          places.push({
            key: `p${++index}`,
            ...place,
            match: top && confidentMatch(place.name, top, found.country) ? top : null,
            options,
          });
        }
        days.push({ day: day.day, title: day.title, places });
      }
      const analysis: ReelAnalysis = { country: found.country, destination: found.destination, summary: found.summary, days, model: found.model };
      await step({
        analysis,
        status: 'ready',
        cost: { ...source.cost, placesCalls: (source.cost.placesCalls ?? 0) + (this.places.calls - callsBefore) },
      });
      await this.settleReels(source, 'review');
    } catch (error) {
      const retry = (error instanceof SupadataError && error.retryable) || (error instanceof GeminiError && error.retryable);
      const reason = error instanceof Error ? error.message : 'Something went wrong';
      const message = error instanceof GeminiError && error.retryable ? 'Niya is busy right now. Try again in a few minutes' : reason;
      if (retry && source.attempts < MAX_ATTEMPTS && !this.stopped) {
        await step({ status: 'queued', error: message });
        if (this.autoRun) {
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            this.enqueue(sourceId);
          }, 30_000 * source.attempts);
          timer.unref();
          this.timers.add(timer);
        }
        return;
      }
      this.logger.warn(`Reel ${source.urlKey} failed: ${reason}`);
      await step({ status: 'failed', error: message });
      await this.settleReels(source, 'failed');
    }
  }

  /** The words of the reel, from Supadata. Each call costs credits. */
  private async read(source: ReelSource, step: (patch: Partial<ReelSource>) => Promise<void>) {
    const meta = await this.supadata.metadata(source.url);
    const transcript = await this.supadata.transcript(source.url);
    const credits = 1 + (transcript ? (transcript.generated ? Math.max(1, Math.ceil((meta.durationS ?? 60) / 60)) * 2 : 1) : 0);
    await step({
      authorHandle: meta.authorHandle,
      caption: meta.caption,
      thumbnailUrl: meta.thumbnailUrl,
      durationS: meta.durationS,
      transcript: transcript ? { lang: transcript.lang, lines: transcript.lines } : null,
      cost: { ...source.cost, supadataCredits: (source.cost.supadataCredits ?? 0) + credits },
    });
  }

  private async settleReels(source: ReelSource, status: 'review' | 'failed') {
    const rows = this.store.filter('reels', (row) => row.sourceId === source.id && row.status === 'processing');
    if (!rows.length) return;
    const now = new Date().toISOString();
    await this.store.put(
      'reels',
      rows.map((row) => ({ ...row, status, country: source.analysis?.country ?? '', destination: source.analysis?.destination ?? '', updatedAt: now })),
    );
    const found = source.analysis?.destination || source.analysis?.country;
    for (const row of rows) {
      await this.notifications.tell(row.userId, {
        kind: 'reel', topic: `reel:${row.id}`, go: `/account/reels/${row.id}`,
        ...(status === 'review' ? { title: found ? `Your reel about ${source.analysis?.destination || 'a trip'} is ready` : 'Your reel is ready', body: 'Pick the places to save' } : { title: 'We could not read a reel you saved', body: 'The link is kept. You can still watch it' }),
      });
    }
  }

  private retryable(source: ReelSource) {
    if (/private|restricted|not found|no caption/i.test(source.error)) return false;
    return source.attempts < HAND_ATTEMPTS || Date.parse(source.updatedAt) < Date.now() - DAY_MS;
  }

  private async requeue(source: ReelSource, fresh = false) {
    await this.store.put('sources', { ...source, status: 'queued', error: '', ...(fresh ? { attempts: 0 } : {}), updatedAt: new Date().toISOString() });
    const now = new Date().toISOString();
    const stuck = this.store.filter('reels', (row) => row.sourceId === source.id && row.status === 'failed');
    if (stuck.length) await this.store.put('reels', stuck.map((row) => ({ ...row, status: 'processing' as const, updatedAt: now })));
    this.enqueue(source.id);
  }

  // ---- helpers ------------------------------------------------------------------------

  private own(user: AuthUser, id: string) {
    const reel = this.store.find('reels', (row) => row.id === id && row.userId === user.id);
    if (!reel) throw new NotFoundException('That reel was not found');
    return reel;
  }

  private source(reel: SavedReel) {
    const source = this.store.find('sources', (row) => row.id === reel.sourceId);
    if (!source) throw new NotFoundException('That reel was not found');
    return source;
  }

  private reelView(reel: SavedReel, detail = false) {
    const source = this.source(reel);
    const saved = new Set(detail ? this.store.filter('places', (row) => row.userId === reel.userId).map((row) => row.googlePlaceId) : []);
    // A processing reel follows its source's live status.
    return {
      id: reel.id,
      status: reel.status,
      progress: reel.status === 'processing' ? progress[source.status] : undefined,
      error: reel.status === 'failed' ? source.error : undefined,
      url: source.url,
      platform: source.platform,
      authorHandle: source.authorHandle,
      thumbnailUrl: source.thumbnailUrl,
      country: reel.country,
      destination: reel.destination,
      createdAt: reel.createdAt,
      caption: source.caption,
      /** Places found in it, and how many of them this person saved. */
      found: source.analysis?.days.reduce((total, day) => total + day.places.length, 0) ?? 0,
      kept: this.store.filter('places', (row) => row.savedReelId === reel.id).length,
      canRetry: reel.status === 'failed' && this.retryable(source),
      ...(detail && source.analysis
        ? {
            summary: source.analysis.summary,
            days: source.analysis.days.map((day) => ({
              day: day.day,
              title: day.title,
              places: day.places.map((place) => ({
                key: place.key,
                name: place.name,
                category: place.category,
                area: place.area,
                quote: place.quote,
                atSecond: place.atSecond,
                tip: place.tip,
                match: place.match ? matchView(place.match) : null,
                options: place.options.map(matchView),
                needsChoice: !place.match && place.options.length > 0,
                notFound: place.options.length === 0,
                /** The one of these this person already saved. */
                savedPlaceId: [place.match, ...place.options].find((option) => option && saved.has(option.googlePlaceId))?.googlePlaceId ?? '',
              })),
            })),
          }
        : {}),
    };
  }
}

function matchView(match: NonNullable<MentionedPlace['match']>) {
  return {
    placeId: match.googlePlaceId,
    name: match.name,
    address: match.address,
    city: match.city,
    country: match.country,
    lat: match.lat,
    lng: match.lng,
    rating: match.rating,
    ratingCount: match.ratingCount,
    mapsUrl: match.mapsUrl,
    photoPath: match.photoName ? `/places/photo?name=${encodeURIComponent(match.photoName)}` : '',
  };
}

function placeView(row: SavedPlace) {
  const { userId: _userId, photoName, googlePlaceId, ...rest } = row;
  // The middle of a town is not where the place is.
  const at = googlePlaceId.startsWith(townId) ? { lat: null, lng: null } : {};
  return { ...rest, ...at, googlePlaceId: /^(own|town):/.test(googlePlaceId) ? '' : googlePlaceId, countryName: countryName(row.country), photoPath: photoName ? `/places/photo?name=${encodeURIComponent(photoName)}` : '' };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const regions = new Intl.DisplayNames(['en'], { type: 'region' });

/** Our name of a country from its code: "Korea", not "South Korea". */
function countryName(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return '';
  return ourName(regions.of(code) ?? '').replace(/ SAR China$/, '');
}

function point(lat: unknown, lng: unknown) {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function mostCommon(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values.filter(Boolean)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** Accepts Instagram reels/posts, YouTube (incl. Shorts), TikTok and X videos. Strips tracking. */
export function normalizeReelUrl(raw: string): { platform: ReelPlatform; url: string; urlKey: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('That link is not valid');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BadRequestException('That link is not valid');
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
  const path = url.pathname.replace(/\/+$/, '');
  const instagram = host === 'instagram.com' ? path.match(/^\/(?:[^/]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/) : null;
  if (instagram) {
    const kind = instagram[1] === 'reels' ? 'reel' : instagram[1];
    return { platform: 'instagram', url: `https://www.instagram.com/${kind}/${instagram[2]}/`, urlKey: `instagram:${instagram[2]}` };
  }
  const short = host === 'youtu.be' ? path.match(/^\/([A-Za-z0-9_-]{6,})/) : null;
  const shorts = host === 'youtube.com' ? path.match(/^\/shorts\/([A-Za-z0-9_-]{6,})/) : null;
  const youtubeId = short?.[1] ?? shorts?.[1] ?? (host === 'youtube.com' ? url.searchParams.get('v') : null);
  if (youtubeId && /^[A-Za-z0-9_-]{6,}$/.test(youtubeId)) {
    return { platform: 'youtube', url: `https://www.youtube.com/watch?v=${youtubeId}`, urlKey: `youtube:${youtubeId}` };
  }
  const tiktok = host === 'tiktok.com' || host.endsWith('.tiktok.com') ? path.match(/\/video\/(\d+)/) : null;
  if (tiktok) return { platform: 'tiktok', url: `https://www.tiktok.com${path}`, urlKey: `tiktok:${tiktok[1]}` };
  const tweet = host === 'x.com' || host === 'twitter.com' ? path.match(/^\/([^/]+)\/status\/(\d+)/) : null;
  if (tweet) return { platform: 'x', url: `https://x.com/${tweet[1]}/status/${tweet[2]}`, urlKey: `x:${tweet[2]}` };
  throw new BadRequestException('Use an Instagram reel, YouTube, TikTok or X video link');
}
