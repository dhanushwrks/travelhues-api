import type { PartnerKey, Vertical } from './partner-links.js';

/** One tap on a partner link. Only `ref` ever leaves our database. */
export type PartnerClick = {
  id: string;
  /** Random. Sent to the partner as the sub id, and comes back with a commission. */
  ref: string;
  partner: PartnerKey;
  vertical: Vertical;
  /** The screen it was tapped on. */
  surface: string;
  userId: string | null;
  planId: string | null;
  itemId: string;
  /** Whose trip it was planned from. Works out who shares the commission later. */
  creatorId: string | null;
  destination: string;
  place: string;
  affiliate: boolean;
  createdAt: string;
};

export const commissionStates = ['pending', 'confirmed', 'cancelled'] as const;
export type CommissionState = (typeof commissionStates)[number];

/** One booking a partner reported. Amounts stay in the partner's currency. */
export type PartnerCommission = {
  id: string;
  partner: PartnerKey;
  bookingRef: string;
  /** Empty when the partner's report has none. */
  clickRef: string;
  creatorId: string | null;
  status: CommissionState;
  /** In the currency's smallest unit (paise, cents). */
  amountMinor: number;
  currency: string;
  /** YYYY-MM-DD, or '' when unknown. */
  bookedOn: string;
  createdAt: string;
  updatedAt: string;
};

export type ClickCount = { day: string; partner: PartnerKey; vertical: Vertical; surface: string; affiliate: boolean; clicks: number };
