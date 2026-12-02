import { Injectable, OnModuleInit } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  TripAttachment,
  TripData,
  TripExpense,
  TripKind,
  TripMember,
  TripReservation,
  TripSettlement,
} from './trips.types.js';

type RowOf = {
  members: TripMember;
  reservations: TripReservation;
  attachments: TripAttachment;
  expenses: TripExpense;
  settlements: TripSettlement;
};

const tables: Record<TripKind, string> = {
  members: 'trip_members',
  reservations: 'trip_reservations',
  attachments: 'trip_attachments',
  expenses: 'trip_expenses',
  settlements: 'trip_settlements',
};

function blank(): TripData {
  return { members: [], reservations: [], attachments: [], expenses: [], settlements: [] };
}

/**
 * Trip members, reservations, attachments, expenses and settlements.
 * Held in memory and written through to Supabase (or a JSON file when
 * Supabase is not configured, for local runs and tests).
 */
@Injectable()
export class TripsStore implements OnModuleInit {
  private data: TripData = blank();
  private supabase: SupabaseClient | null = null;
  private queue: Promise<void> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();

  async onModuleInit() {
    this.ready = this.load();
    await this.ready;
  }

  members(storySlug: string) {
    return this.data.members.filter((item) => item.storySlug === storySlug);
  }

  membershipsOf(userId: string) {
    return this.data.members.filter((item) => item.userId === userId);
  }

  member(storySlug: string, userId: string) {
    return this.data.members.find((item) => item.storySlug === storySlug && item.userId === userId);
  }

  reservations(storySlug: string) {
    return this.data.reservations.filter((item) => item.storySlug === storySlug);
  }

  reservation(storySlug: string, id: string) {
    return this.data.reservations.find((item) => item.storySlug === storySlug && item.id === id);
  }

  attachments(storySlug: string) {
    return this.data.attachments.filter((item) => item.storySlug === storySlug);
  }

  attachment(id: string) {
    return this.data.attachments.find((item) => item.id === id);
  }

  expenses(storySlug: string) {
    return this.data.expenses.filter((item) => item.storySlug === storySlug);
  }

  expense(storySlug: string, id: string) {
    return this.data.expenses.find((item) => item.storySlug === storySlug && item.id === id);
  }

  settlements(storySlug: string) {
    return this.data.settlements.filter((item) => item.storySlug === storySlug);
  }

  settlement(storySlug: string, id: string) {
    return this.data.settlements.find((item) => item.storySlug === storySlug && item.id === id);
  }

  /** Inserts or replaces a row. Resolves once it is saved. */
  async put<K extends TripKind>(kind: K, row: RowOf[K], check?: () => void): Promise<void> {
    await this.run(async () => {
      check?.();
      if (this.supabase) {
        const result = await this.supabase
          .from(tables[kind])
          .upsert(toDbRow(row), { onConflict: kind === 'members' ? 'story_slug,user_id' : 'id' });
        if (result.error) throw new Error(result.error.message);
      }
      const list = this.data[kind] as RowOf[K][];
      const index = list.findIndex((item) => sameRow(kind, item, row));
      if (index >= 0) list[index] = structuredClone(row);
      else list.push(structuredClone(row));
      if (!this.supabase) await this.persistFile();
    });
  }

  /** Removes the rows matching `match`. Resolves once they are gone. */
  async remove<K extends TripKind>(kind: K, match: (row: RowOf[K]) => boolean): Promise<void> {
    await this.run(async () => {
      const list = this.data[kind] as RowOf[K][];
      const doomed = list.filter(match);
      if (doomed.length === 0) return;
      if (this.supabase) {
        for (const row of doomed) {
          const query = this.supabase.from(tables[kind]).delete();
          const result =
            kind === 'members'
              ? await query
                  .eq('story_slug', (row as TripMember).storySlug)
                  .eq('user_id', (row as TripMember).userId)
              : await query.eq('id', (row as { id: string }).id);
          if (result.error) throw new Error(result.error.message);
        }
      }
      (this.data as Record<TripKind, unknown[]>)[kind] = list.filter((row) => !match(row));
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
      const loaded = await this.loadDatabase(client);
      if (loaded) {
        this.supabase = client;
        return;
      }
    }
    await this.loadFile();
  }

  private async loadDatabase(client: SupabaseClient): Promise<boolean> {
    const next = blank();
    for (const kind of Object.keys(tables) as TripKind[]) {
      const rows: Record<string, unknown>[] = [];
      for (let from = 0; ; from += 1000) {
        const result = await client
          .from(tables[kind])
          .select('*')
          .range(from, from + 999);
        if (result.error) {
          if (/does not exist|schema cache/.test(result.error.message)) {
            console.error(
              `Supabase is connected, but public.${tables[kind]} does not exist yet. Apply supabase/migrations/20261203120000_trip_collaboration.sql, then restart the API. Trips use a local JSON file until then.`,
            );
            return false;
          }
          throw new Error(result.error.message);
        }
        rows.push(...(result.data as Record<string, unknown>[]));
        if (result.data.length < 1000) break;
      }
      (next as Record<TripKind, unknown[]>)[kind] = rows.map(fromDbRow);
    }
    this.data = next;
    return true;
  }

  private filePath() {
    if (process.env.TRIPS_PATH) return process.env.TRIPS_PATH;
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'trips.json');
  }

  private async loadFile() {
    try {
      const parsed = JSON.parse(await readFile(this.filePath(), 'utf8')) as Partial<TripData>;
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

function sameRow(kind: TripKind, left: unknown, right: unknown) {
  if (kind === 'members') {
    const a = left as TripMember;
    const b = right as TripMember;
    return a.storySlug === b.storySlug && a.userId === b.userId;
  }
  return (left as { id: string }).id === (right as { id: string }).id;
}

function snake(key: string) {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function camel(key: string) {
  return key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** Top-level keys only: `shares` is jsonb and keeps its own camelCase. */
function toDbRow(row: object) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [snake(key), value]));
}

function fromDbRow(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [camel(key), key === 'size_bytes' || key.endsWith('_paise') ? numeric(value) : value]),
  );
}

function numeric(value: unknown) {
  if (value === null || value === undefined) return null;
  return Number(value);
}
