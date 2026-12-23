import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ClickCount, PartnerClick, PartnerCommission } from './partners.types.js';

type FileData = { clicks: PartnerClick[]; commissions: PartnerCommission[] };
type Row = Record<string, unknown>;

const pageSize = 1000;

/**
 * Clicks and commissions. Clicks only grow, so nothing is held in memory:
 * every read asks Supabase. Without Supabase (tests, local) it is a JSON file
 * next to `STORE_PATH`.
 */
@Injectable()
export class PartnersStore {
  private readonly logger = new Logger(PartnersStore.name);
  private client: SupabaseClient | null | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  private db() {
    if (this.client === undefined) {
      const { STORE_PATH, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
      this.client = !STORE_PATH && SUPABASE_URL && SUPABASE_SECRET_KEY ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
    }
    return this.client;
  }

  async addClick(click: PartnerClick) {
    const db = this.db();
    if (!db) return this.edit((data) => void data.clicks.push(click));
    const { error } = await db.from('partner_clicks').insert(toRow(click));
    if (error) throw new Error(error.message);
  }

  /** Keeps the click, so commissions still match, without who tapped. */
  async forgetUser(userId: string) {
    const db = this.db();
    if (!db) {
      return this.edit((data) => {
        for (const click of data.clicks) if (click.userId === userId) click.userId = null;
      });
    }
    const { error } = await db.from('partner_clicks').update({ user_id: null }).eq('user_id', userId);
    if (error && !/does not exist|schema cache/.test(error.message)) throw new Error(error.message);
  }

  /** Clicks per day, partner and screen since a day. */
  async clickCounts(since: string): Promise<ClickCount[]> {
    const db = this.db();
    if (db) {
      const rows = await this.pages((from, to) => db.from('partner_click_days').select('*').gte('day', since).order('day').order('partner').order('vertical').order('surface').order('affiliate').range(from, to));
      return rows.map((row) => ({ ...(fromRow(row) as ClickCount), clicks: Number(row.clicks) }));
    }
    const counts = new Map<string, ClickCount>();
    for (const row of (await this.read()).clicks) {
      const day = row.createdAt.slice(0, 10);
      if (day < since) continue;
      const id = [day, row.partner, row.vertical, row.surface, row.affiliate].join('|');
      const entry = counts.get(id) ?? { day, partner: row.partner, vertical: row.vertical, surface: row.surface, affiliate: row.affiliate, clicks: 0 };
      entry.clicks += 1;
      counts.set(id, entry);
    }
    return [...counts.values()];
  }

  async clicksByRef(refs: string[]): Promise<PartnerClick[]> {
    const wanted = [...new Set(refs.filter(Boolean))];
    const db = this.db();
    if (!db) return (await this.read()).clicks.filter((row) => wanted.includes(row.ref));
    const found: PartnerClick[] = [];
    for (let at = 0; at < wanted.length; at += 200) {
      const { data, error } = await db.from('partner_clicks').select('*').in('ref', wanted.slice(at, at + 200));
      if (error) throw new Error(error.message);
      found.push(...(data as Row[]).map((row) => fromRow(row) as PartnerClick));
    }
    return found;
  }

  async commissions(): Promise<PartnerCommission[]> {
    const db = this.db();
    if (!db) return (await this.read()).commissions;
    const rows = await this.pages((from, to) => db.from('partner_commissions').select('*').order('created_at', { ascending: false }).order('id').range(from, to));
    return rows.map((row) => ({ ...(fromRow(row) as PartnerCommission), amountMinor: Number(row.amount_minor), bookedOn: (row.booked_on as string | null) ?? '' }));
  }

  /** The same booking imported again replaces what we had. */
  async putCommissions(rows: PartnerCommission[]) {
    if (!rows.length) return;
    const db = this.db();
    if (db) {
      const { error } = await db.from('partner_commissions').upsert(
        rows.map((row) => ({ ...toRow(row), booked_on: row.bookedOn || null })),
        { onConflict: 'id' },
      );
      if (error) throw new Error(error.message);
      return;
    }
    await this.edit((data) => {
      const ids = new Set(rows.map((row) => row.id));
      data.commissions = [...data.commissions.filter((row) => !ids.has(row.id)), ...rows];
    });
  }

  private async pages(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) {
    const rows: Row[] = [];
    for (;;) {
      const { data, error } = await read(rows.length, rows.length + pageSize - 1);
      if (error) {
        if (/does not exist|schema cache/.test(error.message)) {
          this.logger.warn('Partner tables are missing. Apply supabase/migrations/20261225120000_partner_links.sql.');
          return rows;
        }
        throw new Error(error.message);
      }
      const page = data as Row[];
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  }

  private path() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'partners.json');
  }

  private async read(): Promise<FileData> {
    try {
      return { clicks: [], commissions: [], ...(JSON.parse(await readFile(this.path(), 'utf8')) as Partial<FileData>) };
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return { clicks: [], commissions: [] };
      throw error;
    }
  }

  /** One change at a time, so two taps never lose each other. */
  private edit(change: (data: FileData) => void) {
    const run = this.queue.then(async () => {
      const data = await this.read();
      change(data);
      await mkdir(dirname(this.path()), { recursive: true });
      const temp = `${this.path()}.tmp`;
      await writeFile(temp, JSON.stringify(data, null, 2));
      await rename(temp, this.path());
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const toRow = (row: object): Row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), value]));
const fromRow = (row: Row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]));
