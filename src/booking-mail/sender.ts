import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Who wrote the email, or '' when the From line is not exactly one address. */
export function fromAddress(headers: Map<string, string[]>) {
  const lines = headers.get('from') ?? [];
  if (lines.length !== 1) return '';
  const bare = bareOf(lines[0]);
  const address = /^[^<>]*<([^<>\s,;:"]+@[^<>\s,;:"@]+)>$/.exec(bare)?.[1] ?? /^([^<>\s,;:"]+@[^<>\s,;:"@]+)$/.exec(bare)?.[1] ?? '';
  return address.split('@').length === 2 && address.length <= 320 ? address.toLowerCase() : '';
}

/** Without names in quotes and comments, which may hold anything. */
function bareOf(line: string) {
  return line.replace(/"(?:[^"\\]|\\.)*"/g, '').replace(/\((?:[^()\\]|\\.)*\)/g, '').trim();
}

/**
 * Whether the mail server that took the email in found the sender's domain to
 * be real. `checks` is its Authentication-Results. An email can carry a line
 * like it that the sender wrote, so only Cloudflare's own, the first, counts.
 */
export function senderProven(checks: string, address: string) {
  const domain = address.split('@')[1];
  let own = bareOf(checks);
  if (!domain || !/^mx\.cloudflare\.net\s*;/i.test(own)) return false;
  // Lines of the same name arrive joined with commas.
  const next = /,\s*[\w.-]+(?:\s+\d+)?\s*;/.exec(own);
  if (next) own = own.slice(0, next.index);
  const results = own.split(';').slice(1).map((row) => row.trim().toLowerCase());
  const value = (row: string, key: string) => new RegExp(`(?:^|\\s)${key.replace('.', '\\.')}=(\\S+)`).exec(row)?.[1] ?? '';
  const dmarc = results.filter((row) => row.startsWith('dmarc='));
  if (dmarc.length && dmarc.every((row) => value(row, 'dmarc') === 'pass' && value(row, 'header.from') === domain)) return true;
  if (dmarc.some((row) => value(row, 'dmarc') !== 'none')) return false;
  // The domain has no DMARC policy: its own signature proves the same.
  return results.some((row) => value(row, 'dkim') === 'pass' && value(row, 'header.d') === domain);
}

const freshMs = 5 * 60_000;

export type Delivery = { time: string; checks: string; signature: string };

export function signDelivery(secret: string, time: string, checks: string, raw: Buffer) {
  const body = createHash('sha256').update(raw).digest('hex');
  return createHmac('sha256', secret).update(`${time}.${checks}.${body}`).digest('hex');
}

/** Only our mail program knows the secret. A copied request stops working after five minutes. */
export function deliveryOk(secret: string, given: Delivery, raw: Buffer, now = Date.now()) {
  const time = Number(given.time);
  if (!secret || !Number.isFinite(time) || Math.abs(now - time) > freshMs) return false;
  const wanted = Buffer.from(signDelivery(secret, given.time, given.checks, raw));
  const got = Buffer.from(given.signature);
  return wanted.length === got.length && timingSafeEqual(wanted, got);
}

const letters = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** The code that ties an address to an account: "TH-" and 8 letters, always the same for one person. */
export function personalCode(secret: string, userId: string) {
  const bytes = createHmac('sha256', secret).update(`booking-code:${userId}`).digest();
  return `TH-${[...bytes.subarray(0, 8)].map((byte) => letters[byte % letters.length]).join('')}`;
}

export function codeIn(text: string) {
  return /\bTH-([A-Z2-9]{8})\b/i.exec(text)?.[0].toUpperCase() ?? '';
}
