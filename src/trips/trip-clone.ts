import { randomUUID } from 'node:crypto';
import type { Block, Day, Itinerary, Reservation, Spot, Story } from '../content/content.types.js';
import type { ReservationKind, TripReservation } from './trips.types.js';

type Suggestion = Omit<TripReservation, 'id' | 'storySlug' | 'createdBy' | 'createdAt' | 'updatedAt'>;

/**
 * Copies a creator itinerary into a private trip: new spot ids, days remapped,
 * paid flags removed, and the creator's booking ideas turned into to-book tasks.
 */
export function cloneItinerary(
  source: Story,
  itinerary: Itinerary,
  options: { days: number; startDate: string },
): { spots: Spot[]; itinerary: Itinerary; suggestions: Suggestion[] } {
  const idMap = new Map<string, string>();
  const spots: Spot[] = [];
  for (const day of itinerary.days) {
    for (const block of day.blocks) {
      if (block.kind !== 'spot' || idMap.has(block.spotId)) continue;
      const spot = source.spots.find((item) => item.id === block.spotId && !item.deletedAt);
      if (!spot) continue;
      const id = `copy-${randomUUID().slice(0, 8)}`;
      idMap.set(spot.id, id);
      spots.push({
        ...structuredClone(spot),
        id,
        purchaseOnly: false,
        locked: false,
        archived: false,
        deletedAt: null,
      });
    }
  }

  const days: Day[] = itinerary.days.slice(0, options.days).map((day) => ({
    title: day.title,
    ...(day.brief?.trim() ? { brief: day.brief.trim() } : {}),
    blocks: day.blocks.flatMap((block): Block[] => {
      if (block.kind === 'note') return [structuredClone(block)];
      const spotId = idMap.get(block.spotId);
      if (!spotId) return [];
      return [{ ...structuredClone(block), spotId }];
    }),
  }));
  while (days.length < options.days) {
    days.push({ title: `Day ${days.length + 1}`, blocks: [] });
  }

  return {
    spots,
    itinerary: {
      slug: itinerary.slug,
      title: itinerary.title,
      summary: itinerary.summary,
      coverUrl: itinerary.coverUrl,
      days,
      reservations: [],
      archived: false,
      purchaseOnly: false,
      priceInr: 99,
      locked: false,
    },
    suggestions: (itinerary.reservations ?? []).flatMap((item) =>
      suggestion(item, source.creator.displayName || source.creator.username, options.startDate),
    ),
  };
}

function suggestion(item: Reservation, creatorName: string, startDate: string): Suggestion[] {
  const title = item.title?.trim();
  if (!title) return [];
  const kind = kindOf(item.type);
  const startAt = startDate ? shift(startDate, Math.max(0, (item.fromDay || 1) - 1)) : '';
  const endAt = startDate ? shift(startDate, Math.max(0, (item.toDay || item.fromDay || 1) - 1)) : '';
  const note = [`Suggested from ${creatorName}'s plan.`, item.notes?.trim() ?? ''].filter(Boolean).join(' ');
  return [
    {
      kind,
      title,
      provider: item.airline?.trim() || '',
      confirmationCode: item.flightNumber?.trim() || '',
      startAt,
      endAt: endAt && startAt && endAt < startAt ? startAt : endAt,
      fromPlace: kind === 'flight' ? item.fromPlace?.trim() || '' : '',
      toPlace: kind === 'flight' ? item.toPlace?.trim() || '' : '',
      location: kind === 'flight' ? '' : '',
      costPaise: typeof item.estCostThb === 'number' && item.estCostThb > 0 ? Math.round(item.estCostThb * 100) : null,
      notes: note.slice(0, 1000),
      direction: '',
      status: 'to_book',
      source: 'suggested',
      details: {
        ...(item.rentalKind ? { rentalKind: item.rentalKind, driveType: 'rental' } : {}),
        ...(item.link ? { link: item.link } : {}),
        suggested: true,
      },
    },
  ];
}

function kindOf(type: Reservation['type']): ReservationKind {
  if (type === 'stay') return 'stay';
  if (type === 'flight') return 'flight';
  if (type === 'rental') return 'drive';
  return 'event';
}

function shift(day: string, extra: number) {
  const parsed = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  parsed.setUTCDate(parsed.getUTCDate() + extra);
  return parsed.toISOString().slice(0, 10);
}
