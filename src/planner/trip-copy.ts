import { randomUUID } from 'node:crypto';
import { rideAirport } from './airport-ride.js';
import { isLeg, isTicket, leavesInTheNight } from './getting-there.js';
import type { ItemDetails, PlanItem } from './planner.types.js';

export type CopyInput = {
  planId: string;
  ownerId: string;
  /** The last day of the trip. A day after it was only for getting home. */
  last: number;
  /** A trip inside India: then a train or a bus can be the way there too. */
  india: boolean;
  /** Left out on the way, so nobody needs them again. */
  skipped: ReadonlySet<string>;
  now: string;
};

/** What of a flight, stay or place is still true for somebody else, on other dates. */
function detailsFor({ nights, checkOut, back, from, to, carrier, arrive, arriveDay, photos, bookUrl, by, guide }: ItemDetails): ItemDetails {
  return JSON.parse(JSON.stringify({ nights, checkOut, back, from, to, carrier, arrive, arriveDay, photos, bookUrl, by, guide })) as ItemDetails;
}

/**
 * The days of a trip for a new one: places, stays, rides and notes in the same
 * order. Left out: the way from home and back, which everybody has their own,
 * and all that belongs to the bookings: codes, prices, tickets, ticket links
 * and what was written on them.
 */
export function copyItems(items: PlanItem[], { planId, ownerId, last, india, skipped, now }: CopyInput): PlanItem[] {
  // A flight after midnight: they went to the airport on the evening before.
  const early = items.some((row) => row.day === last && leavesInTheNight(row)) ? last - 1 : last;
  const fromHome = (row: PlanItem) => isLeg(row) || (row.day >= early && !!rideAirport(row)) || ((row.day === 1 || row.day === last) && (isTicket({ ...row, source: 'search' }, india) || !!rideAirport(row)));
  const count = new Map<number, number>();
  return items
    .filter((row) => row.day <= last && !skipped.has(row.id) && !fromHome(row))
    .map((row) => {
      const position = count.get(row.day) ?? 0;
      count.set(row.day, position + 1);
      const ticket = row.kind === 'Stay' || row.kind === 'Flight' || row.kind === 'Train' || row.kind === 'Ferry' || (row.kind === 'Activity' && row.booking !== 'none');
      return {
        ...row,
        id: randomUUID(),
        planId,
        position,
        pricePaise: 0,
        booking: ticket ? ('to_book' as const) : ('none' as const),
        partner: '',
        confirmation: '',
        note: '',
        // Only a creator's stay is tied to its place on the route.
        ref: row.ref.startsWith('stay-') ? row.ref : '',
        details: detailsFor(row.details ?? {}),
        addedBy: ownerId,
        createdAt: now,
      };
    });
}
