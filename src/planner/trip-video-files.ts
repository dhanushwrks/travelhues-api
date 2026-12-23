import { createWriteStream, openAsBlob } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Injectable, Logger } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { openFile } from '../http/sealed-files.js';
import { mediaDir, mediaTypes } from '../http/uploads.js';
import { StoreService } from '../store/store.service.js';
import { PlannerStore } from './planner.store.js';
import type { TripVideo } from './planner.types.js';

const bucket = 'trip-videos';
/** A file keeps its name for life, so phones and the CDN may keep it for a year. */
const forever = '31536000';

/**
 * Where trip videos live: the public `trip-videos` storage bucket, whose CDN
 * serves them, each under its creator's id. Without Supabase, or if storage
 * refuses, a file stays on this server under `/media/`, which plays as well.
 */
@Injectable()
export class TripVideoFiles {
  private readonly logger = new Logger(TripVideoFiles.name);
  private client: SupabaseClient | null = null;

  constructor(
    private readonly planner: PlannerStore,
    private readonly store: StoreService,
  ) {}

  private storage() {
    const { STORE_PATH, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
    if (STORE_PATH || !SUPABASE_URL || !SUPABASE_SECRET_KEY) return null;
    this.client ??= createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    return this.client.storage.from(bucket);
  }

  private base() {
    return `${(process.env.SUPABASE_URL ?? '').replace(/\/$/, '')}/storage/v1/object/public/${bucket}/`;
  }

  /** Moves a file from this server to storage and says where it is now. */
  async share(creatorId: string, path: string): Promise<string> {
    if (!path.startsWith('/media/')) return path;
    const storage = this.storage();
    if (!storage) return path;
    const file = join(mediaDir(), basename(path));
    const contentType = mediaTypes[extname(file).slice(1)];
    const plain = `${file}.open`;
    const key = `${creatorId}/${basename(file)}`;
    try {
      // Unlocked and read from disk as it goes out: a video never sits in memory.
      await pipeline((await openFile(file)).stream, createWriteStream(plain, { mode: 0o600 }));
      const { error } = await storage.upload(key, await openAsBlob(plain, { type: contentType }), { contentType, cacheControl: forever, upsert: true });
      if (error) throw error;
    } catch (error) {
      this.logger.warn(`Storage did not take ${key}, serving it from here: ${error instanceof Error ? error.message : error}`);
      return path;
    } finally {
      await rm(plain, { force: true }).catch(() => undefined);
    }
    if (!this.used(path)) await rm(file, { force: true }).catch(() => undefined);
    return this.base() + key;
  }

  /** Whether a video, a profile or a story still shows this file. */
  private used(path: string) {
    if (this.planner.find('videos', (row) => row.url === path || row.poster === path)) return true;
    return JSON.stringify([this.store.getProfiles(), this.store.getStories(), this.store.getGlimpses()]).includes(path);
  }

  /** Removes videos and the files nothing else uses. Links to YouTube and Instagram have none. */
  async forget(match: (row: TripVideo) => boolean) {
    const rows = this.planner.filter('videos', match);
    if (!rows.length) return;
    await this.planner.remove('videos', match);
    const stored: string[] = [];
    // A file left behind is not worth failing for.
    for (const row of rows) {
      for (const path of [row.url, row.poster]) {
        const name = /^\/media\/([a-f0-9]{16}\.[a-z0-9]+)$/.exec(path)?.[1];
        if (name && !this.used(path)) await rm(join(mediaDir(), name), { force: true }).catch(() => undefined);
        const own = `${this.base()}${row.creatorId}/`;
        if (path.startsWith(own) && !this.used(path)) stored.push(path.slice(this.base().length));
      }
    }
    if (stored.length) {
      const result = await this.storage()?.remove(stored).catch((error: Error) => ({ error }));
      if (result?.error) this.logger.warn(`Storage kept ${stored.length} files of removed videos: ${result.error.message}`);
    }
  }
}
