import { BadRequestException } from '@nestjs/common';
import { partnerKeys, partners, tourPath, type PartnerKey, type Search, type Vertical } from './partner-links.js';
import { commissionStates, type CommissionState } from './partners.types.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Send the details as an object');
  return value as Record<string, unknown>;
}

// Control characters would end up in the partner's address.
const short = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, max) : '');
const airport = (value: unknown) => (typeof value === 'string' && /^[A-Za-z]{3}$/.test(value) ? value.toUpperCase() : undefined);
const count = (value: unknown, max: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : undefined;
};

export function realDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : undefined;
}

export function parsePartner(value: unknown): PartnerKey {
  if (!partnerKeys.includes(value as PartnerKey)) throw new BadRequestException('That partner is not one we work with');
  return value as PartnerKey;
}

/** Used for the app's POST body and for the query of a website link. Anything odd in the search is left out. */
export function parseOpen(input: unknown) {
  const row = record(input);
  const partner = parsePartner(row.partner);
  const offered = partners[partner].verticals;
  const vertical = (row.vertical === undefined ? offered[0] : row.vertical) as Vertical;
  if (!offered.includes(vertical)) throw new BadRequestException(`${partners[partner].name} does not sell that`);
  const start = realDate(row.start);
  const end = realDate(row.end);
  const search: Search = {
    words: short(row.words, 120) || undefined,
    place: short(row.place, 80) || undefined,
    destination: short(row.destination, 80) || undefined,
    from: airport(row.from),
    to: airport(row.to),
    start,
    end: start && end && end > start ? end : undefined,
    month: typeof row.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) ? row.month : undefined,
    adults: count(row.adults, 12),
    children: count(row.children, 11),
    infants: count(row.infants, 11),
    business: row.business === true || row.business === 'true' || undefined,
    product: partner === 'viator' && typeof row.product === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(row.product) ? row.product : undefined,
    tour: typeof row.tour === 'string' ? tourPath(partner, row.tour.slice(0, 200)) || undefined : undefined,
  };
  return {
    partner,
    vertical,
    search,
    surface: short(row.surface, 40) || 'unknown',
    planId: typeof row.tripId === 'string' && uuid.test(row.tripId) ? row.tripId : null,
    itemId: typeof row.itemId === 'string' && uuid.test(row.itemId) ? row.itemId : '',
  };
}

export type CommissionInput = { bookingRef: string; clickRef: string; status: CommissionState; amountMinor: number; currency: string; bookedOn: string };

/** Currencies with no smaller unit; everything a partner pays us in otherwise has two decimals. */
const whole = new Set(['JPY', 'KRW', 'VND']);

/** One row of a partner's report. Throws a plain sentence for the desk to show next to it. */
export function parseCommission(input: unknown): CommissionInput {
  const row = record(input);
  const bookingRef = short(String(row.bookingRef ?? ''), 120);
  if (!bookingRef) throw new BadRequestException('The booking number is missing');
  const status = short(row.status, 20).toLowerCase() as CommissionState;
  if (!commissionStates.includes(status)) throw new BadRequestException('Status must be pending, confirmed or cancelled');
  const amount = typeof row.amount === 'string' && row.amount.trim() === '' ? NaN : Number(row.amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) throw new BadRequestException('The commission must be a number, 0 or more');
  const currency = short(row.currency, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('The currency must be three letters, such as INR');
  const bookedOn = short(row.bookedOn, 10);
  if (bookedOn && !realDate(bookedOn)) throw new BadRequestException('The booking date must look like 2027-03-09');
  return { bookingRef, clickRef: short(row.clickRef, 80), status, amountMinor: Math.round(amount * (whole.has(currency) ? 1 : 100)), currency, bookedOn };
}

export const majorUnits = (minor: number, currency: string) => (whole.has(currency) ? minor : minor / 100);

export function parseImport(input: unknown) {
  const body = record(input);
  if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > 1000) throw new BadRequestException('Send 1 to 1,000 rows at a time');
  return { partner: parsePartner(body.partner), rows: body.rows as unknown[] };
}
