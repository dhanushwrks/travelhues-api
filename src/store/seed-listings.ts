import { createHash } from 'node:crypto';
import type { Listing } from '../listings/listings.types.js';

const photo = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=800&h=600&q=80`;

type Seed = Pick<
  Listing,
  | 'externalId'
  | 'kind'
  | 'title'
  | 'summary'
  | 'imageUrl'
  | 'partnerName'
  | 'city'
  | 'lat'
  | 'lng'
  | 'priceInr'
  | 'priceUnit'
  | 'rating'
  | 'reviewCount'
  | 'tags'
  | 'priority'
>;

const hotel = photo('photo-1566073771259-6a8506099945');
const lodge = photo('photo-1564501049412-61c2a3083791');
const beach = photo('photo-1507525428034-b723cf961d3e');
const market = photo('photo-1441986300917-6466bd6e608f');

/**
 * Starter inventory so the feature can be tried end to end. They seed as drafts
 * with placeholder links: swap in real affiliate links in admin, then publish.
 */
const seeds: Seed[] = [
  {
    externalId: 'seed-bkk-riverside',
    kind: 'stay',
    title: 'Riverside boutique hotel',
    summary: 'Rooms facing the Chao Phraya, 5 min to the pier.',
    imageUrl: hotel,
    partnerName: 'Booking.com',
    city: 'Bangkok',
    lat: 13.7255,
    lng: 100.5122,
    priceInr: 4200,
    priceUnit: 'night',
    rating: 4.6,
    reviewCount: 1280,
    tags: ['Hotel', 'River'],
    priority: 10,
  },
  {
    externalId: 'seed-bkk-old-town',
    kind: 'stay',
    title: 'Old town guesthouse',
    summary: 'Quiet lanes near the temples, breakfast included.',
    imageUrl: lodge,
    partnerName: 'Booking.com',
    city: 'Bangkok',
    lat: 13.7466,
    lng: 100.4943,
    priceInr: 1800,
    priceUnit: 'night',
    rating: 4.4,
    reviewCount: 640,
    tags: ['Guesthouse', 'Budget'],
    priority: 0,
  },
  {
    externalId: 'seed-bkk-food-walk',
    kind: 'activity',
    title: 'Evening street food walk',
    summary: 'Eight tastings with a local guide, 3 hours.',
    imageUrl: market,
    partnerName: 'GetYourGuide',
    city: 'Bangkok',
    lat: 13.7396,
    lng: 100.5101,
    priceInr: 2100,
    priceUnit: 'person',
    rating: 4.8,
    reviewCount: 2310,
    tags: ['Food', 'Walk'],
    priority: 10,
  },
  {
    externalId: 'seed-cnx-garden-lodge',
    kind: 'stay',
    title: 'Garden lodge below Doi Suthep',
    summary: 'Teak cabins with mountain views.',
    imageUrl: lodge,
    partnerName: 'Booking.com',
    city: 'Chiang Mai',
    lat: 18.8049,
    lng: 98.9531,
    priceInr: 3400,
    priceUnit: 'night',
    rating: 4.7,
    reviewCount: 920,
    tags: ['Homestay', 'Nature'],
    priority: 5,
  },
  {
    externalId: 'seed-cnx-elephant',
    kind: 'activity',
    title: 'Ethical elephant sanctuary visit',
    summary: 'Half-day feeding and bathing, hotel pickup.',
    imageUrl: beach,
    partnerName: 'GetYourGuide',
    city: 'Chiang Mai',
    lat: 18.8601,
    lng: 98.8967,
    priceInr: 3900,
    priceUnit: 'person',
    rating: 4.9,
    reviewCount: 3150,
    tags: ['Nature', 'Wildlife'],
    priority: 10,
  },
  {
    externalId: 'seed-hkt-kata-villa',
    kind: 'stay',
    title: 'Kata Beach pool villa',
    summary: 'Private pool, 4 min walk to the sand.',
    imageUrl: hotel,
    partnerName: 'Booking.com',
    city: 'Phuket',
    lat: 7.8204,
    lng: 98.2977,
    priceInr: 7800,
    priceUnit: 'night',
    rating: 4.5,
    reviewCount: 710,
    tags: ['Hotel', 'Beach'],
    priority: 5,
  },
  {
    externalId: 'seed-hkt-island-hop',
    kind: 'activity',
    title: 'Phi Phi island speedboat day trip',
    summary: 'Snorkel stops and lunch, small groups.',
    imageUrl: beach,
    partnerName: 'Klook',
    city: 'Phuket',
    lat: 7.8804,
    lng: 98.3923,
    priceInr: 3600,
    priceUnit: 'person',
    rating: 4.6,
    reviewCount: 4080,
    tags: ['Boat', 'Beach'],
    priority: 10,
  },
];

/** Stable UUID so the same seed maps to the same row in Postgres. */
function seedId(externalId: string) {
  const hex = createHash('sha1').update(`listing:${externalId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function seedListings(now = new Date().toISOString()): Listing[] {
  return seeds.map((seed) => ({
    ...seed,
    id: seedId(seed.externalId),
    country: 'TH',
    affiliateUrl: `https://example.com/listings/${seed.externalId}`,
    subIdParam: 'sub_id',
    status: 'draft' as const,
    createdAt: now,
    updatedAt: now,
  }));
}
