import { createHash, randomUUID } from 'node:crypto';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { obj, text } from '../commerce/commerce.parse.js';
import { ControlsService } from '../controls/controls.service.js';
import { openFile, saveFile } from '../http/sealed-files.js';
import { cleanFileName, filesDir, maxUploadBytes, uploadTypes } from '../http/uploads.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { isBuild } from '../planner/creator-builds.js';
import { AiAllowance } from '../planner/ai-allowance.js';
import { codeOf } from '../planner/entry-rules.js';
import { otherCountries } from '../planner/country-names.js';
import { countriesIn } from '../planner/trip-route.js';
import { addDays } from '../planner/plan-builder.js';
import { yearsBack } from '../planner/planner.parse.js';
import { destinations } from '../planner/planner.catalog.js';
import { PlannerService } from '../planner/planner.service.js';
import { PlannerStore } from '../planner/planner.store.js';
import type { BookingEmail, MailBooking, PlanItem, TripPlan } from '../planner/planner.types.js';
import { readBookingText, TripAi } from '../planner/trip-ai.js';
import { TripAssistantService } from '../planner/trip-assistant.service.js';
import { GeminiError } from '../reels/gemini.client.js';
import { StoreService } from '../store/store.service.js';
import { decodeWords, parseMail, type Mail, type MailFile } from './mime.js';
import { codeIn, deliveryOk, fromAddress, personalCode, senderProven, type Delivery } from './sender.js';

type Actor = { id: string; email?: string };

export const maxMailBytes = 12_000_000;
const minute = 60_000;
const hour = 60 * minute;
/** Emails from one person in a day. Each one costs an AI request. */
const maxPerDay = 20;
const maxText = 40_000;
/** Waits between tries when the AI does not answer. After the last, the person is asked to add it themselves. */
const waits = [1, 5, 15, 60, 180].map((n) => n * minute);
/** An email from an address nobody has proven yet waits this long for the proof. */
const unprovenMs = 72 * hour;
/** An answered email is kept this long, for an undo. */
const answeredMs = hour;
const keepMs = 30 * 24 * hour;

