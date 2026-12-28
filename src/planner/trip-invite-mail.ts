import { createHash } from 'node:crypto';
import { BadRequestException, HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { RateLimit } from '../maps/rate-limit.js';
import { tripInviteEmail } from '../partner-invites/invite-template.js';
import { Mailer, MailProblem } from '../partner-invites/mailer.js';
import { asEmail } from '../partner-invites/partner-invites.parse.js';
import { PlannerService } from './planner.service.js';

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const atOnce = 10;
const aDayPerPerson = 30;
const aDayPerTrip = 20;
const aDayPerAddress = 5;

/** `sent`, `member` (on the trip already), `recent` (invited within the hour), `limit` or `failed`. */
export type InviteResult = { email: string; state: 'sent' | 'member' | 'recent' | 'limit' | 'failed'; message: string };
export type InviteFacts = { owner: string; title: string; startDate: string; endDate: string; month: string; days: number; places: string[]; code: string; role: 'editor' | 'viewer'; emails: string[] };

/** Emails the link of a trip to people its owner names. Addresses are not stored or logged. */
@Injectable()
export class TripInviteMail {
  /** Between two emails: the mail service takes ten a second from all of us. */
  pauseMs = 200;

  constructor(
    private readonly planner: PlannerService,
    private readonly mailer: Mailer,
    private readonly limit: RateLimit,
  ) {}

  async send(user: { id: string }, planId: string, body: unknown) {
    const input = (body && typeof body === 'object' ? body : {}) as { emails?: unknown; role?: unknown };
    const before = this.planner.inviteFacts(user, planId);
    const role = input.role ?? before.role;
    if (role !== 'editor' && role !== 'viewer') throw new BadRequestException('People can edit or only look');
    if (!Array.isArray(input.emails) || !input.emails.length) throw new BadRequestException('Add an email address');
    if (input.emails.length > atOnce) throw new BadRequestException(`Send to ${atOnce} people at a time`);
    const emails = [...new Set(input.emails.map(asEmail))];
    if (!this.mailer.configured()) throw new ServiceUnavailableException('We cannot send emails yet. Share the link instead');
    this.limit.take(`trip-mail:${user.id}`, 6, undefined, 'That is a lot of requests. Try again in a minute.');

    const results = emails.map((email) => before.emails.includes(email) ? said(email, 'member', 'Already on this trip') : this.allow(user.id, planId, email));
    const open = results.filter((row) => row.state === 'sent');
    if (open.length) {
      try {
        if (!before.code || before.role !== role) await this.planner.setInvite(user, planId, { role });
      } catch (error) {
        for (const row of open) this.giveBack(user.id, planId, row.email);
        throw error;
      }
      const facts = this.planner.inviteFacts(user, planId);
      const mail = await tripInviteEmail(inviteWords(facts));
      let stopped = false;
      for (const [i, row] of open.entries()) {
        if (!stopped) {
          if (i) await new Promise((done) => setTimeout(done, this.pauseMs));
          // The same email tried again within the hour, such as after a lost answer, is sent once.
          const key = createHash('sha256').update([planId, row.email, mail.subject, mail.html, Math.floor(Date.now() / hourMs)].join('\n')).digest('hex');
          try {
            await this.mailer.send({ to: row.email, ...mail, key, from: process.env.TRIP_MAIL_FROM || 'Travelhues <trips@travelhues.in>' });
            continue;
          } catch (error) {
            if (!(error instanceof MailProblem)) throw error;
            if (error.badAddress) {
              Object.assign(row, said(row.email, 'failed', 'Check this address'));
              this.giveBack(user.id, planId, row.email);
              continue;
            }
            // The service itself is in trouble: the others would only wait for the same answer.
            stopped = true;
          }
        }
        Object.assign(row, said(row.email, 'failed', 'Not sent. Try again in a few minutes, or share the link'));
        this.giveBack(user.id, planId, row.email);
      }
    }
    return { plan: await this.planner.view(user, planId), results };
  }

  /** Counted before sending, so two quick taps send one email. */
  private allow(userId: string, planId: string, email: string): InviteResult {
    const taken: string[] = [];
    let state: 'recent' | 'limit' = 'recent';
    try {
      for (const [key, most, ms] of counters(userId, planId, email)) {
        this.limit.take(key, most, undefined, undefined, ms);
        taken.push(key);
        state = 'limit';
      }
      return said(email, 'sent', 'Invite sent');
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      for (const key of taken) this.limit.giveBack(key);
      return state === 'recent' ? said(email, 'recent', 'Invited a short while ago') : said(email, 'limit', 'No more emails today. Share the link instead');
    }
  }

  private giveBack(userId: string, planId: string, email: string) {
    for (const [key] of counters(userId, planId, email)) this.limit.giveBack(key);
  }
}

const said = (email: string, state: InviteResult['state'], message: string): InviteResult => ({ email, state, message });

/** The first one is the pause for one address on one trip. */
function counters(userId: string, planId: string, email: string): [string, number, number][] {
  const who = createHash('sha256').update(email).digest('hex');
  return [
    [`trip-mail-again:${planId}:${who}`, 1, hourMs],
    [`trip-mail-to:${who}`, aDayPerAddress, dayMs],
    [`trip-mail-trip:${planId}`, aDayPerTrip, dayMs],
    [`trip-mail-day:${userId}`, aDayPerPerson, dayMs],
  ];
}

/** One short line of what people typed, without web or email addresses a mail app would turn into links. */
export function plainWords(value: string, max: number) {
  const line = value
    .normalize('NFKC')
    .replace(/[\p{C}\p{Z}\s]+/gu, ' ')
    .replace(/[。｡]/g, '.')
    .replace(/\S*(?::\/\/|www\.|@)\S*/gi, ' ')
    .replace(/\S+\.[\p{L}\d-]{2,}\/\S*/gu, ' ')
    .replace(/[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.(?:com|net|org|info|biz|io|co|in|me|app|dev|xyz|top|shop|site|online|link|live|ly|ru)(?![\p{L}\d-])/giu, ' ')
    // "K.Dhanu" stays a name, and is no address either.
    .replace(/(?<=[\p{L}\d])\.(?=\p{L})/gu, '. ')
    .replace(/ +/g, ' ')
    .trim();
  const letters = [...line];
  return letters.length > max ? `${letters.slice(0, max - 1).join('').trimEnd()}…` : line;
}

export function inviteWords(facts: InviteFacts) {
  // "Dhanu Rao" is Dhanu, "K. Dhanu" and "Dr. Rao" stay whole.
  const owner = plainWords(plainWords(facts.owner, 200).match(/^(?:\S+\. )*\S+/)?.[0] ?? '', 30) || 'A traveller';
  const title = plainWords(facts.title, 60) || 'a trip';
  const heading = facts.role === 'editor' ? `${owner} invited you to plan ${title}` : `${owner} shared a trip with you: ${title}`;
  const places = [...new Set(facts.places.map((row) => plainWords(row, 40)).filter(Boolean))];
  const more = places.length - 6;
  const appUrl = process.env.APP_LINK || '';
  const apiUrl = (process.env.API_PUBLIC_URL || 'https://api.travelhues.in').replace(/\/$/, '');
  return {
    subject: heading,
    heading,
    when: datesOf(facts),
    days: facts.days === 1 ? '1 day' : `${facts.days} days`,
    places: places.length ? places.slice(0, 6).join(', ') + (more > 0 ? ` and ${more} more` : '') : 'Still open',
    can: facts.role === 'editor' ? 'You can plan it together: add places and bookings, and change the days.' : 'You can follow the plan day by day. You cannot change it.',
    why: `${owner} typed your address in Travelhues. If you do not know them, ignore this email.`,
    code: facts.code,
    tripUrl: `${apiUrl}/trip/${facts.code}`,
    app: appUrl ? 'You need it to join.' : `You can still see the days in your browser. To join, ask ${owner} for the app.`,
    appUrl,
  };
}

/** "6 to 10 March 2027", or the month while the dates are open. */
function datesOf({ startDate, endDate, month }: InviteFacts) {
  if (!startDate) return plainWords(month, 30) || 'Dates still open';
  const part = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
  const end = part(endDate, { day: 'numeric', month: 'long', year: 'numeric' });
  if (startDate === endDate) return end;
  const year = startDate.slice(0, 4) !== endDate.slice(0, 4);
  const start = part(startDate, { day: 'numeric', ...(year || startDate.slice(0, 7) !== endDate.slice(0, 7) ? { month: 'long' } : {}), ...(year ? { year: 'numeric' } : {}) });
  return `${start} to ${end}`;
}
