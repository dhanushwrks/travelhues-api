import { Injectable, OnModuleInit } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CommerceData, CommerceKind } from './commerce.types.js';

type RowOf<K extends CommerceKind> = CommerceData[K][number];

/** `later`: added after launch. Missing, it is only empty; the rest keeps working. */
const tables: Record<CommerceKind, { table: string; key: string; later?: boolean }> = {
  settings: { table: 'commerce_settings', key: 'id' },
  creators: { table: 'creator_settings', key: 'creatorId' },
  shares: { table: 'creator_shares', key: 'id', later: true },
  prefills: { table: 'invite_prefills', key: 'token' },
  bands: { table: 'price_bands', key: 'id' },
  services: { table: 'creator_services', key: 'id' },
  availability: { table: 'creator_availability', key: 'creatorId' },
  blocks: { table: 'availability_blocks', key: 'id' },
  orders: { table: 'orders', key: 'id' },
  payments: { table: 'payments', key: 'id' },
  messages: { table: 'order_messages', key: 'id' },
  bookings: { table: 'call_bookings', key: 'id' },
  payouts: { table: 'payouts', key: 'id' },
  kits: { table: 'affiliate_kits', key: 'id' },
  kitItems: { table: 'kit_items', key: 'id' },
  kitEvents: { table: 'kit_events', key: 'id' },
  packing: { table: 'packing_items', key: 'id' },
  extractions: { table: 'extraction_jobs', key: 'id' },
};

/** Append-only tables that can grow large: not loaded at start, written only. */
const writeOnly = new Set<CommerceKind>(['kitEvents']);

function blank(): CommerceData {
  return {
    settings: [],
    creators: [],
    shares: [],
    prefills: [],
    bands: [],
    services: [],
    availability: [],
    blocks: [],
    orders: [],
    payments: [],
    messages: [],
    bookings: [],
    payouts: [],
    kits: [],
    kitItems: [],
    kitEvents: [],
    packing: [],
    extractions: [],
  };
}

/**
 * Creator commerce data. Held in memory and written through to Supabase,
 * or to a JSON file (`COMMERCE_PATH`, default next to `STORE_PATH`) when
 * Supabase is not configured or the migration is not applied yet.
 * Writes are serialised, so a check-then-write inside `put` is atomic.
 */
@Injectable()
export class CommerceStore implements OnModuleInit {
  private data: CommerceData = blank();
  private supabase: SupabaseClient | null = null;
  private queue: Promise<void> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();
  private readonly watchers: { kind: CommerceKind; told: (rows: never[]) => void }[] = [];
  /** Kit event counts, kept here because kit_events is not loaded. */
  private kitCounts = new Map<string, { view: number; click: number; add_to_list: number }>();

  async onModuleInit() {
    this.ready = this.load();
    await this.ready;
  }

  /** Whether anything here mentions this upload. */
  mentions(name: string) {
    return JSON.stringify(this.data).includes(name);
  }

  all<K extends CommerceKind>(kind: K): RowOf<K>[] {
    return this.data[kind] as RowOf<K>[];
  }

  find<K extends CommerceKind>(kind: K, match: (row: RowOf<K>) => boolean): RowOf<K> | undefined {
    return (this.data[kind] as RowOf<K>[]).find(match);
  }

  filter<K extends CommerceKind>(kind: K, match: (row: RowOf<K>) => boolean): RowOf<K>[] {
    return (this.data[kind] as RowOf<K>[]).filter(match);
  }

  kitCount(kitId: string) {
    return this.kitCounts.get(kitId) ?? { view: 0, click: 0, add_to_list: 0 };
  }

  /** Told of every row that was written, after it is kept. */
  watch<K extends CommerceKind>(kind: K, told: (rows: RowOf<K>[]) => void) {
    this.watchers.push({ kind, told: told as (rows: never[]) => void });
  }

  /** Changes one row as it is when its turn comes, so nothing written in between is lost. */
  async edit<K extends CommerceKind>(kind: K, match: (row: RowOf<K>) => boolean, change: (row: RowOf<K>) => RowOf<K>): Promise<RowOf<K> | undefined> {
    let next: RowOf<K>[] = [];
    await this.put(kind, () => {
      const now = this.find(kind, match);
      next = now ? [change(now)] : [];
      return next;
    });
    return next[0];
  }

  /**
   * Inserts or replaces rows in one serialised step. `check` runs first
   * inside the queue and may throw to cancel the write.
   */
  async put<K extends CommerceKind>(kind: K, rows: RowOf<K> | RowOf<K>[] | (() => RowOf<K>[]), check?: () => void): Promise<void> {
    let list: RowOf<K>[] = [];
    await this.run(async () => {
      check?.();
      list = typeof rows === 'function' ? rows() : Array.isArray(rows) ? rows : [rows];
      if (this.supabase && list.length > 0) {
        const { table, key } = tables[kind];
        const result = await this.supabase
          .from(table)
          .upsert(list.map((row) => toDbRow(row as object)), { onConflict: snake(key) });
        if (result.error) throw new Error(result.error.message);
      }
      if (kind === 'kitEvents') {
        for (const row of list as RowOf<'kitEvents'>[]) this.countKitEvent(row.kitId, row.event);
        if (!this.supabase) {
          (this.data.kitEvents as RowOf<'kitEvents'>[]).push(...(list as RowOf<'kitEvents'>[]));
          await this.persistFile();
        }
        return;
      }
      const key = tables[kind].key;
      const target = this.data[kind] as Record<string, unknown>[];
      for (const row of list as Record<string, unknown>[]) {
        const index = target.findIndex((item) => item[key] === row[key]);
        if (index >= 0) target[index] = structuredClone(row);
        else target.push(structuredClone(row));
      }
      if (!this.supabase && list.length) await this.persistFile();
    });
    for (const { kind: watched, told } of this.watchers) if (watched === kind && list.length) told(list as never[]);
  }