/** Confirmations people forward to us: from the mail program, through the reader, to the trip they confirm. */
@Injectable()
export class BookingMailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BookingMailService.name);
  private readonly busy = new Set<string>();
  private readonly dropped: Record<string, number> = {};
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private receiving: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly planner: PlannerStore,
    private readonly store: StoreService,
    private readonly auth: AuthService,
    private readonly controls: ControlsService,
    private readonly plans: PlannerService,
    private readonly assistant: TripAssistantService,
    private readonly ai: TripAi,
    private readonly allowance: AiAllowance,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (!this.address()) return;
    this.timer = setInterval(() => void this.work(), minute);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private secret() {
    return process.env.BOOKING_MAIL_SECRET?.trim() ?? '';
  }

  private address() {
    return this.secret() ? (process.env.BOOKING_MAIL_ADDRESS?.trim().toLowerCase() ?? '') : '';
  }

  // ── Receiving ─────────────────────────────────────────────────────────────

  assertOpen(delivery: Delivery) {
    const time = Number(delivery.time);
    if (!this.address() || !delivery.time || !delivery.signature || Math.abs(Date.now() - time) > 5 * minute) throw new UnauthorizedException('Not accepted');
  }

  /** Keeps an email from a proven address of one of our people. Everything else is let go unread. */
  async receive(raw: Buffer, delivery: Delivery) {
    if (!this.address() || !deliveryOk(this.secret(), delivery, raw)) throw new UnauthorizedException('Not accepted');
    // One at a time: the same email may be handed over twice at once.
    const next = this.receiving.then(() => this.take(raw, delivery.checks));
    this.receiving = next.catch(() => undefined);
    const outcome = await next;
    if (outcome !== 'kept') {
      this.dropped[outcome] = (this.dropped[outcome] ?? 0) + 1;
      this.logger.log(`Booking email not kept: ${outcome}`);
    }
    void this.work();
    return outcome;
  }

  private async take(raw: Buffer, checks: string): Promise<'kept' | 'sender not proven' | 'not one of ours' | 'too many' | 'seen before'> {
    const mail = parseMail(raw);
    const sender = fromAddress(mail.headers);
    if (!sender || !senderProven(checks, sender)) return 'sender not proven';

    const owner = await this.ownerOf(sender, mail);
    if (!owner) return 'not one of ours';
    const messageKey = createHash('sha256').update(mail.headers.get('message-id')?.[0] || raw).digest('hex');
    const mine = this.planner.filter('bookingEmails', (row) => row.userId === owner.userId);
    if (mine.some((row) => row.messageKey === messageKey)) return 'seen before';
    if (mine.filter((row) => Date.now() - Date.parse(row.receivedAt) < 24 * hour).length >= maxPerDay) return 'too many';

    const id = randomUUID();
    const now = new Date().toISOString();
    await saveFile(this.path(id), raw);
    try {
      await this.planner.put('bookingEmails', {
        id, userId: owner.userId, messageKey, sender,
        status: owner.proven ? 'waiting' : 'unproven',
        change: '', bookings: [], fileName: '', hasRaw: true, attempts: 0,
        nextTryAt: owner.proven ? now : null, receivedAt: now, closedAt: null,
      });
    } catch (error) {
      await this.dropRaw(id);
      throw error;
    }
    return 'kept';
  }

  /** The account an address belongs to. Their personal code in the email ties a new address to it. */
  private async ownerOf(sender: string, mail: Mail): Promise<{ userId: string; proven: boolean } | null> {
    const code = codeIn(`${decodeWords(mail.headers.get('subject')?.[0] ?? '')}\n${mail.text.slice(0, 3000)}`);
    const people = this.store.getProfiles().filter((row) => this.active(row.id));
    const byCode = code ? people.find((row) => personalCode(this.secret(), row.id) === code) : undefined;
    if (byCode) {
      await this.link(byCode.id, sender);
      return { userId: byCode.id, proven: true };
    }
    const linked = this.planner.find('bookingSenders', (row) => row.address === sender);
    if (linked) return this.active(linked.userId) ? { userId: linked.userId, proven: true } : null;
    const same = people.find((row) => row.email?.toLowerCase() === sender);
    if (!same) return null;
    const proven = await this.auth.emailProven(same.id, sender);
    if (proven) await this.link(same.id, sender);
    return { userId: same.id, proven };
  }

  private active(userId: string) {
    const profile = this.store.getProfiles().find((row) => row.id === userId);
    return !!profile && !profile.disabled && !profile.deletedAt && !this.controls.suspension(userId);
  }

  /** The newest proof wins: whoever holds the mailbox now. Emails that waited for it are read. */
  private async link(userId: string, address: string) {
    const old = this.planner.find('bookingSenders', (row) => row.address === address);
    if (old?.userId !== userId) await this.planner.put('bookingSenders', { id: old?.id ?? randomUUID(), userId, address, createdAt: new Date().toISOString() });
    const waiting = this.planner.filter('bookingEmails', (row) => row.status === 'unproven' && row.sender === address);
    if (waiting.length) await this.planner.put('bookingEmails', waiting.map((row) => ({ ...row, userId, status: 'waiting' as const, nextTryAt: new Date().toISOString() })));
  }

  // ── Reading ───────────────────────────────────────────────────────────────

  /** Reads what is due and clears what is old, one email at a time. */
  work(): Promise<void> {
    this.running = this.running.then(async () => {
      try {
        const now = new Date().toISOString();
        for (const row of this.planner.filter('bookingEmails', (item) => item.status === 'waiting' && (item.nextTryAt ?? '') <= now)) await this.read(row);
        await this.clean();
      } catch (error) {
        this.logger.warn(`Booking emails: ${(error as Error).message}`);
      }
    });
    return this.running;
  }

  private async read(row: BookingEmail) {
    const done = (patch: Partial<BookingEmail>) => this.planner.put('bookingEmails', { ...row, nextTryAt: null, ...patch });
    // An admin has paused the AI. It waits without using up its tries.
    if (this.ai.configured() && this.allowance.limits().paused) return done({ nextTryAt: new Date(Date.now() + hour).toISOString() });
    const raw = await this.rawOf(row.id);
    if (!raw) return done({ status: 'unreadable', hasRaw: false });
    const mail = parseMail(raw);
    const said = mail.text.replace(/<\/?confirmation>/gi, '').trim().slice(0, maxText);
    const files = ticketsOf(mail);
    let found: { change: BookingEmail['change']; bookings: MailBooking[] };
    try {
      found = this.ai.configured() ? await this.ask(said, files, row.receivedAt.slice(0, 10)) : { change: '', bookings: plain(said) };
    } catch (error) {
      this.ai.warn('Reading a forwarded email', error);
      const wait = waits[row.attempts];
      if (wait) return done({ attempts: row.attempts + 1, nextTryAt: new Date(Date.now() + wait).toISOString() });
      found = { change: '', bookings: plain(said) };
    }
    const fileName = files[0] ? cleanFileName(files[0].fileName, uploadTypes[files[0].mimeType].ext) : '';
    if (!found.bookings.length) {
      // An email sent only to prove an address has nothing to show.
      const onlyCode = !files.length && said.length < 400 && !!codeIn(`${decodeWords(mail.headers.get('subject')?.[0] ?? '')}\n${said}`);
      await done({ status: onlyCode ? 'empty' : 'unreadable', fileName, closedAt: onlyCode ? new Date().toISOString() : null });
      if (!onlyCode) await this.tell(row, 'We could not read an email you sent', 'Add the booking yourself in a minute');
      return;
    }
    const others = this.planner.filter('bookingEmails', (item) => item.userId === row.userId && item.status === 'ready' && item.change === found.change);
    const again = found.bookings.every((booking) => others.some((item) => item.bookings.some((other) => keyOf(other) === keyOf(booking))));
    await done({ ...found, fileName, status: again ? 'empty' : 'ready', closedAt: again ? new Date().toISOString() : null });
    if (again) return;
    const n = found.bookings.length;
    const title = found.change === 'cancelled' ? (n === 1 ? 'A booking was cancelled' : `${n} bookings were cancelled`) : found.change === 'changed' ? (n === 1 ? 'A booking has changed' : `${n} bookings have changed`) : n === 1 ? 'We found a booking' : `We found ${n} bookings`;
    await this.tell(row, title, `${[...new Set(found.bookings.map((item) => item.title || item.carrier || item.kind))].slice(0, 3).join(', ')}. ${found.change === 'cancelled' ? 'See what it was' : 'Check and add to your trip'}`);
  }

  private tell(row: BookingEmail, title: string, body: string) {
    return this.notifications.tell(row.userId, { kind: 'booking_found', topic: `found:${row.id}`, title, body, go: `/found/${row.id}` });
  }

  private async ask(said: string, files: MailFile[], received: string) {
    try {
      return await this.ai.mailBookings(said, files, received);
    } catch (error) {
      // A locked or broken PDF fails the whole question; the text may be enough.
      if (!files.length || !said || !(error instanceof GeminiError) || error.retryable) throw error;
      return this.ai.mailBookings(said, [], received);
    }
  }

  private async clean() {
    const people = new Set(this.store.getProfiles().filter((row) => !row.deletedAt).map((row) => row.id));
    // Nobody at all means the accounts did not load, not that everyone left.
    if (!people.size) return;
    const now = Date.now();
    const age = (date: string | null) => (date ? now - Date.parse(date) : 0);
    const gone = this.planner.filter('bookingEmails', (row) => age(row.receivedAt) > keepMs || (row.status === 'unproven' && age(row.receivedAt) > unprovenMs) || !people.has(row.userId));
    if (gone.length) await this.planner.remove('bookingEmails', (row) => gone.some((item) => item.id === row.id));
    if (gone.length) await this.notifications.drop((row) => gone.some((item) => row.topic === `found:${item.id}`));
    const answered = this.planner.filter('bookingEmails', (row) => (row.hasRaw || row.bookings.length > 0) && age(row.closedAt) > answeredMs);
    // The empty row stays, so the same email forwarded again is not read twice.
    if (answered.length) await this.planner.put('bookingEmails', answered.map((row) => ({ ...row, bookings: [], fileName: '', hasRaw: false })));
    const wanted = new Set(this.planner.filter('bookingEmails', (row) => row.hasRaw).map((row) => `${row.id}.eml`));
    for (const name of await readdir(this.dir()).catch(() => [] as string[])) {
      if (wanted.has(name)) continue;
      const path = join(this.dir(), name);
      // One being received right now has no row yet.
      const written = await stat(path).then((row) => row.mtimeMs, () => now);
      if (now - written > minute || gone.concat(answered).some((row) => name === `${row.id}.eml`)) await unlink(path).catch(() => undefined);
    }
  }

  private dir() {
    return join(filesDir(), 'booking-emails');
  }

  private path(id: string) {
    return join(this.dir(), `${id}.eml`);
  }

  private async dropRaw(id: string) {
    await unlink(this.path(id)).catch(() => undefined);
  }

  // ── What the traveler sees ────────────────────────────────────────────────

  list(user: Actor) {
    const address = this.address();
    const senders = this.planner.filter('bookingSenders', (row) => row.userId === user.id).map((row) => row.address);
    const own = user.email?.toLowerCase() ?? '';
    return {
      /** Empty while forwarding is off; the app then offers nothing. */
      address,
      sendFrom: own,
      /** False: the first email has to carry the code. Google accounts are proven on their first email. */
      proven: senders.includes(own),
      code: address ? personalCode(this.secret(), user.id) : '',
      alsoFrom: senders.filter((row) => row !== own),
      reading: this.planner.filter('bookingEmails', (row) => row.userId === user.id && row.status === 'waiting').length,
      items: this.planner
        .filter('bookingEmails', (row) => row.userId === user.id && (row.status === 'ready' || row.status === 'unreadable'))
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
        .map((row) => this.view(user, row)),
    };
  }

  one(user: Actor, id: string, planId?: string) {
    return this.view(user, this.own(user, id), planId);
  }

  private own(user: Actor, id: string, ...statuses: BookingEmail['status'][]) {
    const allowed = statuses.length ? statuses : (['ready', 'unreadable'] as BookingEmail['status'][]);
    const row = this.planner.find('bookingEmails', (item) => item.id === id && item.userId === user.id);
    if (!row || !allowed.includes(row.status)) throw new NotFoundException('That booking is not waiting any more');
    return row;
  }

  private view(user: Actor, row: BookingEmail, planId?: string) {
    const plans = this.plansOf(user);
    if (planId) this.plans.editable(user, planId);
    const existing = row.bookings.map((booking) => this.onTrip(plans, booking, row.change));
    const fitting = plans.filter((plan) => fits(plan, row.bookings, this.plans.daysOf(plan).length, countriesIn(this.plans.stopsOf(plan.id))));
    const held = [...new Set(existing.flatMap((item) => (item ? [item.planId] : [])))];
    const chosen = planId ?? (held.length === 1 ? held[0] : !held.length && fitting.length === 1 ? fitting[0].id : null);
    const plan = plans.find((item) => item.id === chosen) ?? null;
    const placed = this.assistant.placeFound(plan, row.bookings);
    const today = new Date().toISOString().slice(0, 10);
    const open = plans.filter((item) => item.id === chosen || fitting.includes(item) || item.dateMode === 'flexible' || addDays(item.startDate, this.plans.daysOf(item).length - 1) >= today);
    const fit = (item: TripPlan) => item.id === chosen || fitting.includes(item);
    return {
      id: row.id,
      receivedAt: row.receivedAt,
      status: row.status,
      change: row.change,
      planId: chosen,
      planOptions: open.sort((a, b) => Number(fit(b)) - Number(fit(a)) || a.startDate.localeCompare(b.startDate)).map((item) => ({ id: item.id, title: item.title, fits: fit(item) })),
      /** Answers to start a trip from, when none fits. */
      newTrip: chosen || fitting.length || row.change ? null : newTrip(row.bookings),
      startDate: placed.startDate,
      startLabel: placed.startLabel,
      bookings: placed.bookings.map((booking, index) => {
        const item = existing[index];
        return {
          ...booking,
          duplicate: !!item && !row.change && sameDay(plans, item, row.bookings[index]),
          /** The same booking on a trip already: what a change replaces, or a cancellation is about. */
          existing: item ? { planId: item.planId, itemId: item.id, title: item.title, day: item.day } : null,
        };
      }),
      hasFile: !!row.fileName,
      fileName: row.fileName,
    };
  }

  /** Trips this person may add to. */
  private plansOf(user: Actor) {
    return this.planner.filter('plans', (plan) => {
      try {
        return !isBuild(plan) && !!this.plans.editable(user, plan.id);
      } catch {
        return false;
      }
    });
  }

  private onTrip(plans: TripPlan[], booking: MailBooking, change: BookingEmail['change']): PlanItem | null {
    const code = plainCode(booking.reference);
    if (code.length < 4) return null;
    const same = plans.flatMap((plan) => this.plans.itemsOf(plan.id)).filter((item) => item.kind === booking.kind && plainCode(item.confirmation) === code);
    // One code can cover the way there and back.
    const exact = same.filter((item) => sameThing(item, booking));
    if (exact.length) return exact.find((item) => sameDay(plans, item, booking)) ?? exact[0];
    return change && same.length === 1 ? same[0] : null;
  }

  // ── Answers ───────────────────────────────────────────────────────────────

  /** Puts the bookings on the trip as the person checked them, with the ticket. */
  async confirm(user: Actor, id: string, body: unknown) {
    const row = this.own(user, id, 'ready');
    if (row.change === 'cancelled') throw new BadRequestException('This booking was cancelled');
    const input = obj(body, 'Bookings');
    const planId = text(input.planId, 'Trip', 64, { required: true });
    if (this.busy.has(id)) throw new ConflictException('That is being added already');
    this.busy.add(id);
    try {
      const file = await this.ticket(row);
      const saved = await this.assistant.saveBookings(user, planId, { startDate: input.startDate, bookings: input.bookings, ...(file ? { file } : {}) });
      await this.planner.put('bookingEmails', { ...row, status: 'added', closedAt: new Date().toISOString() });
      await this.notifications.drop((item) => item.topic === `found:${id}`);
      return saved;
    } finally {
      this.busy.delete(id);
    }
  }

  /** The email as it came in. It is kept encrypted, like every upload. */
  private async rawOf(id: string) {
    try {
      const parts: Buffer[] = [];
      for await (const part of (await openFile(this.path(id))).stream) parts.push(part as Buffer);
      return Buffer.concat(parts);
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') this.ai.warn('Opening a forwarded email', error);
      return null;
    }
  }

  private async ticket(row: BookingEmail) {
    if (!row.fileName || !row.hasRaw) return null;
    const raw = await this.rawOf(row.id);
    const file = raw ? ticketsOf(parseMail(raw))[0] : undefined;
    return file ? { fileName: row.fileName, dataUrl: `data:${file.mimeType};base64,${file.bytes.toString('base64')}` } : null;
  }

  async dismiss(user: Actor, id: string) {
    const row = this.own(user, id);
    if (this.busy.has(id)) throw new ConflictException('That is being added already');
    await this.planner.put('bookingEmails', { ...row, status: 'dismissed', closedAt: new Date().toISOString() });
    await this.notifications.drop((item) => item.topic === `found:${id}`);
    return { ok: true };
  }

  async reopen(user: Actor, id: string) {
    const row = this.own(user, id, 'added', 'dismissed');
    if (!row.hasRaw) throw new NotFoundException('It is too late to bring that back. Forward the email again');
    await this.planner.put('bookingEmails', { ...row, status: row.bookings.length ? 'ready' : 'unreadable', closedAt: null });
    return this.one(user, id);
  }

  async forget(user: Actor, address: string) {
    await this.planner.remove('bookingSenders', (row) => row.userId === user.id && row.address === address.toLowerCase());
    return this.list(user);
  }

  health() {
    const count = (list: string[]) => list.reduce<Record<string, number>>((sum, key) => ({ ...sum, [key]: (sum[key] ?? 0) + 1 }), {});
    const rows = this.planner.all('bookingEmails');
    return {
      on: !!this.address(),
      last30Days: count(rows.map((row) => row.status)),
      retrying: rows.filter((row) => row.status === 'waiting' && row.attempts > 0).length,
      /** Since the server last started. */
      notKept: { ...this.dropped },
    };
  }
}

