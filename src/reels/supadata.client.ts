import { Injectable, Logger } from '@nestjs/common';
import type { TranscriptLine } from './reels.types.js';

const BASE = 'https://api.supadata.ai/v1';

/** A Supadata failure, classified so the job knows whether to retry. */
export class SupadataError extends Error {
  constructor(
    message: string,
    readonly kind: 'private' | 'not_found' | 'quota' | 'rate_limited' | 'not_configured' | 'unavailable' | 'bad_request',
  ) {
    super(message);
  }

  get retryable() {
    return this.kind === 'rate_limited' || this.kind === 'unavailable';
  }
}

export type ReelMetadata = {
  platform: string;
  caption: string;
  title: string;
  authorHandle: string;
  thumbnailUrl: string;
  durationS: number | null;
};

export type Transcript = { lang: string; lines: TranscriptLine[]; generated: boolean } | null;

type Sleep = (ms: number) => Promise<void>;

/**
 * Supadata (docs.supadata.ai): reel metadata and transcripts for Instagram,
 * YouTube, TikTok and X. `mode=auto` uses the video's own captions when it
 * has them and an AI transcript otherwise. Long or AI jobs may answer 202
 * with a job id, which is polled until it completes.
 */
@Injectable()
export class SupadataClient {
  private readonly logger = new Logger(SupadataClient.name);
  /** Overridable in tests. */
  sleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  pollLimitMs = 180_000;

  configured() {
    return Boolean(process.env.SUPADATA_API_KEY?.trim());
  }

  async metadata(url: string): Promise<ReelMetadata> {
    const body = await this.get(`/metadata?url=${encodeURIComponent(url)}`);
    const author = rec(body.author);
    const media = rec(body.media);
    return {
      platform: str(body.platform),
      caption: str(body.description).slice(0, 4000),
      title: str(body.title),
      authorHandle: str(author.username),
      thumbnailUrl: str(media.thumbnailUrl),
      durationS: typeof media.duration === 'number' ? Math.round(media.duration) : null,
    };
  }

  /** Null when the reel has no speech and no captions (Supadata 206). */
  async transcript(url: string): Promise<Transcript> {
    const first = await this.request(`/transcript?url=${encodeURIComponent(url)}&mode=auto&text=false`);
    if (first.status === 206) return null;
    let body = first.body;
    if (first.status === 202) {
      const jobId = str(body.jobId);
      if (!jobId) throw new SupadataError('Supadata gave no job id', 'unavailable');
      body = await this.poll(jobId);
    }
    const lines = list(body.content)
      .map((item) => rec(item))
      .map((item) => ({
        text: str(item.text),
        offsetMs: typeof item.offset === 'number' ? item.offset : 0,
        durationMs: typeof item.duration === 'number' ? item.duration : 0,
      }))
      .filter((line) => line.text);
    if (!lines.length) return null;
    return { lang: str(body.lang), lines, generated: first.status === 202 };
  }

  private async poll(jobId: string) {
    const started = Date.now();
    for (let wait = 1000; Date.now() - started < this.pollLimitMs; wait = Math.min(wait * 1.5, 5000)) {
      await this.sleep(wait);
      const { body } = await this.request(`/transcript/${encodeURIComponent(jobId)}`);
      const status = str(body.status);
      if (status === 'completed') return body;
      if (status === 'failed') throw new SupadataError(str(body.error) || 'Transcript failed', 'unavailable');
    }
    throw new SupadataError('Transcript took too long', 'unavailable');
  }

  private async get(path: string) {
    const { status, body } = await this.request(path);
    if (status === 206) throw new SupadataError('Nothing to read in this reel', 'not_found');
    return body;
  }

  private async request(path: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const key = process.env.SUPADATA_API_KEY?.trim();
    if (!key) throw new SupadataError('Reel reading is not set up yet', 'not_configured');
    let response: Response;
    try {
      response = await fetch(`${BASE}${path}`, {
        headers: { 'x-api-key': key, accept: 'application/json' },
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new SupadataError('Supadata did not answer', 'unavailable');
    }
    const body = rec(await response.json().catch(() => ({})));
    if (response.ok || response.status === 206) return { status: response.status, body };
    const details = `${str(body.error)} ${str(body.details)}`;
    this.logger.warn(`Supadata answered ${response.status} ${str(body.error)}`);
    if (response.status === 403) throw new SupadataError('This reel is private or restricted', 'private');
    if (response.status === 404) throw new SupadataError('That reel was not found', 'not_found');
    if (response.status === 400) throw new SupadataError('That link cannot be read', 'bad_request');
    if (response.status === 402 || /Plan usage limit/i.test(details)) {
      throw new SupadataError('Reel reading is paused (usage limit reached)', 'quota');
    }
    if (response.status === 429) throw new SupadataError('Too many reels right now', 'rate_limited');
    throw new SupadataError('Supadata is not available right now', 'unavailable');
  }
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}
