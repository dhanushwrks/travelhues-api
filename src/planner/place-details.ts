import { BadRequestException } from '@nestjs/common';
import type { ItemKind } from './planner.types.js';

/**
 * What a traveler wants to know before going somewhere. Two halves that never mix:
 *
 * - Google's: rating, hours, reviews. Read fresh every time. Their terms let us
 *   keep the place id, not the content, and say nothing about crowds.
 * - Ours: a short guide by the AI from what it knows of the place, not from
 *   Google's reviews. Ours to keep, so it is saved on the plan item.
 */

export const crowdLevels = ['quiet', 'moderate', 'busy', 'very busy'] as const;

export type PlaceGuide = {
  about: string;
  expect: string[];
  crowd: (typeof crowdLevels)[number] | '';
  crowdNote: string;
  /** When to go, in a few words: "Before 9 am". */
  best: string;
  /** How long people stay: "2 to 3 hours". */
  takes: string;
  tips: string[];
};

/** Saved when the AI does not know a place, so it is not asked again. */
export const unknownPlace: PlaceGuide = { about: '', expect: [], crowd: '', crowdNote: '', best: '', takes: '', tips: [] };

export const guideKinds = new Set<ItemKind>(['Sight', 'Activity', 'Food']);

export type GooglePlace = {
  placeId: string;
  name: string;
  address: string;
  rating: number | null;
  ratingCount: number;
  /** 1 (cheap) to 4, or 0 when Google does not say. */
  price: number;
  /** Monday first, "Monday: 9:00 AM – 5:00 PM". */
  hours: string[];
  phone: string;
  website: string;
  mapsUrl: string;
  reviewsUrl: string;
  photos: { name: string; by: string; byUrl: string }[];
  reviews: { by: string; byUrl: string; byPhoto: string; rating: number; when: string; text: string; url: string }[];
};

export type PlaceAsk = { placeId: string; name: string; place: string; destination: string; kind: ItemKind };

const words = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const web = (value: unknown) => {
  const url = words(value, 2000).replace(/^\/\//, 'https://');
  return /^https?:\/\//.test(url) ? url : '';
};
const rows = (value: unknown) => (Array.isArray(value) ? (value as Record<string, any>[]) : []);

export function parsePlaceAsk(body: unknown): PlaceAsk {
  const row = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const placeId = words(row.placeId, 300);
  const name = words(row.name, 160);
  if (!name) throw new BadRequestException('Pick a place first');
  if (placeId && !/^[A-Za-z0-9_-]+$/.test(placeId)) throw new BadRequestException('That place id is not valid');
  const kind = words(row.kind, 20) as ItemKind;
  return { placeId, name, place: words(row.place, 80), destination: words(row.destination, 80), kind: guideKinds.has(kind) || kind === 'Stay' ? kind : 'Sight' };
}

const priceLevels = ['PRICE_LEVEL_INEXPENSIVE', 'PRICE_LEVEL_MODERATE', 'PRICE_LEVEL_EXPENSIVE', 'PRICE_LEVEL_VERY_EXPENSIVE'];

export const placeFields = [
  'id',
  'displayName',
  'formattedAddress',
  'rating',
  'userRatingCount',
  'priceLevel',
  'regularOpeningHours.weekdayDescriptions',
  'internationalPhoneNumber',
  'websiteUri',
  'googleMapsUri',
  'googleMapsLinks.reviewsUri',
  'photos',
  'reviews',
].join(',');

export function toGooglePlace(data: Record<string, any>): GooglePlace {
  return {
    placeId: words(data.id, 300),
    name: words(data.displayName?.text, 200),
    address: words(data.formattedAddress, 300),
    rating: typeof data.rating === 'number' ? data.rating : null,
    ratingCount: typeof data.userRatingCount === 'number' ? data.userRatingCount : 0,
    price: priceLevels.indexOf(data.priceLevel) + 1,
    hours: rows(data.regularOpeningHours?.weekdayDescriptions).map((row) => words(row, 120)).filter(Boolean),
    phone: words(data.internationalPhoneNumber, 40),
    website: web(data.websiteUri),
    mapsUrl: web(data.googleMapsUri),
    reviewsUrl: web(data.googleMapsLinks?.reviewsUri) || web(data.googleMapsUri),
    photos: rows(data.photos)
      .slice(0, 6)
      .map((row) => ({ name: words(row.name, 2000), by: words(row.authorAttributions?.[0]?.displayName, 80), byUrl: web(row.authorAttributions?.[0]?.uri) }))
      .filter((row) => row.name),
    // In Google's order, and none left out for being bad.
    reviews: rows(data.reviews)
      .slice(0, 5)
      .map((row) => ({
        by: words(row.authorAttribution?.displayName, 80),
        byUrl: web(row.authorAttribution?.uri),
        byPhoto: web(row.authorAttribution?.photoUri),
        rating: typeof row.rating === 'number' ? row.rating : 0,
        when: words(row.relativePublishTimeDescription, 40),
        text: words(row.text?.text ?? row.originalText?.text, 1500),
        url: web(row.googleMapsUri),
      }))
      .filter((row) => row.by),
  };
}

const lines = (value: unknown, count: number, max: number) =>
  (Array.isArray(value) ? value : [])
    .map((row) => words(row, max))
    .filter(Boolean)
    .slice(0, count);

/** The AI's answer, checked. Not sure of the place: nothing at all. */
export function toGuide(value: unknown): PlaceGuide {
  const row = (value ?? {}) as Record<string, unknown>;
  const about = words(row.about, 400);
  if (row.known !== true || !about) return unknownPlace;
  const crowd = crowdLevels.find((level) => level === row.crowd) ?? '';
  return { about, expect: lines(row.expect, 4, 140), crowd, crowdNote: words(row.crowdNote, 160), best: words(row.best, 40), takes: words(row.takes, 40), tips: lines(row.tips, 4, 140) };
}
