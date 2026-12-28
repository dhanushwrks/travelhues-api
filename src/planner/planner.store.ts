import { Injectable, OnModuleInit } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PlannerData, PlannerKind } from './planner.types.js';

type RowOf<K extends PlannerKind> = PlannerData[K][number];

/** `later`: added after launch. Missing, it is only empty; the planner keeps working. */
const tables: Record<PlannerKind, { table: string; key: string; later?: boolean }> = {
  templates: { table: 'trip_templates', key: 'id' },
  unlocks: { table: 'template_unlocks', key: 'id' },
  savedTrips: { table: 'saved_trips', key: 'id', later: true },
  plans: { table: 'trip_plans', key: 'id' },
  members: { table: 'trip_plan_members', key: 'id' },
  stops: { table: 'trip_plan_stops', key: 'id' },
  items: { table: 'trip_plan_items', key: 'id' },
  checks: { table: 'trip_plan_checks', key: 'id' },
  files: { table: 'trip_plan_files', key: 'id' },
  progress: { table: 'trip_progress', key: 'planId', later: true },
  dayLogs: { table: 'trip_day_logs', key: 'id', later: true },
  visits: { table: 'trip_item_visits', key: 'itemId', later: true },
  photos: { table: 'trip_photos', key: 'id', later: true },
  journalLinks: { table: 'trip_journal_links', key: 'planId', later: true },
  links: { table: 'trip_plan_links', key: 'id', later: true },
  travelers: { table: 'travelers', key: 'id', later: true },
  packing: { table: 'trip_packing_items', key: 'id', later: true },
  videos: { table: 'trip_videos', key: 'id', later: true },
  reviews: { table: 'trip_reviews', key: 'id', later: true },
  bookingEmails: { table: 'booking_emails', key: 'id', later: true },
  bookingSenders: { table: 'booking_senders', key: 'id', later: true },
  monthGuides: { table: 'month_guides', key: 'id', later: true },
  notifications: { table: 'notifications', key: 'id', later: true },
  groups: { table: 'group_trips', key: 'id' },
  signups: { table: 'group_trip_signups', key: 'id' },
  products: { table: 'creator_products', key: 'id' },
  offers: { table: 'brand_offers', key: 'id' },
  layouts: { table: 'storefront_layouts', key: 'creatorId' },
  passes: { table: 'pro_passes', key: 'userId', later: true },
};

function blank(): PlannerData {
  return {
    templates: [],
    unlocks: [],
    savedTrips: [],
    plans: [],
    members: [],
    stops: [],
    items: [],
    checks: [],
    files: [],
    progress: [],
    dayLogs: [],
    visits: [],
    photos: [],
    journalLinks: [],
    links: [],
    travelers: [],
    packing: [],
    videos: [],
    reviews: [],
    bookingEmails: [],
    bookingSenders: [],
    monthGuides: [],
    notifications: [],
    groups: [],
    signups: [],
    products: [],
    offers: [],
    layouts: [],
    passes: [],
  };
}

/**
 * Trip planner and creator studio rows. Held in memory and written through
 * to Supabase, or to a JSON file (`PLANNER_PATH`, default next to
 * `STORE_PATH`) when Supabase is not configured or the migration is not
 * applied yet. Writes are serialised, as in CommerceStore.
 */
@Injectable()
export class PlannerStore implements OnModuleInit {
  private data: PlannerData = blank();
  private supabase: SupabaseClient | null = null;
  private queue: Promise<void> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();

  async onModuleInit() {
    this.ready = this.load();
    await this.ready;
  }

  /** Whether anything here mentions this upload. */
  mentions(name: string) {
    return JSON.stringify(this.data).includes(name);
  }

  all<K extends PlannerKind>(kind: K): RowOf<K>[] {
    return this.data[kind] as RowOf<K>[];
  }

  find<K extends PlannerKind>(kind: K, match: (row: RowOf<K>) => boolean): RowOf<K> | undefined {
    return (this.data[kind] as RowOf<K>[]).find(match);
  }

  filter<K extends PlannerKind>(kind: K, match: (row: RowOf<K>) => boolean): RowOf<K>[] {
    return (this.data[kind] as RowOf<K>[]).filter(match);
  }

  async put<K extends PlannerKind>(kind: K, rows: RowOf<K> | RowOf<K>[], check?: () => void): Promise<void> {
    const list = Array.isArray(rows) ? rows : [rows];
    await this.run(async () => {
      check?.();
      const { table, key } = tables[kind];
      if (this.supabase && list.length > 0) {
        const result = await this.supabase.from(table).upsert(list.map((row) => toDbRow(row as object)), { onConflict: snake(key) });
        if (result.error) throw new Error(result.error.message);
      }
      const target = this.data[kind] as Record<string, unknown>[];
      for (const row of list as Record<string, unknown>[]) {
        const index = target.findIndex((item) => item[key] === row[key]);
        if (index >= 0) target[index] = structuredClone(row);
        else target.push(structuredClone(row));
      }
      if (!this.supabase) await this.persistFile();
    });
  }

  async remove<K extends PlannerKind>(kind: K, match: (row: RowOf<K>) => boolean): Promise<void> {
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
      (this.data as Record<PlannerKind, unknown[]>)[kind] = list.filter((row) => !match(row));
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

  private async loadDatabase(client: SupabaseClient): Promise<boolean> {
    const next = blank();
    for (const kind of Object.keys(tables) as PlannerKind[]) {
      const { table, later } = tables[kind];
      const rows: Record<string, unknown>[] = [];
      for (let from = 0; ; from += 1000) {
        const result = await client.from(table).select('*').range(from, from + 999);
        if (result.error) {
          if (/does not exist|schema cache/.test(result.error.message)) {
            if (later) {
              console.error(`public.${table} does not exist yet. Apply the migrations in supabase/migrations, then restart the API.`);
              break;
            }
            console.error(
              `Supabase is connected, but public.${table} does not exist yet. Apply the planner migrations in supabase/migrations (20261221120000 to 20261224120000), then restart the API. The trip planner uses a local JSON file until then.`,
            );
            return false;
          }
          throw new Error(result.error.message);
        }
        rows.push(...(result.data as Record<string, unknown>[]));
        if (result.data.length < 1000) break;
      }
      (next as Record<PlannerKind, unknown[]>)[kind] = rows.map(fromDbRow);
    }
    this.data = next;
    return true;
  }

  private filePath() {
    if (process.env.PLANNER_PATH) return process.env.PLANNER_PATH;
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'planner.json');
  }

  private async loadFile() {
    try {
      const parsed = JSON.parse(await readFile(this.filePath(), 'utf8')) as Partial<PlannerData>;
      this.data = { ...blank(), ...parsed };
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

const numericColumns =
  /(_paise|_pct|_bps|_days|^position|^nights|^travellers|^day|^seats|^views|^buyers|^saves|^rating|^clicks|^sales)$/;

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
