import { BadRequestException } from '@nestjs/common';
import { passportState, type EntryRule, type PassportState } from './entry-rules.js';
import { isCountryCode } from '../people/countries.js';
import type { Traveler, Visa } from './planner.types.js';

/** Small rules behind the before-you-go list: links people save, who is travelling, and their passports. */

export const maxTravelers = 20;
const maxVisas = 20;

type Body = Record<string, unknown> | null;

/** A link to a ticket or a policy. Https only, and shown with its site so people see where it goes. */
export function parseSavedLink(body: unknown) {
  const input = body as Body;
  let text = typeof input?.url === 'string' ? input.url.trim() : '';
  if (text && !/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) throw new BadRequestException('Paste a link that starts with https://');
  if (url.href.length > 1000) throw new BadRequestException('That link is too long');
  const label = typeof input?.label === 'string' ? input.label.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  return { url: url.href, label: label || url.hostname.replace(/^www\./, '').slice(0, 80) };
}

/** `{ done }` ticks a line, `{ choice }` settles it one way; an empty choice opens it again. */
export function parseCheck(body: unknown, rule: Pick<EntryRule, 'choices'>): { done: boolean; choice: string } {
  const input = body as Body;
  if (typeof input?.choice === 'string') {
    if (input.choice && !rule.choices?.some((row) => row.key === input.choice)) throw new BadRequestException('Pick one of the choices');
    return { done: !!input.choice, choice: input.choice };
  }
  if (typeof input?.done !== 'boolean') throw new BadRequestException('Done must be true or false');
  return { done: input.done, choice: '' };
}

const realDate = (date: unknown): date is string =>
  typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date && date >= '2000-01-01' && date <= '2100-01-01';

function parseVisa(value: unknown): Visa {
  const input = value as Body;
  const country = typeof input?.country === 'string' ? input.country.trim().toUpperCase() : '';
  if (country !== 'EU' && !isCountryCode(country)) throw new BadRequestException('Pick the country of the visa');
  if (input?.entries !== 'single' && input?.entries !== 'multiple') throw new BadRequestException('Say if the visa is for one entry or many');
  if (!realDate(input.validUntil)) throw new BadRequestException('Pick the last day on the visa');
  const from = input.validFrom ?? null;
  if (from !== null && from !== '' && !realDate(from)) throw new BadRequestException('Pick the first day on the visa');
  if (from && from > input.validUntil) throw new BadRequestException('The visa ends before it starts');
  return { country, entries: input.entries, validFrom: from || null, validUntil: input.validUntil };
}

/** Apps from before 2027 do not send `visas`: what is saved then stays. */
export function parseVisas(body: unknown): { visas?: Visa[] } {
  const list = (body as Body)?.visas;
  if (list === undefined) return {};
  if (!Array.isArray(list) || list.length > maxVisas) throw new BadRequestException(`Up to ${maxVisas} visas a traveller`);
  return { visas: list.map(parseVisa).sort((a, b) => b.validUntil.localeCompare(a.validUntil)) };
}

export function parseTraveler(body: unknown) {
  const input = body as Body;
  const name = typeof input?.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > 60) throw new BadRequestException('Add a name, up to 60 letters');
  const passportCountry = typeof input?.passportCountry === 'string' ? input.passportCountry.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(passportCountry)) throw new BadRequestException('Pick the passport country');
  const date = input?.passportExpiry;
  if (date === null || date === undefined || date === '') return { name, passportCountry, passportExpiry: null, isMe: input?.isMe === true };
  if (!realDate(date)) throw new BadRequestException('Pick the expiry date on the passport');
  return { name, passportCountry, passportExpiry: date, isMe: input?.isMe === true };
}

export type PassportLine = { id: string; name: string; mine: boolean; passportCountry: string; passportExpiry: string | null; state: PassportState };

