import type { Listing } from './listings.types.js';

const EARTH_KM = 6371;

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type RankedListing = { listing: Listing; distanceKm: number };

/**
 * Closest first, with a small pull for shared tags and editorial priority so
 * that a slightly farther but more similar listing can beat a bland close one.
 */
export function rankNearby(
  listings: Listing[],
  origin: { lat: number; lng: number; tags: string[] },
  radiusKm: number,
  limit: number,
): RankedListing[] {
  const wanted = new Set(origin.tags.map(normalizeTag).filter(Boolean));
  return listings
    .map((listing) => ({
      listing,
      distanceKm: distanceKm(origin.lat, origin.lng, listing.lat, listing.lng),
    }))
    .filter((item) => item.distanceKm <= radiusKm)
    .map((item) => {
      const shared = item.listing.tags.filter((tag) => wanted.has(normalizeTag(tag))).length;
      const score = item.distanceKm - Math.min(shared, 3) * 1.5 - item.listing.priority / 20;
      return { ...item, score };
    })
    .sort((left, right) => left.score - right.score || left.distanceKm - right.distanceKm)
    .slice(0, limit)
    .map(({ listing, distanceKm: km }) => ({ listing, distanceKm: km }));
}

function normalizeTag(tag: string) {
  return tag.trim().toLowerCase();
}
