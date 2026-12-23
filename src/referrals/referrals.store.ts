import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CreatorReferral, ReferralStatus } from './referrals.types.js';

type Row = Record<string, unknown>;

/** Creator referrals in Supabase, or in `referrals.json` next to `STORE_PATH` without it (tests, local). */
@Injectable()
export class ReferralsStore {
  private client: SupabaseClient | null | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  private db() {
    if (this.client === undefined) {
      const { STORE_PATH, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
      this.client = !STORE_PATH && SUPABASE_URL && SUPABASE_SECRET_KEY ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
    }
    return this.client;
  }

  /** Newest first: one person's, or the latest 500 for admins. */
  async list(userId?: string): Promise<CreatorReferral[]> {
    const db = this.db();
    if (!db) return (await this.read()).filter((row) => !userId || row.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const all = db.from('creator_referrals').select('*').order('created_at', { ascending: false }).limit(500);
    const { data, error } = await (userId ? all.eq('user_id', userId) : all);
    if (error) throw this.problem(error);
    return (data as Row[]).map(fromRow);
  }

  /** False when this person already told us about them. */
  async add(row: CreatorReferral): Promise<boolean> {
    const db = this.db();
    if (db) {
      const { error } = await db.from('creator_referrals').insert(toRow(row));
      if (error?.code === '23505') return false;
      if (error) throw this.problem(error);
      return true;
    }
    let added = false;
    await this.edit((rows) => {
      if (rows.some((item) => item.userId === row.userId && item.linkKey === row.linkKey)) return;
      rows.push(row);
      added = true;
    });
    return added;
  }

  async setStatus(id: string, status: ReferralStatus): Promise<CreatorReferral | null> {
    const updatedAt = new Date().toISOString();
    const db = this.db();
    if (db) {
      const { data, error } = await db.from('creator_referrals').update({ status, updated_at: updatedAt }).eq('id', id).select('*').maybeSingle();
      if (error) throw this.problem(error);
      return data ? fromRow(data as Row) : null;
    }
    let found: CreatorReferral | null = null;
    await this.edit((rows) => {
      const row = rows.find((item) => item.id === id);
      if (row) found = Object.assign(row, { status, updatedAt });
    });
    return found;
  }

  /** Who this person told us about goes with their account. */
  async forgetUser(userId: string) {
    const db = this.db();
    if (!db) {
      return this.edit((rows) => {
        rows.splice(0, rows.length, ...rows.filter((row) => row.userId !== userId));
      });
    }
    const { error } = await db.from('creator_referrals').delete().eq('user_id', userId);
    if (error && !/does not exist|schema cache/.test(error.message)) throw new Error(error.message);
  }

  private problem(error: { message: string }) {
    if (/does not exist|schema cache/.test(error.message)) {
      return new ServiceUnavailableException('Referrals open soon. Try again later');
    }
    return new Error(error.message);
  }

  private path() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'referrals.json');
  }

  private async read(): Promise<CreatorReferral[]> {
    try {
      return JSON.parse(await readFile(this.path(), 'utf8')) as CreatorReferral[];
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return [];
      throw error;
    }
  }

  private edit(change: (rows: CreatorReferral[]) => void) {
    const run = this.queue.then(async () => {
      const rows = await this.read();
      change(rows);
      await mkdir(dirname(this.path()), { recursive: true });
      await writeFile(`${this.path()}.tmp`, JSON.stringify(rows, null, 2));
      await rename(`${this.path()}.tmp`, this.path());
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const toRow = (row: object): Row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), value]));
const fromRow = (row: Row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value])) as CreatorReferral;
