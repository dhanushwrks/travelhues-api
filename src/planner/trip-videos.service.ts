import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { startEarly } from '../http/mp4-start.js';
import { sealFile } from '../http/sealed-files.js';
import { mediaDir } from '../http/uploads.js';
import { RateLimit } from '../maps/rate-limit.js';
import { normalizeReelUrl } from '../reels/reels.service.js';
import { StoreService } from '../store/store.service.js';
import { PlannerService } from './planner.service.js';
import { PlannerStore } from './planner.store.js';
import type { TripVideo } from './planner.types.js';
import { TripVideoFiles } from './trip-video-files.js';

type Actor = { id: string };

/** A minute of phone video once the app has made it smaller; far more than it needs. */
export const maxVideoBytes = 40_000_000;
const tooBig = 'That video is too big. Pick a shorter one.';
const maxVideos = 30;
const onHome = 10;
/** Of one country, to swipe through while planning. */
const ofCountry = 24;

/** Asks YouTube whether anyone can watch a video, and whether it may play outside YouTube. */
@Injectable()
export class YoutubeCheck {
  async look(url: string): Promise<{ title: string } | null> {
    let response: Response;
    try {
      response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new ServiceUnavailableException('YouTube did not answer. Try again in a minute.');
    }
    if (response.status >= 500 || response.status === 429) throw new ServiceUnavailableException('YouTube did not answer. Try again in a minute.');
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as { title?: unknown } | null;
    return { title: typeof body?.title === 'string' ? body.title : '' };
  }
}

