import { Injectable, Logger } from '@nestjs/common';
import type { Climate } from './month-guides.types.js';

export type WikiPage = { title: string; revision: number; item: string; text: string };
export type Entity = { article: string; lat: number | null; lng: number | null };
export type Holiday = { date: string; name: string };
export type Reads = { now: number; before: number };
export type Advice = { updatedAt: string; text: string };

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Parts of the UK's advice that matter to anyone, whatever their passport. */
const adviceParts = ['Safety and security', 'Regional risks'];

/**
 * The open sources of the guides. One request at a time with a pause between:
 * these are free services, and the job has all night. All may be reused with
 * credit: Wikivoyage (CC BY-SA 4.0), GOV.UK (Open Government Licence), NASA
 * POWER, Wikimedia page views (CC0).
 */
@Injectable()
export class GuideSources {
  private readonly logger = new Logger(GuideSources.name);
  /** Averages over 25 years: once per start is enough. */
  private readonly climates = new Map<string, Climate>();
  private readonly last = new Map<string, number>();
  private readonly pauseMs = 300;
  private readonly slowPauseMs = 6500;

  private async get(url: string): Promise<string | null> {
    const { host } = new URL(url);
    const name = process.env.GUIDES_USER_AGENT?.trim();
    // Wikimedia allows 10 requests a minute over all its sites, or 200 to a program that says who runs it.
    const wiki = /wiki(voyage|pedia|data|media)\.org$/.test(host);
    const line = wiki ? 'wiki' : host;
    const pause = wiki && !name ? this.slowPauseMs : this.pauseMs;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await wait(Math.max(0, (this.last.get(line) ?? 0) + pause - Date.now()));
      this.last.set(line, Date.now());
      let rest = 5000 * (attempt + 1);
      try {
        const response = await fetch(url, { headers: { 'user-agent': name || 'travel-guide-job/1.0' }, signal: AbortSignal.timeout(25_000) });
        if (response.status === 404) return null;
        if (response.ok) return await response.text();
        this.logger.warn(`${host} answered ${response.status}`);
        rest = Math.min(120, Number(response.headers.get('retry-after')) || rest / 1000) * 1000;
      } catch {
        this.logger.warn(`${host} did not answer`);
      }
      this.last.set(line, Date.now() + rest);
    }
    return null;
  }

  private async json(url: string): Promise<Record<string, any> | null> {
    const text = await this.get(url);
    try {
      return text ? (JSON.parse(text) as Record<string, any>) : null;
    } catch {
      return null;
    }
  }

  /** Wikivoyage articles by title, or by the title they moved to. */
  async pages(titles: string[]): Promise<Map<string, WikiPage>> {
    const found = new Map<string, WikiPage>();
    for (let i = 0; i < titles.length; i += 10) {
      const query = new URLSearchParams({ action: 'query', prop: 'revisions|pageprops', rvprop: 'content|ids', rvslots: 'main', ppprop: 'wikibase_item', redirects: '1', format: 'json', formatversion: '2', maxlag: '5', titles: titles.slice(i, i + 10).join('|') });
      const data = (await this.json(`https://en.wikivoyage.org/w/api.php?${query}`))?.query;
      const moved = new Map<string, string>([...(data?.normalized ?? []), ...(data?.redirects ?? [])].map((row: { from: string; to: string }) => [row.to, row.from]));
      for (const page of data?.pages ?? []) {
        const revision = page.revisions?.[0];
        if (!revision) continue;
        const row = { title: page.title, revision: revision.revid, item: page.pageprops?.wikibase_item ?? '', text: revision.slots.main.content };
        for (let name: string | undefined = page.title; name; name = moved.get(name) === name ? undefined : moved.get(name)) found.set(name, row);
      }
    }
    return found;
  }

  /** Wikidata items: their English Wikipedia article and where they are. */
  async entities(ids: string[]): Promise<Map<string, Entity>> {
    const found = new Map<string, Entity>();
    for (let i = 0; i < ids.length; i += 50) {
      const query = new URLSearchParams({ action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'sitelinks|claims', sitefilter: 'enwiki', format: 'json', formatversion: '2', maxlag: '5' });
      const data = await this.json(`https://www.wikidata.org/w/api.php?${query}`);
      for (const [id, row] of Object.entries<Record<string, any>>(data?.entities ?? {})) {
        const where = row.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
        found.set(id, { article: row.sitelinks?.enwiki?.title ?? '', lat: where?.latitude ?? null, lng: where?.longitude ?? null });
      }
    }
    return found;
  }

  /** People reading Wikipedia articles in the last four weeks, and in the four before. */
  async reads(articles: string[]): Promise<Map<string, Reads>> {
    const found = new Map<string, Reads>();
    for (let i = 0; i < articles.length; i += 50) {
      const query = new URLSearchParams({ action: 'query', prop: 'pageviews', pvipdays: '60', format: 'json', formatversion: '2', maxlag: '5', titles: articles.slice(i, i + 50).join('|') });
      // An answer it has not worked out yet comes in parts.
      let more: Record<string, string> | undefined = {};
      for (let part = 0; more && part < 5; part += 1) {
        const data: Record<string, any> | null = await this.json(`https://en.wikipedia.org/w/api.php?${query}&${new URLSearchParams(more)}`);
        for (const page of data?.query?.pages ?? []) {
          const reads = page.pageviews && readsOf(page.pageviews);
          if (reads) found.set(page.title, reads);
        }
        more = data?.continue;
      }
    }
    return found;
  }

  /** Averages of 2001 to 2025. */
  async climate(lat: number, lng: number): Promise<Climate | null> {
    const key = `${lat},${lng}`;
    const known = this.climates.get(key);
    if (known) return known;
    const climate = readClimate(await this.json(climateUrl(lat, lng)));
    if (!climate) return null;
    this.climates.set(key, climate);
    return climate;
  }

  async advice(slug: string): Promise<Advice | null> {
    const data = await this.json(`https://www.gov.uk/api/content/foreign-travel-advice/${slug}`);
    const parts = (data?.details?.parts ?? []) as { title: string; body: string }[];
    const text = parts
      .filter((part) => adviceParts.includes(part.title))
      .map((part) => fromHtml(part.body))
      .join('\n');
    return text ? { updatedAt: String(data!.updated_at ?? ''), text } : null;
  }

  /** The Thai tourism office's post on what is on in a month ("2027-01"), once it is out. */
  async thaiFestivals(month: string, name: string): Promise<{ url: string; text: string } | null> {
    const query = new URLSearchParams({ search: `Thailand ${name} ${month.slice(0, 4)} festivals`, per_page: '5', _fields: 'link,title,content' });
    const posts = await this.json(`https://www.tatnews.org/wp-json/wp/v2/posts?${query}`);
    const post = (Array.isArray(posts) ? posts : []).find((row) => {
      const title = fromHtml(String(row?.title?.rendered ?? ''));
      return title.includes(`${name} ${month.slice(0, 4)}`) && /festival|event/i.test(title) && /^https:\/\/www\.tatnews\.org\//.test(row.link);
    });
    return post ? { url: post.link, text: fromHtml(String(post.content?.rendered ?? '')) } : null;
  }

  /** Public holidays of a month ("2027-01"), with the lunar new year where it is only an observance. */
  async holidays(calendar: string, month: string): Promise<Holiday[]> {
    if (!calendar) return [];
    return holidaysIn((await this.get(`https://calendar.google.com/calendar/ical/${calendar}%23holiday%40group.v.calendar.google.com/public/basic.ics`)) ?? '', month);
  }
}

