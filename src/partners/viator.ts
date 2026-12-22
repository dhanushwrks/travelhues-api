import { Injectable, Logger } from '@nestjs/common';
import { carriesAccount } from './partner-links.js';

/**
 * Tours with today's prices from Viator's partner API. Works once
 * VIATOR_API_KEY holds the live key; without it there are simply no deals.
 *
 * Viator's rules we keep: a price is "from, per person", bookings happen on
 * Viator, and the search is asked for what someone looks at, never to copy the
 * catalogue. The API gives links that already carry our account.
 */

export type Deal = {
  product: string;
  title: string;
  photo: string;
  /** Lowest price per person, in `currency`. */
  price: number;
  /** What it was before a discount, or null when there is none. */
  priceBefore: number | null;
  currency: string;
  rating: number | null;
  ratingCount: number;
  duration: string;
  /** Its link carries our account. */
  earns: boolean;
};

type Kept<T> = { until: number; value: T };

const freshFor = 15 * 60_000;
const maxKept = 400;

@Injectable()
export class ViatorDeals {
  private readonly logger = new Logger(ViatorDeals.name);
  private readonly searches = new Map<string, Kept<Deal[]>>();
  private readonly links = new Map<string, Kept<string>>();
  /** After Viator says "slow down", nobody asks again until then. */
  private quietUntil = 0;

  get on() {
    return this.key !== '';
  }

  private get key() {
    return (process.env.VIATOR_API_KEY ?? '').trim();
  }

  async search(words: string, dates: { start?: string; end?: string } = {}): Promise<Deal[]> {
    if (!this.on || !words) return [];
    const id = [words.toLowerCase(), dates.start, dates.end].join('|');
    const kept = this.fresh(this.searches, id);
    if (kept) return kept;
    const found = await this.ask('/search/freetext', {
      searchTerm: words,
      currency: 'INR',
      ...(dates.start && dates.end ? { productFiltering: { dateRange: { from: dates.start, to: dates.end } } } : {}),
      searchTypes: [{ searchType: 'PRODUCTS', pagination: { start: 1, count: 12 } }],
    });
    const rows = list(record(record(found).products).results);
    for (const row of rows) this.remember(row);
    const deals = rows.map(toDeal).filter((deal) => deal !== null).slice(0, 8);
    keep(this.searches, id, deals);
    return deals;
  }

  /** Viator's own page for a tour, with our account and this click on it. '' when it is gone. */
  async linkFor(product: string, click: string): Promise<string> {
    let link = this.fresh(this.links, product);
    if (!link && this.on) {
      this.remember(record(await this.ask(`/products/${encodeURIComponent(product)}`)));
      link = this.fresh(this.links, product);
    }
    if (!link) return '';
    const url = new URL(link);
    url.searchParams.set('campaign', click);
    return url.href;
  }

  private remember(row: Record<string, unknown>) {
    const link = viatorLink(row.productUrl);
    if (link && typeof row.productCode === 'string') keep(this.links, row.productCode, link);
  }

  private fresh<T>(kept: Map<string, Kept<T>>, id: string) {
    const row = kept.get(id);
    return row && row.until > Date.now() ? row.value : undefined;
  }

  private async ask(path: string, body?: unknown): Promise<unknown> {
    if (Date.now() < this.quietUntil) throw new Error('Viator asked us to wait');
    const base = (process.env.VIATOR_API_BASE ?? '').trim() || 'https://api.viator.com/partner';
    const response = await fetch(`${base}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'exp-api-key': this.key, Accept: 'application/json;version=2.0', 'Accept-Language': 'en-US', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(6000),
    });
    if (response.status === 429) {
      this.quietUntil = Date.now() + 1000 * Math.min(120, Number(response.headers.get('retry-after')) || 10);
      this.logger.warn('Viator asked us to slow down');
    }
    if (!response.ok) throw new Error(`Viator answered ${response.status}`);
    return response.json();
  }
}

function keep<T>(kept: Map<string, Kept<T>>, id: string, value: T) {
  kept.delete(id);
  kept.set(id, { value, until: Date.now() + freshFor });
  if (kept.size > maxKept) kept.delete(kept.keys().next().value!);
}

const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
const list = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
const amount = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/** Only Viator's own https pages: this address is opened on someone's phone. */
export function viatorLink(value: unknown): string {
  if (typeof value !== 'string' || !URL.canParse(value)) return '';
  const url = new URL(value);
  return url.protocol === 'https:' && /(^|\.)viator\.com$/.test(url.hostname) ? url.href : '';
}

/** One tour, or null when it cannot be shown honestly: no price, no name, no page. */
export function toDeal(row: Record<string, unknown>): Deal | null {
  const pricing = record(row.pricing);
  const summary = record(pricing.summary);
  const price = amount(summary.fromPrice);
  const title = typeof row.title === 'string' ? row.title.trim() : '';
  const product = typeof row.productCode === 'string' ? row.productCode : '';
  if (!price || !title || !product || typeof pricing.currency !== 'string' || !viatorLink(row.productUrl)) return null;
  const before = amount(summary.fromPriceBeforeDiscount);
  const reviews = record(row.reviews);
  const ratingCount = amount(reviews.totalReviews) ?? 0;
  return {
    product,
    title: title.slice(0, 160),
    photo: photoOf(list(row.images)),
    price,
    // Equal prices mean no discount.
    priceBefore: before && before > price ? before : null,
    currency: pricing.currency,
    rating: ratingCount ? amount(reviews.combinedAverageRating) : null,
    ratingCount,
    duration: durationOf(record(row.duration)),
    earns: carriesAccount(viatorLink(row.productUrl)),
  };
}

/** The cover, in the smallest size that is sharp on a phone card. */
function photoOf(images: Record<string, unknown>[]) {
  const cover = images.find((row) => row.isCover === true) ?? images[0];
  const sizes = list(cover?.variants)
    .filter((row) => typeof row.url === 'string' && row.url.startsWith('https://') && typeof row.width === 'number')
    .sort((a, b) => Number(a.width) - Number(b.width));
  return String((sizes.find((row) => Number(row.width) >= 480) ?? sizes.at(-1))?.url ?? '');
}

export function durationOf(row: Record<string, unknown>) {
  const say = (minutes: number) => {
    if (minutes < 60) return [minutes, 'min'] as const;
    if (minutes < 1440) return [Math.round(minutes / 30) / 2, 'hours'] as const;
    return [Math.round(minutes / 1440), 'days'] as const;
  };
  const from = amount(row.fixedDurationInMinutes) ?? amount(row.variableDurationFromMinutes);
  const to = amount(row.fixedDurationInMinutes) ?? amount(row.variableDurationToMinutes) ?? from;
  if (!from || !to) return '';
  const [a, unitA] = say(from);
  const [b, unitB] = say(to);
  const one = (n: number, unit: string) => `${n} ${n === 1 ? unit.replace(/s$/, '') : unit}`;
  if (unitA !== unitB) return `${one(a, unitA)} to ${one(b, unitB)}`;
  return a === b ? one(a, unitA) : `${a} to ${b} ${unitB}`;
}