/** Everyone's passport against the day the trip lands. Expiry dates go only to the person who added them. */
export function passportLines(people: Traveler[], landing: string, viewerId: string): PassportLine[] {
  return people.map((row) => ({
    id: row.id,
    name: row.name,
    mine: row.ownerId === viewerId,
    passportCountry: row.passportCountry,
    passportExpiry: row.ownerId === viewerId ? row.passportExpiry : null,
    state: passportState(row.passportExpiry, landing),
  }));
}

/** Where the passport line stands. A passport that runs out too soon stays open, whatever was ticked. */
export function passportSummary(lines: PassportLine[], people: number, ticked: boolean): { done: boolean; auto: boolean; sub: string } {
  const renew = lines.filter((row) => row.state === 'renew');
  if (renew.length) return { done: false, auto: false, sub: renew.length === 1 ? `${renew[0].name}'s passport runs out too soon` : `${renew.length} passports run out too soon` };
  const undated = lines.filter((row) => row.state === 'missing');
  if (!undated.length && lines.length >= people) return { done: true, auto: true, sub: lines.length === 1 ? 'Valid for this trip' : `All ${lines.length} are valid for this trip` };
  if (ticked) return { done: true, auto: false, sub: 'You checked these yourself' };
  if (!lines.length) return { done: false, auto: false, sub: "Add who is travelling and we'll check the dates" };
  if (undated.length) return { done: false, auto: false, sub: undated.length === 1 ? `Add ${undated[0].name}'s expiry date` : `Add ${undated.length} expiry dates` };
  return { done: false, auto: false, sub: `${lines.length} of ${people} travellers checked` };
}

/** `ok`: covers the whole trip. `short`: they hold one, but not for all of it. */
export type VisaState = 'ok' | 'short' | 'none';
export type VisaLine = { id: string; name: string; mine: boolean; state: VisaState; validUntil: string | null; /** Good for the dates, but for one entry only, and the trip has more. */ once?: boolean };

const longDay = (date: string) => new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Everyone's visa for one country against the days of the trip. Dates go only to the person who added them. */
export function visaLines(people: Traveler[], country: string, first: string, last: string, viewerId: string, entries = 1): VisaLine[] {
  return people.map((row) => {
    const held = row.passportCountry === country ? [] : (row.visas ?? []).filter((visa) => visa.country === country);
    const dated = held.filter((visa) => (visa.validFrom ?? '') <= first && visa.validUntil >= last);
    const covers = dated.find((visa) => entries < 2 || visa.entries === 'multiple');
    const best = covers ?? dated[0] ?? held[0];
    const mine = row.ownerId === viewerId;
    return { id: row.id, name: row.name, mine, state: covers || row.passportCountry === country ? 'ok' : best ? 'short' : 'none', validUntil: mine && best ? best.validUntil : null, ...(!covers && dated.length ? { once: true } : {}) };
  });
}

/** Where the visa line stands, once someone on the trip has a visa saved. Before that the rule speaks for itself. */
export function visaSummary(lines: VisaLine[], people: number, ticked: boolean): { done?: boolean; auto?: boolean; sub?: string } {
  if (lines.every((row) => row.state === 'none')) return {};
  const short = lines.filter((row) => row.state === 'short');
  if (short.length) {
    const [first] = short;
    if (short.length === 1 && first.once) return { done: false, auto: false, sub: `${first.name}'s visa is for one entry, and this trip enters more than once` };
    const until = first.validUntil ? ` It is valid until ${longDay(first.validUntil)}.` : '';
    return { done: false, auto: false, sub: short.length === 1 ? `${first.name}'s visa does not cover every day of this trip.${until}` : `${short.length} visas do not cover every day of this trip` };
  }
  const ok = lines.filter((row) => row.state === 'ok').length;
  if (ok >= people) return { done: true, auto: true, sub: ok === 1 ? 'Your saved visa covers this trip' : `All ${ok} visas cover this trip` };
  return ticked ? {} : { sub: `${ok} of ${people} travellers have a visa saved` };
}