export const climateUrl = (lat: number, lng: number) => `https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=T2M,T2M_RANGE,PRECTOTCORR&community=RE&longitude=${lng}&latitude=${lat}&format=JSON`;

/** NASA's T2M_MAX is the hottest hour of the whole month, so a usual day is the mean and half the daily range. */
export function readClimate(answer: Record<string, any> | null): Climate | null {
  const data = answer?.properties?.parameter;
  const row = (name: string) => months.map((month) => data?.[name]?.[month]);
  const [rain, mean, range] = [row('PRECTOTCORR'), row('T2M'), row('T2M_RANGE')];
  if ([...rain, ...mean, ...range].some((n) => typeof n !== 'number' || n < -90)) return null;
  const tenth = (n: number) => Math.round(n * 10) / 10;
  return { rain: rain.map(tenth), high: mean.map((t, i) => tenth(t + range[i] / 2)), low: mean.map((t, i) => tenth(t - range[i] / 2)) };
}

/** Daily reads added up: the last 28 days with a number, and the 28 before them. */
export function readsOf(days: Record<string, number | null>): Reads | null {
  const known = Object.keys(days)
    .sort()
    .map((day) => days[day])
    .filter((n) => n !== null);
  if (known.length < 56) return null;
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  return { now: sum(known.slice(-28)), before: sum(known.slice(-56, -28)) };
}

const accents: Record<string, string> = { acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327' };
const entities: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"', ndash: '–', mdash: '—', hellip: '…', pound: '£', euro: '€' };

export function fromHtml(html: string) {
  return html
    .replace(/<\/(p|li|h\d|ul|ol|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&([a-z])(acute|grave|circ|uml|tilde|cedil);/gi, (_, letter: string, mark: string) => (letter + accents[mark.toLowerCase()]).normalize('NFC'))
    .replace(/&#(x?)([0-9a-f]+);/gi, (whole, hex: string, code: string) => {
      const n = parseInt(code, hex ? 16 : 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    })
    .replace(/&([a-z]+);/gi, (whole, name: string) => entities[name.toLowerCase()] ?? whole)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export function holidaysIn(ics: string, month: string): Holiday[] {
  const wanted = month.replace('-', '');
  const rows = ics.split('BEGIN:VEVENT').slice(1).flatMap((event) => {
    const date = /DTSTART;VALUE=DATE:(\d{8})/.exec(event)?.[1] ?? '';
    const name = (/SUMMARY:(.+)/.exec(event)?.[1] ?? '').trim().replace(/\\,/g, ',');
    const open = /DESCRIPTION:Public holiday/.test(event) || /^(chinese|lunar) new year/i.test(name);
    if (!date.startsWith(wanted) || !name || !open || /\(tentative\)|substitute|in lieu|day off|observed/i.test(name)) return [];
    return [{ date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`, name }];
  });
  return rows.filter((row, i) => rows.findIndex((other) => other.name === row.name) === i).sort((a, b) => a.date.localeCompare(b.date));
}
