import type { PlaceMatch } from '../reels/reels.types.js';
import { partnerLink, type PartnerLink, type Search } from '../partners/partner-links.js';
import { activityLinks } from './activity-partners.js';

/**
 * Cards for "similar stays nearby" and "more to do nearby": real places from
 * Google, each with the partners that sell it. No prices, we do not know them.
 */

/** `eat`: popular places to eat. Nobody sells those here, so they carry no partner links. */
export type Want = 'stay' | 'do' | 'eat';

export type NearbyAsk = {
  want: Want;
  destination: string;
  place: string;
  /** What the traveler is looking at, when it is one place. */
  name: string;
  placeId: string;
  lat: number | null;
  lng: number | null;
  /** Dates and people for the partner's own search. */
  search: Pick<Search, 'start' | 'end' | 'adults' | 'children' | 'infants'>;
};

export type NearbyCard = {
  placeId: string;
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  rating: number | null;
  ratingCount: number | null;
  mapsUrl: string;
  photoName: string;
  photoBy: string;
  photoByUrl: string;
  /** From what they are looking at. Null when we only know the town. */
  distanceM: number | null;
  bookAt: PartnerLink[];
};

const maxCards = 8;
const minCards = 2;

/** Google's names for kinds of stays, and the words in a name that give one away. */
const stayKinds: [RegExp, string[]][] = [
  [/\b(hostels?|backpackers?|dorms?|pods?)\b/i, ['hostel']],
  [/\bresorts?\b/i, ['resort_hotel']],
  [/\b(guest ?houses?|homestays?|b&b|bed and breakfast|bungalows?|inn)\b/i, ['guest_house', 'bed_and_breakfast', 'inn']],
];

export const anyStay = ['lodging'];
export const thingsToSee = ['tourist_attraction', 'amusement_park', 'water_park', 'aquarium', 'zoo', 'national_park', 'museum', 'historical_landmark'];

export const placesToEat = ['restaurant', 'cafe', 'bakery'];

/** Popular, but nobody sells a ticket or a tour to them. */
export const notBooked = ['market', 'shopping_mall', 'sculpture'];

/** The same kind of stay, or null when the name does not say which. */
export const sameKindOfStay = (name: string) => stayKinds.find(([words]) => words.test(name))?.[1] ?? null;

/** How far to look, in metres: walking distance of a stay, a day out from an activity, a whole town. */
export function reach(want: Want, around: boolean) {
  if (!around) return 15_000;
  return want === 'stay' ? 4_000 : 12_000;
}

export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return Math.round(12_742_000 * Math.asin(Math.sqrt(h)));
}

const plain = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

/** Well liked places other than the one on screen, in Google's order of popularity. */
export function pick(found: PlaceMatch[], ask: NearbyAsk) {
  const self = plain(ask.name);
  // Google calls some malls lodging as well.
  const mall = (row: PlaceMatch) => ask.want === 'stay' && row.types.includes('shopping_mall') && !row.types.some((type) => /hotel|hostel|guest_house|inn$/.test(type));
  const others = found.filter((row) => row.name && row.googlePlaceId !== ask.placeId && plain(row.name) !== self && !mall(row));
  const liked = others.filter((row) => (row.rating ?? 0) >= 4 && (row.ratingCount ?? 0) >= 20);
  return liked.length >= minCards ? liked.slice(0, maxCards) : [];
}

/** Booking.com finds a hotel by its name. Trip.com cannot, so it says it opens the town. */
export function stayLinksFor(name: string, search: Search): PartnerLink[] {
  return [
    ...partnerLink('booking', 'stay', `Search for ${name}`, { ...search, words: name }),
    ...partnerLink('tripcom', 'stay', `All stays in ${search.place || search.destination}`, search),
  ];
}

export function toCard(row: PlaceMatch, ask: NearbyAsk): NearbyCard {
  const from = ask.lat !== null && ask.lng !== null ? { lat: ask.lat, lng: ask.lng } : null;
  const where = { place: ask.place, destination: ask.destination };
  return {
    placeId: row.googlePlaceId,
    name: row.name,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    ratingCount: row.ratingCount,
    mapsUrl: row.mapsUrl,
    photoName: row.photoName,
    photoBy: row.photoBy ?? '',
    photoByUrl: row.photoByUrl ?? '',
    distanceM: from && metresBetween(from, row),
    bookAt: ask.want === 'eat' ? [] : ask.want === 'stay' ? stayLinksFor(row.name, { ...where, ...ask.search }) : activityLinks(row.name, ask.place, ask.destination),
  };
}

/** One of our own suggestions, for when Google does not answer. */
export function ideaCard(title: string, ask: NearbyAsk): NearbyCard {
  return { placeId: '', name: title, address: ask.place, lat: null, lng: null, rating: null, ratingCount: null, mapsUrl: '', photoName: '', photoBy: '', photoByUrl: '', distanceM: null, bookAt: activityLinks(title, ask.place, ask.destination) };
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const count = (value: unknown, min: number, max: number) => (Number.isInteger(value) ? Math.min(max, Math.max(min, value as number)) : undefined);
const degrees = (value: unknown, max: number) => (typeof value === 'number' && Math.abs(value) <= max ? value : null);
const date = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : '');

export function parseNearby(body: unknown): NearbyAsk {
  const row = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const lat = degrees(row.lat, 90);
  const lng = degrees(row.lng, 180);
  const pinned = lat !== null && lng !== null;
  const start = date(row.start);
  const end = date(row.end);
  return {
    want: row.want === 'stay' || row.want === 'eat' ? row.want : 'do',
    destination: text(row.destination, 60),
    place: text(row.place, 80) || text(row.destination, 60),
    name: text(row.name, 120),
    placeId: text(row.placeId, 200),
    lat: pinned ? lat : null,
    lng: pinned ? lng : null,
    search: { ...(start && end > start ? { start, end } : {}), adults: count(row.adults, 1, 16), children: count(row.children, 0, 10), infants: count(row.infants, 0, 10) },
  };
}
