import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTripCosts } from '../planner/trip-budget.js';
import type { ContentKind, Controls } from './controls.types.js';
import { setHeld, setPrivateTrips } from './held.js';

const historyLength = 300;

const blank = (): Controls => ({ applications: {}, privateTrips: [], suspended: {}, takenDown: { trips: {}, groups: {}, products: {} }, featured: [], website: [], costs: {}, ai: null, history: [] });

/**
 * What the admin desk has set, held in memory so any request can ask. Kept in
 * `admin_controls`, or in `admin-controls.json` next to `STORE_PATH` without
 * Supabase. Before the migration is applied everything reads as "nothing set"
 * and saving says so.
 */
@Injectable()
export class ControlsService implements OnModuleInit {
  private readonly logger = new Logger(ControlsService.name);
  private data = blank();
  private db: SupabaseClient | null = null;
  private missing = false;
  private queue: Promise<unknown> = Promise.resolve();

  async onModuleInit() {
    const { STORE_PATH, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
    if (!STORE_PATH && SUPABASE_URL && SUPABASE_SECRET_KEY) {
      this.db = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await this.db.from('admin_controls').select('key, value');
      if (error && !/does not exist|schema cache/.test(error.message)) throw new Error(error.message);
      this.missing = !!error;
      if (error) this.logger.warn('admin_controls is missing: apply its migration to use the admin controls');
      else this.fill(Object.fromEntries(data.map((row) => [row.key, row.value])));
    } else {
      try {
        this.fill(JSON.parse(await readFile(this.path(), 'utf8')));
      } catch (error) {
        if ((error as { code?: string }).code !== 'ENOENT') throw error;
      }
    }
    setTripCosts(this.data.costs);
    setHeld(this.data.applications);
    setPrivateTrips(this.data.privateTrips);
  }

  /** Read only: change it through `change`. */
  get all(): Readonly<Controls> {
    return this.data;
  }

  suspension(userId: string) {
    return this.data.suspended[userId];
  }

  takenDown(kind: ContentKind, id: string) {
    return this.data.takenDown[kind][id];
  }

  /** Saves first, so memory never holds something the next restart forgets. `line` goes in the history; null for what is not an admin's doing. */
  async change(line: string | null, edit: (draft: Controls) => void) {
    const run = this.queue.then(async () => {
      if (this.missing) throw new ServiceUnavailableException('Apply the admin_controls database update first');
      const next = structuredClone(this.data);
      edit(next);
      if (line) next.history = [{ at: new Date().toISOString(), text: line }, ...next.history].slice(0, historyLength);
      await this.save(next);
      this.data = next;
      setTripCosts(next.costs);
      setHeld(next.applications);
      setPrivateTrips(next.privateTrips);
    });
    this.queue = run.catch(() => undefined);
    await run;
  }

  private fill(saved: Partial<Controls>) {
    const base = blank();
    this.data = { ...base, ...saved, takenDown: { ...base.takenDown, ...saved.takenDown }, ai: saved.ai || null };
  }

  private async save(next: Controls) {
    if (this.db) {
      const updated_at = new Date().toISOString();
      const rows = (Object.keys(next) as (keyof Controls)[])
        .filter((key) => JSON.stringify(next[key]) !== JSON.stringify(this.data[key]))
        // A jsonb column cannot hold SQL null; `{}` would read as limits.
        .map((key) => ({ key, value: next[key] ?? false, updated_at }));
      const { error } = await this.db.from('admin_controls').upsert(rows);
      if (error) throw new Error(error.message);
      return;
    }
    const path = this.path();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(next));
    await rename(`${path}.tmp`, path);
  }

  private path() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'admin-controls.json');
  }
}
