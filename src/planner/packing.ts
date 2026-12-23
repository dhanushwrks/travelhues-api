import { BadRequestException } from '@nestjs/common';

/** Where an item is listed. `Other` when the traveller did not say. */
export const packingGroups = ['Documents', 'Clothes', 'Toiletries', 'Electronics', 'Health', 'Kids', 'Other'] as const;
export type PackingGroup = (typeof packingGroups)[number];
export type PackingLine = { title: string; group: PackingGroup };

export const maxPackingItems = 150;
export const packingKey = (title: string) => title.trim().toLowerCase().replace(/\s+/g, ' ');

function parseTitle(value: unknown) {
  const title = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!title) throw new BadRequestException('Say what to pack');
  if (title.length > 60) throw new BadRequestException('Keep it to 60 characters');
  return title;
}

function parseGroup(value: unknown): PackingGroup {
  if (value === undefined || value === '') return 'Other';
  const group = packingGroups.find((row) => row === value);
  if (!group) throw new BadRequestException('Pick one of the groups');
  return group;
}

/** One or more things to add. `packed` brings back something that was removed. */
export function parsePackingItems(body: unknown): (PackingLine & { packed: boolean })[] {
  const rows = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > maxPackingItems) throw new BadRequestException('Say what to pack');
  return rows.map((row: Record<string, unknown> | null) => ({ title: parseTitle(row?.title), group: parseGroup(row?.group), packed: row?.packed === true }));
}

export function parsePackingPatch(body: unknown): Partial<PackingLine & { packed: boolean }> {
  const row = (body ?? {}) as Record<string, unknown>;
  const patch = {
    ...(row.title !== undefined ? { title: parseTitle(row.title) } : {}),
    ...(row.group !== undefined ? { group: parseGroup(row.group) } : {}),
    ...(typeof row.packed === 'boolean' ? { packed: row.packed } : {}),
  };
  if (Object.keys(patch).length === 0) throw new BadRequestException('Nothing to change');
  return patch;
}

export type PackingTrip = { country: string; days: number; /** 1 to 12. */ month: number; infants: number; children: number; interests: string[] };

/** Cold at least at night from November to March. */
const cold = new Set(['NP', 'BT', 'KZ', 'JP', 'KR']);
const beach = new Set(['TH', 'ID', 'MY', 'MV', 'MU', 'PH', 'FJ']);
const temples = new Set(['TH', 'ID', 'MY', 'NP', 'BT', 'JP']);

/** A starting point worked out from the trip. People change it into their own list. */
/** One list for a trip to several countries: whatever any of them needs. */
export function packingFor(countries: string[], trip: Omit<PackingTrip, 'country'>): PackingLine[] {
  const lists = countries.map((country) => packingIdeas({ ...trip, country }));
  // A home stop asks for a photo ID, a stop abroad for a passport: the passport does for both.
  const seen = new Set<string>();
  const rows = lists.flat().filter((row) => !seen.has(row.title) && seen.add(row.title));
  const abroad = countries.some((country) => country !== 'IN');
  const strict = rows.some((row) => row.title === 'Passport');
  return packingGroups.flatMap((group) => rows.filter((row) => row.group === group && !(abroad && row.title === 'Photo ID') && !(strict && row.title === 'Passport or original voter ID')));
}

export function packingIdeas(trip: PackingTrip): PackingLine[] {
  const home = trip.country === 'IN';
  const winter = trip.month >= 11 || trip.month <= 3;
  // Nobody carries three weeks of shirts: a wash is due after a week.
  const sets = Math.min(Math.max(trip.days, 1), 7);
  const list: [PackingGroup, string | false][] = [
    ['Documents', home ? 'Photo ID' : trip.country === 'NP' || trip.country === 'BT' ? 'Passport or original voter ID' : 'Passport'],
    ['Documents', 'Tickets and hotel bookings'],
    ['Documents', 'Cards and some cash'],
    ['Documents', !home && 'Travel insurance copy'],
    ['Clothes', `Tops (${sets})`],
    ['Clothes', `Trousers or shorts (${Math.ceil(sets / 2)})`],
    ['Clothes', `Underwear and socks (${sets + 1})`],
    ['Clothes', 'Sleepwear'],
    ['Clothes', 'Walking shoes'],
    ['Clothes', 'Sandals'],
    ['Clothes', 'Light rain jacket'],
    ['Clothes', (beach.has(trip.country) || trip.interests.includes('Beaches')) && 'Swimwear'],
    ['Clothes', temples.has(trip.country) && 'Clothes that cover shoulders and knees'],
    ['Clothes', cold.has(trip.country) && winter && 'Warm jacket, gloves and cap'],
    ['Toiletries', 'Toothbrush and toothpaste'],
    ['Toiletries', 'Sunscreen'],
    ['Toiletries', 'Soap, shampoo and deodorant'],
    ['Electronics', 'Phone charger'],
    ['Electronics', 'Power bank, in the cabin bag'],
    ['Electronics', 'Earphones'],
    ['Electronics', !home && 'Plug adapter'],
    ['Health', 'My medicines and prescription'],
    ['Health', 'Small first-aid kit'],
    ['Health', 'Insect repellent'],
    ['Kids', trip.infants > 0 && 'Nappies, wipes and baby food'],
    ['Kids', trip.children + trip.infants > 0 && 'Snacks and a favourite toy'],
    ['Kids', trip.children + trip.infants > 0 && 'Spare clothes in the cabin bag'],
  ];
  return list.flatMap(([group, title]) => (title ? [{ group, title }] : []));
}
