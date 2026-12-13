import { BadRequestException } from '@nestjs/common';
import type { SpotCatalogItem } from '../content/spot-catalog.js';

/**
 * Turns a reviewed reel_extraction/1.1 draft into the bodies the existing
 * story routes accept: one story, a spot per resolved place, and one
 * itinerary that follows the draft's days. Places without a resolved
 * location are skipped (a spot needs coordinates).
 */

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export const DEFAULT_ITINERARY_COVER =
  'https://images.unsplash.com/photo-1488646953014-85cb44e25828?auto=format&fit=crop&w=1200&q=80';

export function slugify(value: string, fallback = 'item') {
  const slug = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || fallback;
}

export type DraftStoryPlan = {
  story: { slug: string; title: string; summary: string; destination: { name: string; country: string; lat: number; lng: number } };
  spots: Rec[];
  itinerary: { slug: string; title: string; summary: string; coverUrl: string; days: { title: string; brief?: string; blocks: Rec[] }[] };
};

function placeName(place: Rec) {
  const name = rec(place.name);
  return str(name.normalized) || str(name.as_said) || str(place.name);
}

function placeLocation(place: Rec) {
  const location = rec(rec(place.resolution).location);
  const lat = num(location.lat);
  const lng = num(location.lng);
  return lat === null || lng === null ? null : { lat, lng };
}

export function planStoryFromDraft(
  draft: unknown,
  options: { storySlug: string; title?: string; keepPlaceIds?: string[]; catalog: SpotCatalogItem[] },
): DraftStoryPlan {
  const d = rec(draft);
  const destination = rec(d.destination);
  const country = str(destination.country_code).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new BadRequestException('The draft has no country. Edit the draft before building a story.');
  const keep = options.keepPlaceIds ? new Set(options.keepPlaceIds) : null;
  const catalogSlugs = new Set(options.catalog.map((item) => item.slug));
  const fallbackType = catalogSlugs.has('sightseeing') ? 'sightseeing' : options.catalog[0]?.slug;
  if (!fallbackType) throw new BadRequestException('No spot categories are set up');

  // place id in the draft → spot id on the story
  const spotFor = new Map<string, string>();
  const spots: Rec[] = [];
  const used = new Set<string>();
  for (const raw of list(d.places)) {
    const place = rec(raw);
    const id = str(place.id);
    const name = placeName(place);
    const location = placeLocation(place);
    if (!id || !name || !location || (keep && !keep.has(id))) continue;
    let spotId = slugify(name, 'spot');
    for (let n = 2; used.has(spotId); n++) spotId = `${slugify(name, 'spot')}-${n}`;
    used.add(spotId);
    spotFor.set(id, spotId);
    const quote = str(rec(list(place.evidence)[0]).quote);
    const category = str(place.category);
    spots.push({
      id: spotId,
      type: catalogSlugs.has(category) ? category : fallbackType,
      title: name,
      description: quote || `From the reel: ${name}.`,
      images: [],
      lat: location.lat,
      lng: location.lng,
      address: str(rec(place.resolution).formatted_address) || str(place.area_hint) || str(destination.name) || name,
      avgMinutes: 60,
      avgCostThb: 0,
      tags: [],
    });
  }
  if (spots.length === 0) throw new BadRequestException('No place in this draft has a location yet');

  const centre = rec(rec(destination.resolution).location);
  const lat = num(centre.lat) ?? spots.reduce((sum, spot) => sum + (spot.lat as number), 0) / spots.length;
  const lng = num(centre.lng) ?? spots.reduce((sum, spot) => sum + (spot.lng as number), 0) / spots.length;

  const itinerary = rec(d.itinerary);
  const days: DraftStoryPlan['itinerary']['days'] = [];
  for (const [index, rawDay] of list(itinerary.days).entries()) {
    const day = rec(rawDay);
    const blocks: Rec[] = [];
    for (const rawBlock of list(day.blocks)) {
      const block = rec(rawBlock);
      const spotId = spotFor.get(str(block.place_id));
      const note = str(block.note) || str(block.time_hint);
      if (spotId) blocks.push({ kind: 'spot', spotId, body: note || str(block.time_of_day) || 'Stop' });
      else if (note) blocks.push({ kind: 'note', body: note });
    }
    if (blocks.length === 0) continue;
    const brief = str(day.summary);
    days.push({ title: str(day.title) || `Day ${index + 1}`, ...(brief ? { brief } : {}), blocks });
  }
  if (days.length === 0) {
    // No day plan in the draft: group spots by the day the reel put them on.
    const byDay = new Map<number, Rec[]>();
    for (const raw of list(d.places)) {
      const place = rec(raw);
      const spotId = spotFor.get(str(place.id));
      if (!spotId) continue;
      const n = num(place.day) ?? 1;
      byDay.set(n, [...(byDay.get(n) ?? []), { kind: 'spot', spotId, body: str(place.area_hint) || 'Stop' }]);
    }
    for (const n of [...byDay.keys()].sort((a, b) => a - b)) days.push({ title: `Day ${days.length + 1}`, blocks: byDay.get(n)! });
  }

  const title = options.title?.trim() || str(d.title) || `${str(destination.name) || country} from my reels`;
  const summary = days.map((day) => day.brief).filter(Boolean).join(' ').slice(0, 400) || `${spots.length} places from my reels.`;
  return {
    story: {
      slug: options.storySlug,
      title,
      summary,
      destination: { name: str(destination.name) || country, country, lat, lng },
    },
    spots,
    itinerary: { slug: 'from-reels', title, summary, coverUrl: DEFAULT_ITINERARY_COVER, days },
  };
}