/** PDFs first; as many as one AI question can carry. */
function ticketsOf(mail: Mail) {
  let size = 0;
  return mail.files
    .filter((file) => file.bytes.length <= maxUploadBytes)
    .sort((a, b) => Number(b.mimeType === 'application/pdf') - Number(a.mimeType === 'application/pdf'))
    .slice(0, 3)
    .filter((file) => (size += file.bytes.length) <= maxMailBytes);
}

/** Without the AI: only a clearly written code, for the traveler to complete. */
function plain(said: string): MailBooking[] {
  const stay = /\b(hotel|check-?in|resort|hostel)\b/i.test(said) && !/\bPNR\b|\bflight\b/i.test(said);
  const read = readBookingText(stay ? 'stay' : 'flight', said);
  if (!read.reference) return [];
  return [{ kind: stay ? 'Stay' : 'Flight', reference: read.reference, title: '', date: '', time: '', endDate: '', endTime: '', from: '', to: '', carrier: '', number: 'out' in read ? (read.out?.number ?? '') : '', address: '', country: '' }];
}

const plainCode = (code: string) => code.replace(/[^a-z0-9]/gi, '').toUpperCase();
const keyOf = (row: MailBooking) => [row.kind, plainCode(row.reference), row.date, row.time, row.from, row.to, row.title].join('|').toLowerCase();

