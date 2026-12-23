import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { int, obj, oneOf, text } from '../commerce/commerce.parse.js';
import { decodeUpload } from '../http/uploads.js';
import { RateLimit } from '../maps/rate-limit.js';
import { AiAllowance } from './ai-allowance.js';
import { dayLabel, daysBetween, peopleText } from './plan-builder.js';
import { destinations } from './planner.catalog.js';
import { parseNewItem, parseStartDate } from './planner.parse.js';
import { PlannerService } from './planner.service.js';
import { PlannerStore } from './planner.store.js';
import { itemKinds, type ItemKind, type PlanItem, type PlanStop, type TripPlan } from './planner.types.js';
import { readBookingText, readWishText, TripAi, type AskChange, type FoundBooking } from './trip-ai.js';

type Actor = { id: string };

/** One proposed change, with real ids and a line to show. The app sends back the ones to apply. */
export type Change = {
  type: 'add' | 'remove' | 'move' | 'nights';
  itemId: string;
  day: number;
  time: string;
  kind: ItemKind;
  title: string;
  sub: string;
  place: string;
  nights: number;
};

type Snapshot = { plan: TripPlan; stops: PlanStop[]; items: PlanItem[] };

const undoMinutes = 30;
const slowDown = 'That is a lot of requests. Try again in a minute.';

/** The assistant inside a trip, and the reader that files bookings on the right day. */
@Injectable()
export class TripAssistantService {
  constructor(
    private readonly planner: PlannerStore,
    private readonly plans: PlannerService,
    private readonly limit: RateLimit,
    private readonly ai: TripAi,
    private readonly allowance: AiAllowance,
  ) {}

  /** Booked, or carrying a ticket: only the traveler touches these. */
  private held(row: PlanItem) {
    return row.booking === 'booked' || row.booking === 'attached' || !!this.planner.find('files', (file) => file.itemId === row.id);
  }

  /** What a change replaced, so it can be taken back. In memory: a restart ends the chance to undo. */
  private readonly undoable = new Map<string, { planId: string; userId: string; until: number; before: Snapshot; after: Snapshot }>();

  /** "7 days in Thailand in March with my wife" as answers to the trip questions. */
  async wish(body: unknown, who: string) {
    const said = text(obj(body, 'Trip').text, 'Your trip', 1500, { required: true });
    const today = new Date().toISOString().slice(0, 10);
    if (this.ai.configured()) {
      this.limit.take(`ai-wish:${who}`, 8, undefined, slowDown);
      try {
        return { source: 'ai', wish: await this.allowance.use(who, () => this.ai.wish(said, today)) };
      } catch (error) {
        this.ai.warn('Reading a trip wish', error);
      }
    }
    return { source: 'text', wish: readWishText(said, destinations.map((row) => row.name), today) };
  }

  async ask(user: Actor, id: string, body: unknown) {
    const plan = this.plans.editable(user, id);
    const input = obj(body, 'Question');
    const message = text(input.message, 'Question', 600, { required: true });
    const history = (Array.isArray(input.history) ? input.history : []).slice(-8).map((raw) => {
      const row = obj(raw, 'Message');
      return { me: row.me === true, text: text(row.text, 'Message', 1000) };
    });
    const view = this.plans.view(user, id);
    const missing = view.todo.map((row) => (row.kind === 'Flight' ? `${row.modes && row.modes.length > 1 ? (row.mode ? `${row.mode.toLowerCase()} ` : 'way ') : 'flight '}${row.place === 'home' ? 'home' : `to ${row.place}`}` : row.kind === 'Stay' ? `stay in ${row.place}, ${row.nights} ${row.nights > 1 ? 'nights' : 'night'} from day ${row.day}` : `way from ${row.from} to ${row.place} on day ${row.day}`));
    // Already on a day but not paid for: as open as what is missing altogether.
    const toBook = this.plans.itemsOf(id).filter((row) => row.booking === 'to_book' && !row.details?.leg).map((row) => `book ${row.title} on day ${row.day}`);
    const open = [...missing, ...toBook];
    if (this.ai.configured()) {
      this.limit.take(`ai-ask:${user.id}`, 10, undefined, slowDown);
      await this.allowance.check(user.id);
      try {
        const items = this.plans.itemsOf(id);
        const codes = new Map(items.map((row, i) => [`a${i + 1}`, row]));
        const codeOf = new Map(items.map((row, i) => [row.id, `a${i + 1}`]));
        const { answer, changes } = await this.allowance.use(user.id, () => this.ai.ask(
          {
            answers: this.plans.answersOf(plan),
            days: view.days.map((day) => ({
              n: day.n,
              label: day.label,
              place: day.place,
              items: items.filter((row) => row.day === day.n).map((row) => `[${codeOf.get(row.id)}] ${row.time ? `${row.time} ` : ''}${row.kind === 'Note' ? 'Note: ' : ''}${row.title}${this.held(row) ? ' (booked)' : row.booking === 'to_book' ? ' (not booked yet)' : ''}`),
            })),
            open,
            entry: view.entry ? `${view.entry.headline}. ${view.entry.summary} Checklist: ${view.checks.map((row) => row.title).join(', ')}` : '',
          },
          message,
          history,
          input.day === undefined ? 0 : int(input.day, 'Day', 0, 60),
        ));
        return { source: 'ai', answer, changes: this.proposals(plan, codes, changes) };
      } catch (error) {
        this.ai.warn('Niya', error);
      }
    }
    // Still useful without the AI: the one thing we always know.
    const left = open.length ? `Still to sort on this trip: ${open.join('; ')}.` : 'Everything on this trip is sorted.';
    return { source: 'builtin', answer: `Niya is not available right now. ${left}`, changes: [] };
  }

