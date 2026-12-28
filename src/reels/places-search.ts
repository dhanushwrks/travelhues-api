import { Injectable } from '@nestjs/common';
import { GoogleMapsClient } from '../maps/google-maps.client.js';
import type { PlaceMatch } from './reels.types.js';

const FIELDS = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.types',
  'places.addressComponents',
  'places.rating',
  'places.userRatingCount',
  'places.googleMapsUri',
  'places.photos',
].join(',');

type Center = { lat: number; lng: number };

/** Google Places (New) text search for places mentioned in reels, with a small in-memory cache. */
@Injectable()
export class PlacesSearch {
  private cache = new Map<string, { at: number; results: PlaceMatch[] }>();
  calls = 0;

  constructor(private readonly maps: GoogleMapsClient) {}

  /** Geocodes the reel's destination once, to bias the place searches. */
  async center(destination: string, country: string): Promise<Center | null> {
    if (!destination) return null;
    const [first] = await this.search(`${destination}${country ? `, ${country}` : ''}`, country, null, 1);
    return first ? { lat: first.lat, lng: first.lng } : null;
  }

  async search(query: string, country: string, near: Center | null, max = 3, only: { includedType?: string; strictTypeFiltering?: boolean } = {}): Promise<PlaceMatch[]> {
    const key = `${query.toLowerCase()}|${country}|${near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : ''}|${max}|${only.includedType ?? ''}`;
    return this.ask(key, 'searchText', {
      ...only,
      textQuery: query,
      languageCode: 'en',
      maxResultCount: max,
      ...(country ? { regionCode: country } : {}),
      ...(near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 50_000 } } } : {}),
    });
  }

  /** Places to sleep by name, also half a name: "Lotte" finds the hotel, not the supermarket. */
  async stays(query: string, country: string, near: Center | null, max = 8): Promise<PlaceMatch[]> {
    const only = { includedType: 'lodging', strictTypeFiltering: true };
    const found = await this.search(query, country, near, max, only);
    return found.length || /\bhotel\b/i.test(query) ? found : this.search(`${query} hotel`, country, near, max, only);
  }

  /** Places to eat by name or by dish: "pad thai" finds who cooks it. */
  async food(query: string, country: string, near: Center | null, max = 8): Promise<PlaceMatch[]> {
    const found = await this.search(query, country, near, max, { includedType: 'restaurant', strictTypeFiltering: true });
    // A cafe, a bakery or a food court is no restaurant to Google.
    return found.length > 2 ? found : [...found, ...(await this.search(`${query} food`, country, near, max)).filter((row) => row.types.some((type) => /restaurant|cafe|bakery|food|meal|coffee|dessert/.test(type)) && !found.some((other) => other.googlePlaceId === row.googlePlaceId))].slice(0, max);
  }

  /** The most popular places of these kinds around a point. */
  async nearby(types: string[], center: Center, radius: number, not: string[] = [], max = 20): Promise<PlaceMatch[]> {
    // About a kilometre, so everyone looking at the same spot shares one answer.
    const at = { lat: Number(center.lat.toFixed(2)), lng: Number(center.lng.toFixed(2)) };
    return this.ask(`nearby|${types.join()}|${not.join()}|${at.lat},${at.lng}|${radius}|${max}`, 'searchNearby', {
      includedTypes: types,
      ...(not.length ? { excludedTypes: not } : {}),
      languageCode: 'en',
      maxResultCount: max,
      rankPreference: 'POPULARITY',
      locationRestriction: { circle: { center: { latitude: at.lat, longitude: at.lng }, radius } },
    });
  }

  /** One place, for the page about it. Not kept: only its id may be stored. */
  details(placeId: string, fields: string) {
    this.calls += 1;
    return this.maps.request(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=en`, fields);
  }

  private async ask(key: string, method: 'searchText' | 'searchNearby', body: unknown): Promise<PlaceMatch[]> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < 24 * 60 * 60 * 1000) return hit.results;
    this.calls += 1;
    const data = await this.maps.request(`https://places.googleapis.com/v1/places:${method}`, FIELDS, body);
    const results = (Array.isArray(data.places) ? data.places : []).map(toMatch).filter((item): item is PlaceMatch => item !== null);
    if (this.cache.size > 5000) this.cache.clear();
    this.cache.set(key, { at: Date.now(), results });
    return results;
  }
}

