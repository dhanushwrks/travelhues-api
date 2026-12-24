import { Injectable } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type DayKey = { templateId: string; day: number; hash: string };
export type DayRow = DayKey & { country: string; place: string; vector: number[] };

/** `creator_days` (pgvector) and the `embed` edge function, which runs Supabase's own model. */
@Injectable()
export class DayVectors {
  private readonly url = process.env.STORE_PATH ? undefined : process.env.SUPABASE_URL;
  private readonly key = process.env.SUPABASE_SECRET_KEY;
  private readonly db: SupabaseClient | null = this.url && this.key ? createClient(this.url, this.key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

  configured() {
    return !!this.db;
  }

  async embed(texts: string[], timeoutMs = 20_000): Promise<number[][]> {
    const response = await fetch(`${this.url}/functions/v1/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: this.key! },
      body: JSON.stringify({ texts }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`The embed function answered ${response.status}`);
    const { vectors } = (await response.json()) as { vectors?: number[][] };
    if (vectors?.length !== texts.length) throw new Error('The embed function sent the wrong number of vectors');
    return vectors;
  }

  async keys(): Promise<DayKey[]> {
    const rows: DayKey[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await this.db!.from('creator_days').select('template_id, day, hash').order('template_id').order('day').range(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...data.map((row) => ({ templateId: row.template_id as string, day: row.day as number, hash: row.hash as string })));
      if (data.length < 1000) return rows;
    }
  }

  async save(rows: DayRow[]) {
    const updated_at = new Date().toISOString();
    const { error } = await this.db!.from('creator_days').upsert(
      rows.map((row) => ({ template_id: row.templateId, day: row.day, hash: row.hash, country: row.country, place: row.place, embedding: JSON.stringify(row.vector), updated_at })),
      { onConflict: 'template_id,day' },
    );
    if (error) throw new Error(error.message);
  }

  async remove({ templateId, day }: DayKey) {
    const { error } = await this.db!.from('creator_days').delete().eq('template_id', templateId).eq('day', day);
    if (error) throw new Error(error.message);
  }

  async match(vector: number[], countries: string[], places: string[], take: number, timeoutMs: number): Promise<(DayKey & { score: number })[]> {
    const { data, error } = await this.db!
      .rpc('match_creator_days', { query: JSON.stringify(vector), in_countries: countries, in_places: places, take })
      .abortSignal(AbortSignal.timeout(timeoutMs));
    if (error) throw new Error(error.message);
    return (data as { template_id: string; day: number; hash: string; score: number }[]).map((row) => ({ templateId: row.template_id, day: row.day, hash: row.hash, score: row.score }));
  }
}
