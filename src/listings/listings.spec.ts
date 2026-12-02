import { describe, expect, it } from 'vitest';
import { distanceKm, rankNearby } from './listings.geo.js';
import { parseNearbyQuery } from './listings.parse.js';
import { withSubId } from './listings.service.js';
import type { Listing } from './listings.types.js';

const make = (id: string, lat: number, lng: number, extra: Partial<Listing> = {}): Listing => ({
  id,
  kind: 'stay',
  title: id,
  summary: '',
  imageUrl: '',
  partnerName: 'P',
  city: '',
  country: 'TH',
  lat,
  lng,
  priceInr: 0,
  priceUnit: 'night',
  rating: 0,
  reviewCount: 0,
  tags: [],
  affiliateUrl: 'https://partner.test/h?aid=9',
  subIdParam: 'sub_id',
  status: 'published',
  priority: 0,
  externalId: '',
  createdAt: '',
  updatedAt: '',
  ...extra,
});

describe('distanceKm', () => {
  it('measures Bangkok to Chiang Mai at roughly 580 km', () => {
    const km = distanceKm(13.7563, 100.5018, 18.7883, 98.9853);
    expect(km).toBeGreaterThan(570);
    expect(km).toBeLessThan(600);
  });
});

describe('rankNearby', () => {
  const origin = { lat: 13.75, lng: 100.5, tags: [] as string[] };

  it('drops listings outside the radius and sorts closest first', () => {
    const ranked = rankNearby(
      [make('far', 18.8, 98.95), make('b', 13.8, 100.5), make('a', 13.76, 100.5)],
      origin,
      40,
      6,
    );
    expect(ranked.map((item) => item.listing.id)).toEqual(['a', 'b']);
  });

  it('lets shared tags pull a slightly farther listing ahead', () => {
    const ranked = rankNearby(
      [
        make('close', 13.76, 100.5, { tags: ['Hotel'] }),
        make('similar', 13.78, 100.5, { tags: ['Beach', 'Pool'] }),
      ],
      { ...origin, tags: ['beach', 'pool'] },
      40,
      6,
    );
    expect(ranked[0]?.listing.id).toBe('similar');
  });

  it('respects the limit', () => {
    const many = Array.from({ length: 10 }, (_, i) => make(`l${i}`, 13.75 + i / 1000, 100.5));
    expect(rankNearby(many, origin, 40, 3)).toHaveLength(3);
  });
});

describe('parseNearbyQuery', () => {
  it('requires coordinates', () => {
    expect(() => parseNearbyQuery({})).toThrow();
    expect(() => parseNearbyQuery({ lat: '99', lng: '10' })).toThrow();
  });

  it('applies defaults and caps', () => {
    const query = parseNearbyQuery({ lat: '13', lng: '100', radiusKm: '500', limit: '99', tags: 'a, b,,' });
    expect(query).toMatchObject({ radiusKm: 100, limit: 12, tags: ['a', 'b'] });
  });
});

describe('withSubId', () => {
  it('keeps existing partner params and adds the tracking id', () => {
    const url = new URL(withSubId(make('x', 0, 0), 'u1'));
    expect(url.searchParams.get('aid')).toBe('9');
    expect(url.searchParams.get('sub_id')).toBe('th_l_x_u_u1');
  });

  it('uses the partner parameter name and tags anonymous clicks', () => {
    const url = new URL(withSubId(make('x', 0, 0, { subIdParam: 'label' })));
    expect(url.searchParams.get('label')).toBe('th_l_x_anon');
  });
});