/** Asks Instagram whether a reel may be shown in other apps. Nothing of the answer is kept: Meta allows its embeds to be shown, not read. */
@Injectable()
export class InstagramCheck {
  async shows(url: string): Promise<boolean> {
    try {
      const response = await fetch(`https://graph.facebook.com/v27.0/instagram_oembed?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(8000) });
      if (response.ok) return true;
      const body = (await response.json().catch(() => null)) as { error?: { error_subcode?: number } } | null;
      // Not found, private or embeds switched off; or no post at all. Anything else is their trouble, not the creator's.
      return ![2207045, 2207047].includes(body?.error?.error_subcode ?? 0);
    } catch {
      return true;
    }
  }
}

/**
 * Short videos creators put on their trips. A video always belongs to a trip,
 * so a tap has somewhere to go. Uploads are played by the app, YouTube
 * and Instagram by their own players: neither may be copied or played any
 * other way.
 */
@Injectable()
export class TripVideosService {
  private readonly logger = new Logger(TripVideosService.name);
  /** One play and one open a day for each person and video. */
  private counted = { day: '', keys: new Set<string>() };

  constructor(
    private readonly planner: PlannerStore,
    private readonly trips: PlannerService,
    private readonly store: StoreService,
    private readonly youtube: YoutubeCheck,
    private readonly instagram: InstagramCheck,
    private readonly rate: RateLimit,
    private readonly files: TripVideoFiles,
  ) {}

  // ── Home ──────────────────────────────────────────────────────────────────

  /** Promoted first, then each creator's newest, then their next. Of one country when it is given. */
  home(country = '') {
    const profiles = new Map(this.store.getProfiles().map((row) => [row.id, row]));
    const live = new Map(this.trips.liveTemplates().filter((row) => this.trips.goesTo(row, country)).map((row) => [row.id, row]));
    const shown = this.planner
      .filter('videos', (row) => !row.hidden && live.has(row.templateId) && !profiles.get(row.creatorId)?.hidden)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const turn = new Map<string, number>();
    return shown
      .map((row) => {
        const n = turn.get(row.creatorId) ?? 0;
        turn.set(row.creatorId, n + 1);
        return { row, turn: row.promoted ? -1 : n };
      })
      .sort((a, b) => a.turn - b.turn)
      .slice(0, country ? ofCountry : onHome)
      .map(({ row }) => ({
        id: row.id,
        source: row.source,
        url: row.url,
        poster: row.poster,
        instagram: row.instagramUrl ?? '',
        caption: row.caption,
        sample: row.sample,
        trip: this.trips.cardView(live.get(row.templateId)!),
      }));
  }

  async seen(who: string, id: string, body: unknown) {
    const what = (body as { what?: unknown } | null)?.what;
    if (what !== 'play' && what !== 'open') throw new BadRequestException('Say play or open');
    this.rate.take(`video:${who}`, 60, Date.now(), 'Too many requests. Try again in a minute.');
    const video = this.planner.find('videos', (row) => row.id === id);
    if (!video || video.creatorId === who) return;
    const day = new Date().toISOString().slice(0, 10);
    if (this.counted.day !== day || this.counted.keys.size > 50_000) this.counted = { day, keys: new Set() };
    const key = `${who}|${id}|${what}`;
    if (this.counted.keys.has(key)) return;
    this.counted.keys.add(key);
    await this.change(id, (row) => (what === 'play' ? { plays: row.plays + 1 } : { opens: row.opens + 1 }));
  }

  // ── The creator's own ─────────────────────────────────────────────────────

  private view(row: TripVideo) {
    const trip = this.planner.find('templates', (item) => item.id === row.templateId);
    return { ...row, trip: trip ? this.trips.cardView(trip) : null, showing: !row.hidden && trip?.status === 'live' };
  }

  mine(user: Actor) {
    return this.planner
      .filter('videos', (row) => row.creatorId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => this.view(row));
  }

  private ownTrip(user: Actor, id: unknown) {
    const trip = typeof id === 'string' ? this.planner.find('templates', (row) => row.id === id && row.creatorId === user.id && row.status !== 'archived') : undefined;
    if (!trip) throw new BadRequestException('Pick one of your trips');
    return trip;
  }

  async add(user: Actor, body: unknown) {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const trip = this.ownTrip(user, input.tripId);
    const caption = readCaption(input.caption);
    const mine = this.planner.filter('videos', (row) => row.creatorId === user.id);
    if (mine.length >= maxVideos) throw new BadRequestException(`You can keep ${maxVideos} videos. Remove one first.`);
    const raw = typeof input.url === 'string' ? input.url.trim() : '';
    if (!raw) throw new BadRequestException('Add a video or a link');

    let made: Pick<TripVideo, 'source' | 'url' | 'poster' | 'caption'>;
    if (raw.startsWith('/')) {
      if (!/^\/media\/[a-f0-9]{16}\.(mp4|webm|mov)$/.test(raw) || !existsSync(join(mediaDir(), basename(raw)))) throw new BadRequestException('Upload the video again');
      const poster = typeof input.poster === 'string' && /^\/media\/[a-f0-9]{16}\.(jpg|png|webp)$/.test(input.poster) ? input.poster : '';
      made = { source: 'upload', url: raw, poster, caption };
    } else {
      const link = normalizeReelUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (link.platform === 'youtube') {
        const found = await this.youtube.look(link.url);
        if (!found) throw new BadRequestException('That video is private, or its owner does not let it play in other apps. Make it public, or upload it here.');
        const key = link.urlKey.slice('youtube:'.length);
        made = { source: 'youtube', url: link.url, poster: `https://i.ytimg.com/vi/${key}/hqdefault.jpg`, caption: caption || found.title.slice(0, 100) };
      } else if (link.platform === 'instagram') {
        if (!(await this.instagram.shows(link.url))) throw new BadRequestException('Instagram does not show that reel in other apps. Check that your account is public and allows embeds, or upload the video here.');
        made = { source: 'instagram', url: link.url, poster: '', caption };
      } else {
        throw new BadRequestException('Use an Instagram reel or a YouTube link, or upload the video');
      }
    }
    if (mine.some((row) => row.url === made.url)) throw new BadRequestException('You already added that video');
    if (made.source === 'upload') {
      const [url, poster] = await Promise.all([this.files.share(user.id, made.url), this.files.share(user.id, made.poster)]);
      made = { ...made, url, poster };
    }
    const instagramUrl = made.source === 'upload' ? readInstagram(input.instagram) : '';
    const row: TripVideo = {
      id: randomUUID(),
      creatorId: user.id,
      templateId: trip.id,
      ...made,
      instagramUrl,
      sample: false,
      hidden: false,
      promoted: false,
      plays: 0,
      opens: 0,
      createdAt: new Date().toISOString(),
    };
    await this.planner.put('videos', row);
    return this.view(row);
  }