  /** Drops what cannot be done and says the rest in words. */
  private proposals(plan: TripPlan, codes: Map<string, PlanItem>, changes: AskChange[]) {
    const stops = this.plans.stopsOf(plan.id).map((row) => ({ ...row }));
    const nights = changes.filter((row) => row.type === 'nights' && row.place && row.nights >= 1 && row.nights <= 30);
    for (const row of nights) {
      const at = stops.find((st) => st.place.toLowerCase() === row.place.toLowerCase());
      if (at) at.nights = row.nights;
      else stops.push({ id: '', planId: plan.id, position: stops.length, place: row.place, nights: row.nights, stayName: '', nightlyPaise: 0 });
    }
    const days = this.plans.daysOf(plan, stops);
    const before = this.plans.stopsOf(plan.id);
    const when = (n: number, time: string) => `${days[n - 1].label}${time ? `, ${time}` : ''}`;
    const rows: (Change & { label: string })[] = [];
    for (const row of changes) {
      const blank = { itemId: '', day: 0, time: '', kind: 'Sight' as ItemKind, title: '', sub: '', place: '', nights: 0 };
      if (row.type === 'nights') {
        if (!nights.includes(row)) continue;
        const old = before.find((st) => st.place.toLowerCase() === row.place.toLowerCase());
        if (old?.nights === row.nights) continue;
        const count = `${row.nights} ${row.nights > 1 ? 'nights' : 'night'}`;
        rows.push({ ...blank, type: 'nights', place: old?.place ?? row.place, nights: row.nights, label: old ? `${old.place}: ${count} instead of ${old.nights}` : `Add ${row.place}, ${count}` });
        continue;
      }
      const item = codes.get(row.item);
      const dayOk = row.day >= 1 && row.day <= days.length;
      if (row.type === 'add' && row.title && dayOk) {
        rows.push({ ...blank, type: 'add', day: row.day, time: row.time, kind: row.kind, title: row.title, sub: row.sub, label: `Add ${row.title} · ${when(row.day, row.time)}` });
      } else if (row.type === 'remove' && item && !this.held(item)) {
        rows.push({ ...blank, type: 'remove', itemId: item.id, title: item.title, label: `Remove ${item.title}` });
      } else if (row.type === 'move' && item && !this.held(item) && dayOk && (row.day !== item.day || row.time !== item.time)) {
        rows.push({ ...blank, type: 'move', itemId: item.id, day: row.day, time: row.time, title: item.title, label: `Move ${item.title} to ${when(row.day, row.time)}` });
      }
    }
    return rows;
  }

  /** Applies the changes the traveler ticked, all in one go. */
  async apply(user: Actor, id: string, body: unknown) {
    this.plans.editable(user, id);
    const raw = obj(body, 'Changes').changes;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 12) throw new BadRequestException('Pick 1 to 12 changes');
    const changes = raw.map(parseChange);
    const before = this.snapshot(id);

