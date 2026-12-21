import { Injectable, OnModuleInit } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ReelsData, ReelsKind } from './reels.types.js';

type RowOf<K extends ReelsKind> = ReelsData[K][number];

const tables: Record<ReelsKind, string> = {
  sources: 'reel_sources',
  reels: 'saved_reels',
  places: 'saved_places',
};

const blank = (): ReelsData => ({ sources: [], reels: [], places: [] });

/**
 * Reel sources, saved reels and saved places. Held in memory and written
 * through to Supabase, or to `REELS_PATH` (default `reels.json` next to
 * `STORE_PATH`) when Supabase is not configured or the migration is missing.
 * Kept apart from the commerce store so a missing reels migration never
 * pushes commerce onto the JSON fallback.
 */
@Injectable()
export class ReelsStore implements OnModuleInit {
  private data: ReelsData = blank();
  private supabase: SupabaseClient | null = null;
  private queue: Promise<void> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();

  async onModuleInit() {
    this.ready = this.load();
    await this.ready;
  }

  async whenReady() {
    await this.ready;
  }

  all<K extends ReelsKind>(kind: K): RowOf<K>[] {
    return this.data[kind] as RowOf<K>[];
  }

  find<K extends ReelsKind>(kind: K, match: (row: RowOf<K>) => boolean): RowOf<K> | undefined {
    return (this.data[kind] as RowOf<K>[]).find(match);
  }

  filter<K extends ReelsKind>(kind: K, match: (row: RowOf<K>) => boolean): RowOf<K>[] {
    return (this.data[kind] as RowOf<K>[]).filter(match);
  }

  async put<K extends ReelsKind>(kind: K, rows: RowOf<K> | RowOf<K>[], check?: () => void): Promise<void> {
    const list = (Array.isArray(rows) ? rows : [rows]) as (RowOf<K> & { id: string })[];
    await this.run(async () => {
      check?.();
      if (this.supabase && list.length) {
        const result = await this.supabase.from(tables[kind]).upsert(list.map(toDbRow), { onConflict: 'id' });
        if (result.error) throw new Error(result.error.message);
      }
      const target = this.data[kind] as (RowOf<K> & { id: string })[];
      for (const row of list) {
        const index = target.findIndex((item) => item.id === row.id);
        if (index >= 0) target[index] = structuredClone(row);
        else target.push(structuredClone(row));
      }
      if (!this.supabase) await this.persistFile();
    });
  }

  async remove<K extends ReelsKind>(kind: K, match: (row: RowOf<K>) => boolean): Promise<void> {
    await this.run(async () => {
      const list = this.data[kind] as (RowOf<K> & { id: string })[];
      const doomed = list.filter(match);
      if (!doomed.length) return;
      if (this.supabase) {
        const result = await this.supabase.from(tables[kind]).delete().in('id', doomed.map((row) => row.id));
        if (result.error) throw new Error(result.error.message);
      }
      (this.data as Record<ReelsKind, unknown[]>)[kind] = list.filter((row) => !match(row));
      if (!this.supabase) await this.persistFile();
    });
  }

  private async run(task: () => Promise<void>) {
    await this.ready;
    const next = this.queue.then(task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    await next;
  }

  private async load() {
    if (!process.env.STORE_PATH && process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
      const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      if (await this.loadDatabase(client)) {
        this.supabase = client;
        return;
      }
    }
    await this.loadFile();
  }

  private async loadDatabase(client: SupabaseClient) {
    const next = blank();
    for (const kind of Object.keys(tables) as ReelsKind[]) {
      const rows: Record<string, unknown>[] = [];
      for (let from = 0; ; from += 1000) {
        const result = await client.from(tables[kind]).select('*').range(from, from + 999);
        if (result.error) {
          if (/does not exist|schema cache/.test(result.error.message)) {
            console.error(
              `Supabase is connected, but public.${tables[kind]} does not exist yet. Apply supabase/migrations/20261214120000_reel_places.sql, then restart the API. Saved reels use a local JSON file until then.`,
            );
            return false;
          }
          throw new Error(result.error.message);
        }
        rows.push(...(result.data as Record<string, unknown>[]));
        if (result.data.length < 1000) break;
      }
      (next as Record<ReelsKind, unknown[]>)[kind] = rows.map(fromDbRow);
    }
    this.data = next;
    return true;
  }

  private filePath() {
    if (process.env.REELS_PATH) return process.env.REELS_PATH;
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'reels.json');
  }

  private async loadFile() {
    try {
      this.data = { ...blank(), ...(JSON.parse(await readFile(this.filePath(), 'utf8')) as Partial<ReelsData>) };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code !== 'ENOENT') throw error;
      this.data = blank();
    }
  }

  private async persistFile() {
    const path = this.filePath();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(this.data));
    await rename(`${path}.tmp`, path);
  }
}

const snake = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const camel = (key: string) => key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

function toDbRow(row: object) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [snake(key), value]));
}

const numeric = new Set(['duration_s', 'attempts', 'day', 'lat', 'lng', 'rating']);

function fromDbRow(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      let next = value;
      if (numeric.has(key) && value !== null && value !== undefined) next = Number(value);
      if (typeof next === 'string' && key.endsWith('_at')) next = new Date(next).toISOString();
      return [camel(key), next];
    }),
  );
}
