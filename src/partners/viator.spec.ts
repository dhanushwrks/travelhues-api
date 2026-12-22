import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { priceCardFor, priceCardPage } from './price-card.js';
import { durationOf, toDeal, ViatorDeals, viatorLink } from './viator.js';

const tour = (code: string, more: Record<string, unknown> = {}) => ({
  productCode: code,
  title: ' Hong Islands by Speedboat ',
  images: [{ isCover: false, variants: [] }, { isCover: true, variants: [{ url: 'https://img.test/s.jpg', width: 100 }, { url: 'https://img.test/l.jpg', width: 720 }, { url: 'https://img.test/m.jpg', width: 480 }] }],
  reviews: { totalReviews: 606, combinedAverageRating: 4.62 },
  duration: { fixedDurationInMinutes: 420 },
  pricing: { summary: { fromPrice: 2100, fromPriceBeforeDiscount: 2800 }, currency: 'INR' },
  productUrl: `https://www.viator.com/tours/Krabi/Hong/d348-${code}?mcid=42383&pid=P00&medium=api`,
  ...more,
});

describe('Viator tours', () => {
  it('shows only what Viator said', () => {
    expect(toDeal(tour('A1'))).toEqual({ product: 'A1', title: 'Hong Islands by Speedboat', photo: 'https://img.test/m.jpg', price: 2100, priceBefore: 2800, currency: 'INR', rating: 4.62, ratingCount: 606, duration: '7 hours', earns: true });
    // The same price twice is not a discount, and no reviews is not a rating.
    expect(toDeal(tour('A1', { pricing: { summary: { fromPrice: 2100, fromPriceBeforeDiscount: 2100 }, currency: 'INR' }, reviews: { totalReviews: 0, combinedAverageRating: 0 } }))).toMatchObject({ priceBefore: null, rating: null });
    expect(toDeal(tour('A1', { pricing: { summary: {}, currency: 'INR' } }))).toBeNull();
    expect(toDeal(tour('A1', { productUrl: 'https://viator.com.evil.test/x' }))).toBeNull();
    expect(viatorLink('http://www.viator.com/x')).toBe('');
  });

  it('says how long a tour takes', () => {
    expect(durationOf({ fixedDurationInMinutes: 45 })).toBe('45 min');
    expect(durationOf({ fixedDurationInMinutes: 60 })).toBe('1 hour');
    expect(durationOf({ variableDurationFromMinutes: 420, variableDurationToMinutes: 510 })).toBe('7 to 8.5 hours');
    expect(durationOf({ variableDurationFromMinutes: 30, variableDurationToMinutes: 120 })).toBe('30 min to 2 hours');
    expect(durationOf({ fixedDurationInMinutes: 2880 })).toBe('2 days');
    expect(durationOf({})).toBe('');
  });

  describe('asking', () => {
    let server: Server;
    let asked: { path: string; key: unknown; body: any }[];
    let status = 200;
    beforeEach(async () => {
      asked = [];
      status = 200;
      server = createServer((request, response) => {
        let text = '';
        request.on('data', (part) => (text += part));
        request.on('end', () => {
          asked.push({ path: request.url!, key: request.headers['exp-api-key'], body: text ? JSON.parse(text) : null });
          response.writeHead(status, { 'content-type': 'application/json', 'retry-after': '30' });
          response.end(JSON.stringify(request.url!.startsWith('/products/') ? tour('B2') : { products: { totalCount: 2, results: [tour('A1'), { productCode: 'broken' }] } }));
        });
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      vi.stubEnv('VIATOR_API_BASE', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      vi.stubEnv('VIATOR_API_KEY', 'made-up');
    });
    afterEach(async () => {
      vi.unstubAllEnvs();
      await new Promise((done) => server.close(done));
    });

    it('asks once for the same thing and tags the link with the click', async () => {
      const viator = new ViatorDeals();
      const dates = { start: '2027-03-06', end: '2027-03-08' };
      expect((await viator.search('Krabi Hong islands', dates)).map((deal) => deal.product)).toEqual(['A1']);
      await viator.search('Krabi hong islands', dates);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ path: '/search/freetext', key: 'made-up', body: { searchTerm: 'Krabi Hong islands', currency: 'INR', productFiltering: { dateRange: { from: '2027-03-06', to: '2027-03-08' } } } });
      expect(Object.fromEntries(new URL(await viator.linkFor('A1', 'th9')).searchParams)).toEqual({ mcid: '42383', pid: 'P00', medium: 'api', campaign: 'th9' });
      expect(asked).toHaveLength(1);
      // Not seen before, such as after a restart: it looks the tour up.
      expect(await viator.linkFor('B2', 'th9')).toContain('d348-B2');
      expect(asked[1]?.path).toBe('/products/B2');
    });

    it('stops asking when Viator says to slow down, and without a key', async () => {
      const viator = new ViatorDeals();
      status = 429;
      await expect(viator.search('Krabi')).rejects.toThrow('429');
      await expect(viator.search('Pai')).rejects.toThrow('wait');
      vi.stubEnv('VIATOR_API_KEY', '');
      expect(await viator.search('Phuket')).toEqual([]);
      expect(asked).toHaveLength(1);
    });
  });
});

describe('the GetYourGuide price card', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('is only for our own suggestions, with our account', () => {
    vi.stubEnv('GETYOURGUIDE_PARTNER_ID', '');
    expect(priceCardFor('Hong islands by speedboat')).toBe('');
    vi.stubEnv('GETYOURGUIDE_PARTNER_ID', 'GYG1');
    expect(priceCardFor('Hong islands by speedboat')).toBe('/partners/price-card/843710');
    expect(priceCardFor('Dinner')).toBe('');
    expect(priceCardPage('843710')).toContain('data-gyg-partner-id="GYG1"');
    expect(priceCardPage('1')).toBe('');
    expect(priceCardPage('843710"><script>')).toBe('');
    vi.stubEnv('GETYOURGUIDE_PARTNER_ID', '"><script>');
    expect(priceCardPage('843710')).toBe('');
  });
});
