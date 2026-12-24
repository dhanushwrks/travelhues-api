import { randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Channel } from '../controls/controls.types.js';

const graph = 'https://graph.instagram.com/v27.0';
const stateMs = 15 * 60_000;

/** "@asha.travels" or a link to it, as the handle alone. Empty when nothing was typed. */
export function instagramHandle(value: unknown) {
  const typed = typeof value === 'string' ? value.trim() : '';
  if (!typed) return '';
  const handle = typed.replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '').replace(/^@/, '').split(/[/?#]/)[0].toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(handle)) throw new BadRequestException('Check the Instagram name');
  return handle;
}

/** A YouTube handle, or `channel/UC…` for a channel without one. */
export function youtubeChannel(value: unknown) {
  const typed = typeof value === 'string' ? value.trim() : '';
  if (!typed) return '';
  const path = typed.replace(/^(https?:\/\/)?((www|m)\.)?youtube\.com\//i, '').split(/[?#]/)[0].replace(/\/$/, '');
  if (/^channel\/UC[\w-]{22}$/.test(path)) return path;
  const handle = path.split('/')[0].replace(/^@/, '');
  if (/^[\p{L}\p{N}._-]{3,30}$/u.test(handle)) return `@${handle}`;
  throw new BadRequestException('Check the YouTube channel. Use its @name or link');
}

export const instagramUrl = (handle: string) => `https://www.instagram.com/${handle}`;
export const youtubeUrl = (channel: string) => `https://www.youtube.com/${channel}`;

const whole = (value: unknown) => (Number.isFinite(Number(value)) && value !== null && value !== '' && value !== undefined ? Math.round(Number(value)) : null);
const record = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

/**
 * How many people follow a creator. YouTube tells anyone (read through
 * Supadata); Instagram only after its owner agrees on Instagram's own page.
 * Its token is used once and never kept.
 */
@Injectable()
export class Channels {
  private readonly logger = new Logger(Channels.name);
  private readonly states = new Map<string, { token: string; until: number }>();

  youtubeReady() {
    return !!process.env.SUPADATA_API_KEY?.trim();
  }

  /** Null when we cannot read it right now: a creator is never stopped by that. */
  async youtube(channel: string): Promise<Channel | null> {
    if (!this.youtubeReady()) return null;
    const id = channel.startsWith('channel/') ? channel.slice(8) : channel;
    let response: Response;
    try {
      response = await fetch(`https://api.supadata.ai/v1/youtube/channel?id=${encodeURIComponent(id)}`, { headers: { 'x-api-key': process.env.SUPADATA_API_KEY!.trim() }, signal: AbortSignal.timeout(12_000) });
    } catch {
      return null;
    }
    if (response.status === 404) throw new BadRequestException('We could not find that YouTube channel');
    if (!response.ok) {
      this.logger.warn(`YouTube channel not read: ${response.status}`);
      return null;
    }
    const body = record(await response.json().catch(() => null));
    return { platform: 'youtube', handle: channel, name: String(body.name ?? '').slice(0, 100), followers: whole(body.subscriberCount), posts: whole(body.videoCount), likes: null, connected: false, at: new Date().toISOString() };
  }

  /** Needs a Meta app: its id, its secret, and the address of our callback as registered there. */
  instagramReady() {
    const { INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET, INSTAGRAM_REDIRECT_URL } = process.env;
    return !!(INSTAGRAM_APP_ID && INSTAGRAM_APP_SECRET && INSTAGRAM_REDIRECT_URL);
  }

  /** The page on Instagram where the creator agrees. */
  instagramLogin(token: string, now = Date.now()) {
    if (!this.instagramReady()) throw new ServiceUnavailableException('Connecting Instagram opens soon. Type your name instead');
    for (const [key, row] of this.states) if (row.until < now) this.states.delete(key);
    const state = randomBytes(18).toString('base64url');
    this.states.set(state, { token, until: now + stateMs });
    const query = new URLSearchParams({ client_id: process.env.INSTAGRAM_APP_ID!, redirect_uri: process.env.INSTAGRAM_REDIRECT_URL!, response_type: 'code', scope: 'instagram_business_basic', state });
    return `https://www.instagram.com/oauth/authorize?${query}`;
  }

  /** The invite someone left from. Works once. */
  takeState(state: unknown, now = Date.now()) {
    const row = typeof state === 'string' ? this.states.get(state) : undefined;
    if (!row) return null;
    this.states.delete(state as string);
    return row.until < now ? null : row.token;
  }

  async instagram(code: string): Promise<Channel> {
    const form = new URLSearchParams({ client_id: process.env.INSTAGRAM_APP_ID!, client_secret: process.env.INSTAGRAM_APP_SECRET!, grant_type: 'authorization_code', redirect_uri: process.env.INSTAGRAM_REDIRECT_URL!, code });
    const answer = record(await this.read('https://api.instagram.com/oauth/access_token', { method: 'POST', body: form }));
    const access = String(record(Array.isArray(answer.data) ? answer.data[0] : answer).access_token ?? '');
    if (!access) throw new Error('Instagram gave no token');
    const headers = { authorization: `Bearer ${access}` };
    const me = record(await this.read(`${graph}/me?fields=username,name,followers_count,media_count`, { headers }));
    const handle = instagramHandle(me.username);
    if (!handle) throw new Error('Instagram gave no name');
    return { platform: 'instagram', handle, name: String(me.name ?? '').slice(0, 100), followers: whole(me.followers_count), posts: whole(me.media_count), likes: await this.usualLikes(headers), connected: true, at: new Date().toISOString() };
  }

  /** The middle one of the last 12 posts. Null when they hide their likes. */
  private async usualLikes(headers: Record<string, string>) {
    try {
      const { data } = record(await this.read(`${graph}/me/media?fields=like_count&limit=12`, { headers }));
      const likes = (Array.isArray(data) ? data : []).map((row) => whole(record(row).like_count)).filter((n) => n !== null).sort((a, b) => a - b);
      return likes.length ? likes[Math.floor(likes.length / 2)] : null;
    } catch {
      return null;
    }
  }

  private async read(url: string, init: RequestInit) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(12_000) });
    // Never the address or the answer: both can hold the token.
    if (!response.ok) throw new Error(`Instagram answered ${response.status}`);
    return response.json();
  }
}