function sameThing(item: PlanItem, booking: MailBooking) {
  const title = (booking.title || (booking.from && booking.to ? `${booking.from} to ${booking.to}` : '')).toLowerCase();
  if (title && item.title.toLowerCase() === title) return true;
  if (booking.from && booking.to && item.details.from && item.details.to) return item.details.from.toLowerCase() === booking.from.toLowerCase() && item.details.to.toLowerCase() === booking.to.toLowerCase();
  // A hotel has one booking to a code; the name may be written another way.
  return booking.kind === 'Stay';
}

function sameDay(plans: TripPlan[], item: PlanItem, booking: MailBooking) {
  const plan = plans.find((row) => row.id === item.planId);
  return !booking.date || !plan || plan.dateMode === 'flexible' || addDays(plan.startDate, item.day - 1) === booking.date;
}

/** Whether bookings belong on a trip: its dates, give or take a day, and one of its countries when both are known. */
export function fits(plan: Pick<TripPlan, 'destination' | 'dateMode' | 'startDate'>, bookings: MailBooking[], days: number, countries: string[] = [plan.destination]) {
  const known = countries.map(codeOf).filter(Boolean);
  const places = bookings.map((row) => row.country).filter(Boolean);
  const there = places.some((code) => known.includes(code));
  if (known.length && places.length && !there) return false;
  if (plan.dateMode === 'flexible') return there;
  const dates = bookings.map((row) => row.date).filter(Boolean);
  if (!dates.length) return false;
  const from = addDays(plan.startDate, -1);
  const to = addDays(plan.startDate, days);
  return dates.filter((date) => date >= from && date <= to).length * 2 >= dates.length;
}

/** Only for places we can plan, also when they have been already. Several countries come in the order of their bookings. */
function newTrip(bookings: MailBooking[]) {
  const codes = [...new Set([...bookings].sort((a, b) => (a.date || '9').localeCompare(b.date || '9')).map((row) => row.country).filter((code) => code && code !== 'IN'))];
  const nameOf = (code: string) => destinations.find((row) => !row.within && codeOf(row.name) === code)?.name;
  const countries = codes.flatMap((code) => nameOf(code) ?? (codes.length > 1 ? (Object.keys(otherCountries).find((name) => otherCountries[name] === code) ?? []) : []));
  const dates = bookings.flatMap((row) => [row.date, row.endDate]).filter(Boolean).sort();
  if (!codes.some(nameOf) || !dates.length || dates[0] < `${new Date().getUTCFullYear() - yearsBack}-01-01`) return null;
  return { destination: countries[0], countries, startDate: dates[0], endDate: dates.at(-1)! };
}