  async remove<K extends CommerceKind>(kind: K, match: (row: RowOf<K>) => boolean): Promise<void> {
    await this.run(async () => {
      const { table, key } = tables[kind];
      const list = this.data[kind] as RowOf<K>[];
      const doomed = list.filter(match) as Record<string, unknown>[];
      if (doomed.length === 0) return;
      if (this.supabase) {
        const result = await this.supabase
          .from(table)
          .delete()
          .in(
            snake(key),
            doomed.map((row) => row[key] as string),
          );
        if (result.error) throw new Error(result.error.message);
      }
      (this.data as Record<CommerceKind, unknown[]>)[kind] = list.filter((row) => !match(row));
      if (!this.supabase) await this.persistFile();
    });
  }

  /** Kit events are not held in memory, so this goes straight to where they are kept. */
  async forgetKitEvents(userId: string): Promise<void> {
    await this.run(async () => {
      if (this.supabase) {
        const result = await this.supabase.from('kit_events').update({ user_id: null }).eq('user_id', userId);
        if (result.error) throw new Error(result.error.message);
        return;
      }
      for (const row of this.data.kitEvents) if (row.userId === userId) row.userId = null;
      await this.persistFile();
    });
  }

  private countKitEvent(kitId: string, event: 'view' | 'click' | 'add_to_list') {
    const counts = { ...this.kitCount(kitId) };
    counts[event] += 1;
    this.kitCounts.set(kitId, counts);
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

  private async loadDatabase(client: SupabaseClient): Promise<boolean> {
    const next = blank();
    for (const kind of Object.keys(tables) as CommerceKind[]) {
      const { table, later } = tables[kind];
      if (writeOnly.has(kind)) {
        const counts = await client.from('kit_events').select('kit_id, event');
        if (counts.error) {
          if (isMissing(counts.error.message)) return this.missing(table);
          throw new Error(counts.error.message);
        }
        for (const row of counts.data as { kit_id: string; event: 'view' | 'click' | 'add_to_list' }[]) {
          this.countKitEvent(row.kit_id, row.event);
        }
        continue;
      }
      const rows: Record<string, unknown>[] = [];
      for (let from = 0; ; from += 1000) {
        const result = await client.from(table).select('*').range(from, from + 999);
        if (result.error) {
          if (later && isMissing(result.error.message)) {
            console.error(`public.${table} does not exist yet. Apply the migrations in supabase/migrations, then restart the API.`);
            break;
          }
          if (isMissing(result.error.message)) return this.missing(table);
          throw new Error(result.error.message);
        }
        rows.push(...(result.data as Record<string, unknown>[]));
        if (result.data.length < 1000) break;
      }
      (next as Record<CommerceKind, unknown[]>)[kind] = rows.map(fromDbRow);
    }
    this.data = next;
    return true;
  }

  private missing(table: string) {
    this.kitCounts.clear();
    console.error(
      `Supabase is connected, but public.${table} does not exist yet. Apply supabase/migrations/20261213120000_creator_commerce.sql, then restart the API. Creator commerce uses a local JSON file until then.`,
    );
    return false;
  }

  private filePath() {
    if (process.env.COMMERCE_PATH) return process.env.COMMERCE_PATH;
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'commerce.json');
  }

  private async loadFile() {
    try {
      const parsed = JSON.parse(await readFile(this.filePath(), 'utf8')) as Partial<CommerceData>;
      this.data = { ...blank(), ...parsed };
      for (const row of this.data.kitEvents) this.countKitEvent(row.kitId, row.event);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code !== 'ENOENT') throw error;
      this.data = blank();
    }
  }

  private async persistFile() {
    const path = this.filePath();
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.tmp`;
    await writeFile(temp, JSON.stringify(this.data, null, 2));
    await rename(temp, path);
  }
}

function isMissing(message: string) {
  return /does not exist|schema cache/.test(message);
}

function snake(key: string) {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function camel(key: string) {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** Top-level keys only: jsonb columns keep their own (camelCase) shape. */
function toDbRow(row: object) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [snake(key), value]));
}

const numericColumns = /(_paise|_bps|_min|_hours|_days|^max_per_day|^position)$/;

function fromDbRow(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      let next = value;
      if (numericColumns.test(key) && value !== null && value !== undefined) next = Number(value);
      if (typeof next === 'string' && key.endsWith('_at')) next = new Date(next).toISOString();
      return [camel(key), next];
    }),
  );
}
