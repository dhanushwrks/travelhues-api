import { BadRequestException } from '@nestjs/common';
import { passportState, type EntryRule, type PassportState } from './entry-rules.js';
import type { Traveler } from './planner.types.js';

/** Small rules behind the before-you-go list: links people save, who is travelling, and their passports. */

export const maxTravelers = 20;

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

export function parseTraveler(body: unknown) {
  const input = body as Body;
  const name = typeof input?.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > 60) throw new BadRequestException('Add a name, up to 60 letters');
  const passportCountry = typeof input?.passportCountry === 'string' ? input.passportCountry.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(passportCountry)) throw new BadRequestException('Pick the passport country');
  const date = input?.passportExpiry;
  if (date === null || date === undefined || date === '') return { name, passportCountry, passportExpiry: null, isMe: input?.isMe === true };
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date < '2000-01-01' || date > '2100-01-01') {
    throw new BadRequestException('Pick the expiry date on the passport');
  }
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
