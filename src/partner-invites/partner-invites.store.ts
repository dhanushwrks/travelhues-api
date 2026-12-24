import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PartnerInviteData } from './partner-invites.types.js';

type Kind = keyof PartnerInviteData;
type Row = Record<string, unknown>;
type File = { [K in Kind]: PartnerInviteData[K][] };

const tables = {
  mails: { table: 'invite_mails', key: 'token' },
  details: { table: 'invite_details', key: 'token' },
  callbacks: { table: 'callback_requests', key: 'id' },
} as const;

/** Invite emails and callback requests in Supabase, or in `partner-invites.json` next to `STORE_PATH` without it (tests, local). */
@Injectable()
export class PartnerInvitesStore {
  private client: SupabaseClient | null | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  private db() {
    if (this.client === undefined) {
      const { STORE_PATH, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
      this.client = !STORE_PATH && SUPABASE_URL && SUPABASE_SECRET_KEY ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
    }
    return this.client;
  }

  /** The latest 1000, newest first. */
  async list<K extends Kind>(kind: K): Promise<PartnerInviteData[K][]> {
    const db = this.db();
    if (!db) return [...((await this.read())[kind] as PartnerInviteData[K][])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const { data, error } = await db.from(tables[kind].table).select('*').order('created_at', { ascending: false }).limit(1000);
    if (error) throw problem(error);
    return (data as Row[]).map((row) => fromRow(row) as PartnerInviteData[K]);
  }

  async put<K extends Kind>(kind: K, row: PartnerInviteData[K]) {
    const { table, key } = tables[kind];
    const db = this.db();
    if (db) {
      const { error } = await db.from(table).upsert(toRow(row), { onConflict: key });
      if (error) throw problem(error);
      return;
    }
    await this.edit((file) => {
      const rows = file[kind] as Row[];
      const at = rows.findIndex((item) => item[key] === (row as Row)[key]);
      if (at < 0) rows.push(row as Row);
      else rows[at] = row as Row;
    });
  }

  /** By invite token or request id. */
  async remove(kind: Kind, keys: string[]) {
    if (!keys.length) return;
    const { table, key } = tables[kind];
    const db = this.db();
    if (db) {
      const { error } = await db.from(table).delete().in(key, keys);
      if (error) throw problem(error);
      return;
    }
    await this.edit((file) => {
      const rows = file[kind] as Row[];
      rows.splice(0, rows.length, ...rows.filter((row) => !keys.includes(String(row[key]))));
    });
  }

  /** Mails and callbacks hold an address, which goes with the account it belongs to. */
  async forgetEmail(address: string) {
    const email = address.trim().toLowerCase();
    if (!email) return;
    const db = this.db();
    if (!db) {
      return this.edit((file) => {
        file.mails = file.mails.filter((row) => row.email !== email);
        file.callbacks = file.callbacks.filter((row) => row.email !== email);
      });
    }
    for (const { table } of [tables.mails, tables.callbacks]) {
      const { error } = await db.from(table).delete().eq('email', email);
      if (error && !missing(error)) throw new Error(error.message);
    }
  }

  private path() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'partner-invites.json');
  }

  private async read(): Promise<File> {
    try {
      return { mails: [], details: [], callbacks: [], ...(JSON.parse(await readFile(this.path(), 'utf8')) as Partial<File>) };
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return { mails: [], details: [], callbacks: [] };
      throw error;
    }
  }

  private edit(change: (file: File) => void) {
    const run = this.queue.then(async () => {
      const file = await this.read();
      change(file);
      await mkdir(dirname(this.path()), { recursive: true });
      await writeFile(`${this.path()}.tmp`, JSON.stringify(file, null, 2));
      await rename(`${this.path()}.tmp`, this.path());
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const missing = (error: { message: string }) => /does not exist|schema cache/.test(error.message);
const problem = (error: { message: string }) => (missing(error) ? new ServiceUnavailableException('This opens soon. Try again later') : new Error(error.message));
const toRow = (row: object): Row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), value]));
const fromRow = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]));
