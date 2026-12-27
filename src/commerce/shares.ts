import type { CreatorShare, SaleKind } from './commerce.types.js';

/** What the first creators were promised: this much, for this long from the day payments open. */
export const founding = { reason: 'founding', shareBps: 9000, months: 12, places: 20 } as const;

/** Trips unlocked before the split was recorded were shown to creators at 80%. */
export const oldTripShareBps = 8000;

/** Everything about the money of one sale. It is kept with the sale and never worked out again. */
export type Split = {
  /** What the store or payment provider takes. */
  paymentFeePaise: number;
  /** The creator's share of what is left after that. */
  shareBps: number;
  /** All that the creator does not get: the payment fee and what Travelhues keeps. */
  feePaise: number;
};

/** The one place where a price is divided. Halves of a paisa go to the creator. */
export function splitSale(pricePaise: number, paymentFeeBps: number, shareBps: number): Split {
  const paymentFeePaise = Math.round((pricePaise * paymentFeeBps) / 10_000);
  const creatorPaise = Math.round(((pricePaise - paymentFeePaise) * shareBps) / 10_000);
  return { paymentFeePaise, shareBps, feePaise: pricePaise - creatorPaise };
}

/** What the creator got for a trip that was unlocked. */
export const tripNetPaise = (row: { pricePaise: number; feePaise?: number | null }) => row.pricePaise - (row.feePaise ?? splitSale(row.pricePaise, 0, oldTripShareBps).feePaise);

/** What a creator keeps of the full price, in percent. For showing an amount while they pick a price. */
export const keepPercent = (paymentFeeBps: number, shareBps: number) => ((10_000 - paymentFeeBps) * shareBps) / 1_000_000;

/** The same day and time some months later, or the last day of a shorter month. */
export function addMonths(at: string, months: number) {
  const date = new Date(at);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + months);
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date.toISOString();
}

/**
 * When a share runs. A share counted in months has no start of its own: it
 * applies at once, and its months count from the day payments open, so
 * `endsAt` is null until that day is known.
 */
export function shareWindow(row: CreatorShare, paymentsOpenedAt: string | null) {
  const promised = row.months ? (paymentsOpenedAt ? addMonths(paymentsOpenedAt, row.months) : null) : row.endsAt;
  const endsAt = row.endedAt && (!promised || row.endedAt < promised) ? row.endedAt : promised;
  return { startsAt: row.months ? paymentsOpenedAt : row.startsAt, endsAt };
}

export type ShareState = 'waiting' | 'active' | 'over';

/** `waiting`: its start is still to come. */
export function shareState(row: CreatorShare, paymentsOpenedAt: string | null, now: Date): ShareState {
  const at = now.toISOString();
  const { startsAt, endsAt } = shareWindow(row, paymentsOpenedAt);
  if (endsAt && endsAt <= at) return 'over';
  return !row.months && startsAt && startsAt > at ? 'waiting' : 'active';
}

/** The share that counts now. None: the standard one. */
export function shareAt(rows: CreatorShare[], paymentsOpenedAt: string | null, now: Date) {
  return rows.filter((row) => shareState(row, paymentsOpenedAt, now) === 'active').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/** A founding place stays taken when its months are over. Only an admin who ends the share frees it. */
export const holdsPlace = (row: CreatorShare, now: Date) => row.reason === founding.reason && (!row.endedAt || row.endedAt > now.toISOString());

export const saleKinds = ['content', 'trip', 'dm', 'call', 'custom_plan', 'plan_review'] as const satisfies readonly SaleKind[];