  async edit(user: Actor, id: string, body: unknown) {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const row = this.own(user, id);
    const next: Partial<TripVideo> = {};
    if (input.tripId !== undefined) next.templateId = this.ownTrip(user, input.tripId).id;
    if (input.caption !== undefined) next.caption = readCaption(input.caption);
    if (input.instagram !== undefined && row.source === 'upload') next.instagramUrl = readInstagram(input.instagram);
    return this.view(await this.change(id, () => next));
  }

  async remove(user: Actor, id: string) {
    this.own(user, id);
    await this.files.forget((row) => row.id === id);
  }

  private own(user: Actor, id: string) {
    const row = this.planner.find('videos', (item) => item.id === id && item.creatorId === user.id);
    if (!row) throw new NotFoundException('That video was not found');
    return row;
  }

  /** Reads the row again when its turn comes, so a play counted meanwhile is not lost. */
  private async change(id: string, patch: (row: TripVideo) => Partial<TripVideo>) {
    const next = {} as TripVideo;
    await this.planner.put('videos', next, () => {
      const now = this.planner.find('videos', (row) => row.id === id);
      if (!now) throw new NotFoundException('That video was not found');
      Object.assign(next, now, patch(now));
    });
    return next;
  }

  /** Writes the request's bytes to disk as they come in, so a video never sits in memory. */
  async upload(user: Actor, request: Readable & { headers?: Record<string, unknown> }) {
    // Said before the bytes arrive, while the phone is still listening.
    if (Number(request.headers?.['content-length'] ?? 0) > maxVideoBytes) throw new BadRequestException(tooBig);
    this.rate.take(`video-upload:${user.id}`, 6, Date.now(), 'Too many uploads. Try again in a minute.');
    await mkdir(mediaDir(), { recursive: true });
    const name = randomBytes(8).toString('hex');
    const part = join(mediaDir(), `${name}.part`);
    let size = 0;
    const cap = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        done(size > maxVideoBytes ? new BadRequestException(tooBig) : null, chunk);
      },
    });
    try {
      await pipeline(request, cap, createWriteStream(part));
      const ext = await kindOf(part);
      if (!ext) throw new BadRequestException('Use an MP4, MOV or WebM video');
      // A video that starts late still plays, so a failure here is not the creator's problem.
      if (ext !== 'webm') await startEarly(part).catch((error: Error) => this.logger.warn(`Could not move a video's index: ${error.message}`));
      await sealFile(part);
      await rename(part, join(mediaDir(), `${name}.${ext}`));
      return { url: `/media/${name}.${ext}` };
    } catch (error) {
      await rm(part, { force: true });
      throw error;
    }
  }

  // ── TravelHues ────────────────────────────────────────────────────────────

  all() {
    const names = new Map(this.store.getProfiles().map((row) => [row.id, row.username]));
    return this.planner
      .filter('videos', () => true)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => ({ ...this.view(row), by: names.get(row.creatorId) ?? '' }));
  }

  async moderate(id: string, body: unknown) {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const next: Partial<TripVideo> = {};
    for (const key of ['hidden', 'promoted'] as const) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== 'boolean') throw new BadRequestException(`${key} must be true or false`);
      next[key] = input[key];
    }
    await this.change(id, () => next);
    return this.all();
  }
}

function readCaption(value: unknown) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new BadRequestException('The caption must be text');
  const text = value.trim().replace(/\s+/g, ' ');
  if (text.length > 100) throw new BadRequestException('Keep the caption under 100 characters');
  return text;
}

/** Where the same video is on Instagram. Travellers can like and follow there. */
function readInstagram(value: unknown) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  const link = normalizeReelUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  if (link.platform !== 'instagram') throw new BadRequestException('That is not a link to an Instagram reel');
  return link.url;
}

/** By the file's own first bytes, not by what the phone calls it. */
async function kindOf(path: string) {
  const file = await open(path, 'r');
  try {
    const head = Buffer.alloc(12);
    await file.read(head, 0, 12, 0);
    if (head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'webm';
    if (head.subarray(4, 8).toString('latin1') !== 'ftyp') return '';
    // Pictures from phones start the same way.
    const brand = head.subarray(8, 12).toString('latin1');
    if (/^(hei|hev|mif|msf|avi)/.test(brand)) return '';
    return brand === 'qt  ' ? 'mov' : 'mp4';
  } finally {
    await file.close();
  }
}