    const nights = changes.filter((row) => row.type === 'nights');
    if (nights.length) {
      const stops = before.stops.map((row) => ({ ...row }));
      for (const row of nights) {
        const at = stops.find((st) => st.place.toLowerCase() === row.place.toLowerCase());
        if (at) at.nights = row.nights;
        else stops.push({ id: randomUUID(), planId: id, position: stops.length, place: row.place, nights: row.nights, stayName: '', nightlyPaise: 0 });
      }
      await this.plans.applyRoute(user, before.plan, stops);
    }
    const plan = this.planner.find('plans', (row) => row.id === id)!;
    const total = this.plans.daysOf(plan).length;
    const find = (itemId: string) => this.plans.itemsOf(id).find((row) => row.id === itemId && !this.held(row));

    await this.plans.dropItems(new Set(changes.filter((row) => row.type === 'remove' && find(row.itemId)).map((row) => row.itemId)));
    for (const row of changes) {
      const item = row.type === 'move' ? find(row.itemId) : undefined;
      if (!item) continue;
      const day = Math.min(row.day, total);
      await this.put(id, { ...item, day, time: row.time });
    }
    const seeds = changes
      .filter((row) => row.type === 'add')
      .map((row) => ({ day: Math.min(row.day, total), time: row.time, kind: row.kind, title: row.title, sub: row.sub, pricePaise: 0, booking: 'none' as const, source: 'ai' as const }));
    const pinned = await this.plans.pinned(seeds, this.plans.answersOf(plan), this.plans.stopsOf(id));
    for (const seed of pinned) await this.put(id, this.newItem(user, id, seed));
    return this.done(user, id, before);
  }

  /** Reads a pasted email, ticket or screenshot and says where each booking goes. Nothing is stored. */
  async readBookings(user: Actor, id: string, body: unknown) {
    const plan = this.plans.editable(user, id);
    const input = obj(body, 'Booking');
    const said = text(input.text, 'Email', 20_000);
    if (!said && !input.dataUrl) throw new BadRequestException('Paste the confirmation or add the file');
    const file = input.dataUrl ? decodeUpload(input.dataUrl) : undefined;
    let found: FoundBooking[] = [];
    let source = 'text';
    if (this.ai.configured()) {
      this.limit.take(`ai-booking:${user.id}`, 8, undefined, slowDown);
      await this.allowance.check(user.id);
      try {
        const answers = this.plans.answersOf(plan);
        found = await this.allowance.use(user.id, () => this.ai.bookings(said, file, { destination: plan.destination, when: answers.dateMode === 'specific' ? `starting ${plan.startDate}, ${answers.days} days, ${peopleText(answers)}` : `${answers.days} days in ${plan.month}` }));
        source = 'ai';
      } catch (error) {
        this.ai.warn('Reading bookings', error);
      }
    }
    if (source === 'text') found = plainBooking(said);
    return { source, ...this.placeFound(plan, found) };
  }

  /** Says which day of a trip each booking belongs on. Without a trip, every day is 0. */
  placeFound(plan: TripPlan | null, found: FoundBooking[]) {
    const days = plan ? this.plans.daysOf(plan) : [];
    const dates = found.map((row) => row.date).filter(Boolean).sort();
    const first = dates[0] ?? '';
    const flexible = !plan || plan.dateMode === 'flexible';
    const today = new Date().toISOString().slice(0, 10);
    // Offer to move the trip when it has no dates yet, or when a booking starts before it does.
    const startDate = plan && first >= today && first && (flexible || first < plan.startDate) ? first : '';
    return {
      startDate,
      startLabel: startDate ? dayLabel(startDate).label : '',
      bookings: found.map((row) => {
        const n = row.date && !flexible ? daysBetween(plan.startDate, row.date) + 1 : 0;
        const nights = row.kind === 'Stay' && row.date && row.endDate ? daysBetween(row.date, row.endDate) : 0;
        return {
          kind: row.kind,
          title: titleOf(row),
          sub: [row.carrier, row.number].filter(Boolean).join(' ') || row.address,
          reference: row.reference,
          date: row.date,
          dateLabel: row.date ? dayLabel(row.date).label : '',
          time: row.time,
          endTime: row.endTime,
          nights: nights >= 1 && nights <= 30 ? nights : row.kind === 'Stay' ? 1 : 0,
          from: row.from,
          to: row.to,
          carrier: row.carrier,
          number: row.number,
          /** 0: the date is not on this trip, so the traveler picks a day. */
          day: n >= 1 && n <= days.length ? n : 0,
        };
      }),
    };
  }

  /** Files bookings on their days, with the ticket on each. Something waiting to be booked is filled in, not doubled. */
  async saveBookings(user: Actor, id: string, body: unknown) {
    this.plans.editable(user, id);
    const input = obj(body, 'Bookings');
    if (!Array.isArray(input.bookings) || input.bookings.length === 0 || input.bookings.length > 12) throw new BadRequestException('Add 1 to 12 bookings');
    const startDate = input.startDate ? parseStartDate({ startDate: input.startDate }) : '';
    const ticket = input.file ? obj(input.file, 'File') : null;
    if (ticket) decodeUpload(ticket.dataUrl);
    const before = this.snapshot(id);
    const plan = startDate ? { ...before.plan, dateMode: 'specific' as const, startDate } : before.plan;
    const total = this.plans.daysOf(plan).length;
    const rows = input.bookings.map((raw) => {
      const row = obj(raw, 'Booking');
      const date = typeof row.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && plan.dateMode !== 'flexible' ? daysBetween(plan.startDate, row.date) + 1 : 0;
      const day = Number(row.day) >= 1 ? Number(row.day) : date;
      if (day < 1 || day > total) throw new BadRequestException(`Pick a day for ${typeof row.title === 'string' && row.title ? row.title.slice(0, 80) : 'each booking'}`);
      return { ...parseNewItem({ ...row, day, booking: 'attached', source: 'search' }), itemId: text(row.itemId, 'Item', 64) };
    });
    if (startDate) await this.plans.setDates(user, id, { startDate });
    const saved: string[] = [];
    for (const row of rows) {
      const { booking: _booking, itemId, ...fields } = row;
      const items = this.plans.itemsOf(id);
      // A changed booking takes the place of the old one, whatever day that was on.
      const same = items.find((item) => itemId && item.id === itemId && item.kind === row.kind && !saved.includes(item.id)) ?? items.find((item) => !saved.includes(item.id) && item.kind === row.kind && item.day === row.day && (item.booking === 'to_book' || (!!row.confirmation && item.confirmation === row.confirmation && item.title === row.title)));
      const item: PlanItem = same
        ? { ...same, day: row.day, title: row.title, sub: row.sub || same.sub, time: row.time || same.time, confirmation: row.confirmation || same.confirmation, note: row.note || same.note, details: { ...same.details, ...row.details }, ref: row.kind === 'Stay' ? '' : same.ref, booking: 'attached', ...(row.placeId ? { placeId: row.placeId, lat: row.lat, lng: row.lng, address: row.address, mapsUrl: row.mapsUrl, photoName: row.photoName } : {}) }
        : { ...this.newItem(user, id, { ...fields, booking: 'attached' }) };
      await this.put(id, item);
      saved.push(item.id);
    }
    // Files are stored after everything is on the plan, so a full disk cannot lose a booking.
    if (ticket) for (const itemId of saved.slice(0, 4)) await this.plans.addFile(user, id, { itemId }, ticket);
    return this.done(user, id, before);
  }

  async undo(user: Actor, id: string, body: unknown) {
    this.plans.editable(user, id);
    const token = (body as { token?: unknown } | null)?.token;
    const kept = typeof token === 'string' ? this.undoable.get(token) : undefined;
    if (!kept || kept.planId !== id || kept.userId !== user.id || kept.until < Date.now()) throw new NotFoundException('It is too late to undo that');
    const { before, after } = kept;
    const now = new Map(this.plans.itemsOf(id).map((row) => [row.id, row]));
    const old = new Map(before.items.map((row) => [row.id, row]));
    const then = new Map(after.items.map((row) => [row.id, row]));
    // Only what this change touched goes back; what a partner did since stays, unless it was the same item.
    const back = before.items.filter((row) => !then.has(row.id) || JSON.stringify(then.get(row.id)) !== JSON.stringify(row));
    if (back.some((row) => then.has(row.id) && !now.has(row.id))) throw new ConflictException('The trip has changed since. Undo is not possible any more');
    this.undoable.delete(token as string);
    if (JSON.stringify(before.stops) !== JSON.stringify(after.stops)) await this.plans.putStops(id, before.stops);
    if (before.plan.startDate !== after.plan.startDate || before.plan.dateMode !== after.plan.dateMode || before.plan.lengthLabel !== after.plan.lengthLabel) {
      const { startDate, dateMode, month, lengthLabel } = before.plan;
      await this.planner.put('plans', { ...this.planner.find('plans', (row) => row.id === id)!, startDate, dateMode, month, lengthLabel });
    }
    await this.plans.dropItems(new Set(after.items.filter((row) => !old.has(row.id)).map((row) => row.id)));
    if (back.length) await this.planner.put('items', back);
    return this.plans.open(user, id);
  }

  private snapshot(id: string): Snapshot {
    // Rows are replaced on every write, never changed in place, so holding them is enough.
    return { plan: this.planner.find('plans', (row) => row.id === id)!, stops: this.plans.stopsOf(id), items: this.plans.itemsOf(id) };
  }

  private async done(user: Actor, id: string, before: Snapshot) {
    const undo = randomUUID();
    const now = Date.now();
    for (const [key, row] of this.undoable) if (row.until < now || this.undoable.size > 500) this.undoable.delete(key);
    this.undoable.set(undo, { planId: id, userId: user.id, until: now + undoMinutes * 60_000, before, after: this.snapshot(id) });
    return { ...(await this.plans.open(user, id)), undo };
  }

  private newItem(user: Actor, planId: string, seed: Partial<PlanItem> & Pick<PlanItem, 'day' | 'kind' | 'title'>): PlanItem {
    return {
      time: '', sub: '', pricePaise: 0, booking: 'none', partner: '', confirmation: '', source: 'search', ref: '',
      placeId: '', lat: null, lng: null, address: '', mapsUrl: '', photoName: '', note: '', details: {},
      ...seed,
      id: randomUUID(),
      planId,
      position: 999,
      addedBy: user.id,
      createdAt: new Date().toISOString(),
    };
  }

  /** Saves an item in time order on its day. */
  private put(planId: string, item: PlanItem) {
    return this.planner.put('items', this.plans.byTime(this.plans.itemsOf(planId).filter((row) => row.day === item.day), item));
  }
}

