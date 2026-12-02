import { createHash } from 'node:crypto';
import type { HueAd } from '../hue-ads/hue-ads.types.js';

const poster = (id: string) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1080&h=1920&q=80`;
const avatar = (id: string) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=200&h=200&q=80`;

type Seed = Omit<HueAd, 'id' | 'status' | 'createdAt' | 'updatedAt' | 'videoUrl'>;

const seeds: Seed[] = [
  {
    externalId: 'seed-harbor-house',
    partnerName: 'Harbor House',
    partnerAvatarUrl: avatar('photo-1564501049412-61c2a3083791'),
    category: 'Stay',
    headline: 'Rooms above the old town',
    body: 'Creator-picked boutique stays. Free cancel on most nights.',
    imageUrl: poster('photo-1566073771259-6a8506099945'),
    ctaLabel: 'Book now',
    ctaUrl: 'https://example.com/harbor-house',
    priority: 60,
  },
  {
    externalId: 'seed-monsoon-market',
    partnerName: 'Monsoon Market',
    partnerAvatarUrl: avatar('photo-1486406146926-c627a92ad1ab'),
    category: 'Shop',
    headline: 'Market finds in your carry-on',
    body: 'Handloom, spices, and gifts from the stalls creators film.',
    imageUrl: poster('photo-1441986300917-6466bd6e608f'),
    ctaLabel: 'Shop now',
    ctaUrl: 'https://example.com/monsoon-market',
    priority: 50,
  },
  {
    externalId: 'seed-clay-pot',
    partnerName: 'Clay Pot Kitchen',
    partnerAvatarUrl: avatar('photo-1559339352-11d035aa65de'),
    category: 'Food',
    headline: 'The table from the hue',
    body: 'Book the tasting menus tagged in creator finds.',
    imageUrl: poster('photo-1414235077428-338989a2e8c0'),
    ctaLabel: 'Book now',
    ctaUrl: 'https://example.com/clay-pot',
    priority: 40,
  },
  {
    externalId: 'seed-trail-co',
    partnerName: 'Trail & Co',
    partnerAvatarUrl: avatar('photo-1521577352947-9bb58764a69f'),
    category: 'Gear',
    headline: 'Pack for the next scroll',
    body: 'Day packs and trail shoes for humid cities and ridge walks.',
    imageUrl: poster('photo-1553062407-98eeb64c6a62'),
    ctaLabel: 'Shop now',
    ctaUrl: 'https://example.com/trail-co',
    priority: 30,
  },
  {
    externalId: 'seed-sunrise-tours',
    partnerName: 'Sunrise Tours',
    partnerAvatarUrl: avatar('photo-1501785888041-caed747fb007'),
    category: 'Experience',
    headline: 'Small groups, local guides',
    body: 'Half-day walks and boat rides tied to stories in your feed.',
    imageUrl: poster('photo-1506905925346-21bda4d32df4'),
    ctaLabel: 'Book now',
    ctaUrl: 'https://example.com/sunrise-tours',
    priority: 20,
  },
  {
    externalId: 'seed-island-ferry',
    partnerName: 'Blue Wake Ferries',
    partnerAvatarUrl: avatar('photo-1500375592092-40eb2168fd21'),
    category: 'Transport',
    headline: 'Island hop without the queue',
    body: 'Skip the pier lines with flexible tickets between the islands.',
    imageUrl: poster('photo-1507525428034-b723cf961d3e'),
    ctaLabel: 'Get tickets',
    ctaUrl: 'https://example.com/blue-wake-ferries',
    priority: 10,
  },
];

/** Stable UUID so the same seed maps to the same row in Postgres. */
function seedId(externalId: string) {
  const hex = createHash('sha1').update(`hue-ad:${externalId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function seedHueAds(now = new Date().toISOString()): HueAd[] {
  return seeds.map((seed) => ({
    ...seed,
    id: seedId(seed.externalId),
    videoUrl: '',
    status: 'published' as const,
    createdAt: now,
    updatedAt: now,
  }));
}
