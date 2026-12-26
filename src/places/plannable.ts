import { guidePlaces, islands, lands, type GuidePlace } from '../month-guides/places.js';
import { areaNamed, areas } from '../planner/planner.areas.js';
import { slug } from './place-content.js';

/**
 * Every place of a country someone can pick for a trip, by the id of its page.
 * The guides know most of them; the rest has a page from what we know of the
 * area. Bali and Lombok are here as whole islands.
 */
export const plannable = new Map<string, GuidePlace>([
  ...Object.entries(areas)
    .filter(([land]) => land !== 'Bali')
    .flatMap(([land, rows]) => rows.map((row): [string, GuidePlace] => [slug(row.name), { land, name: row.name, page: '', lat: row.lat, lng: row.lng, beach: false, towns: [] }])),
  ...[...guidePlaces, ...islands].map((row): [string, GuidePlace] => [slug(row.name), row]),
]);

export type PageLink = { id: string; name: string; kind: 'place' | 'country' };

/** The island a place is part of, when that has the full page. */
export const islandOf = (place: string) => {
  const island = islands.find((row) => row.parts.includes(place));
  return island ? { id: slug(island.name), name: island.name } : null;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What to read about a place of a trip: its page, that of its island, or that of its country. Null: we have none. */
export function pageOf(place: string, country: string): PageLink | null {
  const name = areaNamed(place, country)?.name ?? islands.find((row) => same(row.name, place) && (same(row.land, country) || same(row.name, country)))?.name;
  if (name) return { kind: 'place', ...(islandOf(name) ?? { id: slug(name), name }) };
  // Kerala and Andaman are states, not countries.
  const land = lands.find((row) => same(row.name, country) && row.page !== 'India');
  return land ? { kind: 'country', id: slug(land.name), name: land.name } : null;
}