function parseChange(value: unknown): Change {
  const row = obj(value, 'Change');
  const type = oneOf(row.type, ['add', 'remove', 'move', 'nights'] as const, 'Change');
  const time = text(row.time, 'Time', 5);
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new BadRequestException('Times look like 09:30');
  return {
    type,
    itemId: text(row.itemId, 'Item', 64, { required: type === 'remove' || type === 'move' }),
    day: type === 'add' || type === 'move' ? int(row.day, 'Day', 1, 60) : 0,
    time,
    kind: type === 'add' ? oneOf(row.kind, itemKinds, 'Kind') : 'Sight',
    title: text(row.title, 'Title', 160, { required: type === 'add' }),
    sub: text(row.sub, 'Details', 240),
    place: text(row.place, 'Place', 80, { required: type === 'nights' }),
    nights: type === 'nights' ? int(row.nights, 'Nights', 1, 30) : 0,
  };
}

function titleOf(row: FoundBooking) {
  if (row.title) return row.title;
  if (row.from && row.to) return `${row.from} to ${row.to}`;
  return { Flight: 'Flight', Stay: 'Stay', Train: 'Train', Ferry: 'Ferry', Commute: 'Transfer', Activity: 'Activity', Food: 'Restaurant' }[row.kind];
}

/** Without the AI: just the code, so the traveler types the rest. */
function plainBooking(said: string): FoundBooking[] {
  const stay = /\b(hotel|check-?in|resort|hostel|nights?)\b/i.test(said) && !/\bPNR\b|\bflight\b/i.test(said);
  const read = readBookingText(stay ? 'stay' : 'flight', said);
  if (!read.reference) return [];
  const number = 'out' in read ? (read.out?.number ?? '') : '';
  return [{ kind: stay ? 'Stay' : 'Flight', reference: read.reference, title: '', date: '', time: '', endDate: '', endTime: '', from: '', to: '', carrier: '', number, address: '' }];
}