type Component = { shortText?: string; longText?: string; types?: string[] };

function toMatch(value: unknown): PlaceMatch | null {
  const place = (value ?? {}) as Record<string, any>;
  const lat = place.location?.latitude;
  const lng = place.location?.longitude;
  if (typeof place.id !== 'string' || typeof lat !== 'number' || typeof lng !== 'number') return null;
  const components = (Array.isArray(place.addressComponents) ? place.addressComponents : []) as Component[];
  const pick = (...types: string[]) => components.find((item) => types.some((type) => item.types?.includes(type)));
  return {
    googlePlaceId: place.id,
    name: place.displayName?.text ?? '',
    address: place.formattedAddress ?? '',
    city: pick('locality', 'postal_town', 'administrative_area_level_2', 'administrative_area_level_1')?.longText ?? '',
    country: (pick('country')?.shortText ?? '').toUpperCase(),
    lat,
    lng,
    rating: typeof place.rating === 'number' ? place.rating : null,
    ratingCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : null,
    mapsUrl: place.googleMapsUri ?? '',
    photoName: Array.isArray(place.photos) && typeof place.photos[0]?.name === 'string' ? place.photos[0].name : '',
    photoBy: String(place.photos?.[0]?.authorAttributions?.[0]?.displayName ?? ''),
    photoByUrl: String(place.photos?.[0]?.authorAttributions?.[0]?.uri ?? '').replace(/^\/\//, 'https://'),
    types: Array.isArray(place.types) ? place.types : [],
  };
}

/** Places everyone calls one thing and Google lists under another. */
const officialNames: [RegExp, string][] = [[/\bwat pho\b/i, 'Wat Phra Chetuphon']];

/** The name to look a place up by, and to check the answer against. */
export const officialName = (name: string) => officialNames.find(([said]) => said.test(name))?.[1] ?? name;

/** Lower case without accents: "Hoàn Kiếm" and "Đồng Xuân" are typed "Hoan Kiem" and "Dong Xuan". */
export const plainLetters = (text: string) => text.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').replace(/đ/g, 'd').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/ı/g, 'i');

/**
 * Words that say what a place is, in the language people there use: Google lists
 * "Pura Luhur Uluwatu" as "Uluwatu Temple" and "Pantai Kuta" as "Kuta Beach".
 */
const sameWord: Record<string, string> = { pura: 'temple', candi: 'temple', wat: 'temple', pantai: 'beach', hat: 'beach', haad: 'beach', danau: 'lake', danu: 'lake', gunung: 'mount', ko: 'island', koh: 'island', pulau: 'island' };
/** A title of respect some temples carry and Google leaves out. */
const titles = new Set(['luhur']);

/** True when Google's top result is clearly the place the reel meant. */
export function confidentMatch(mentioned: string, match: PlaceMatch, country: string) {
  if (country && match.country && match.country !== country) return false;
  const words = (text: string) =>
    new Set(
      plainLetters(text)
        .replace(/[^a-z0-9 ]+/g, ' ')
        .split(/\s+/)
        .filter((word) => word.length > 1 && !['the', 'of', 'and'].includes(word) && !titles.has(word))
        .map((word) => sameWord[word] ?? word),
    );
  const said = words(mentioned);
  const found = words(match.name);
  if (!said.size || !found.size) return mentioned.trim().toLowerCase() === match.name.trim().toLowerCase();
  let shared = 0;
  for (const word of said) if (found.has(word)) shared += 1;
  return shared / said.size >= 0.6;
}
