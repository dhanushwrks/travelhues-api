import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { int, obj, oneOf, text } from '../commerce/commerce.parse.js';
import { decodeUpload } from '../http/uploads.js';
import { RateLimit } from '../maps/rate-limit.js';
import { AiAllowance } from './ai-allowance.js';
import { stayOfNight, type DayEnd } from './day-base.js';
import { hopBetween } from './planner.areas.js';
import { addDays, dayLabel, daysBetween, peopleText } from './plan-builder.js';
import { destinations } from './planner.catalog.js';
import { isLeg, isTicket, landsAfter, leavesInTheNight, takesAway } from './getting-there.js';
import { countriesIn, countryOf, homeOfArea, leavesFrom, routeProblem, turnNight } from './trip-route.js';
import { maxTripDays, parseNewItem, parseStartDate } from './planner.parse.js';
import { shiftProgress } from './trip-mode.js';
import { inTime, keepsThePast, leftToday, parseClock, stillPossible, underWay, type UnderWay } from './under-way.js';
import { PlannerService } from './planner.service.js';
import { PlannerStore } from './planner.store.js';
import { itemKinds, type ItemKind, type PlanItem, type PlanStop, type TripPlan } from './planner.types.js';
import { readBookingText, readWishText, TripAi, type AskChange, type FoundBooking } from './trip-ai.js';

type Actor = { id: string };

/** One proposed change, with real ids and a line to show. The app sends back the ones to apply. */
export type Change = {
  type: AskChange['type'];
  itemId: string;
  /** The place on the route it is about. For `addPlace`: the one it comes after, or '' for the end. */
  stopId: string;
  day: number;
  time: string;
  kind: ItemKind;
  title: string;
  sub: string;
  place: string;
  country: string;
  nights: number;
};

const routeTypes: AskChange['type'][] = ['nights', 'addPlace', 'removePlace', 'overnight'];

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
    const over = this.plans.over(plan);
    const toBook = over ? [] : this.plans.itemsOf(id).filter((row) => row.booking === 'to_book' && !row.details?.leg).map((row) => `book ${row.title} on day ${row.day}`);
    const open = [...missing, ...toBook];
    const now = underWay(this.planner, id, view.days, parseClock(input.now));
    const left = now ? leftToday(now, this.plans.itemsOf(id)) : [];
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
            route: view.stops.map((row, i) => `[s${i + 1}] ${row.place}, ${row.country}, ${row.dayTrip ? 'day trip' : `${row.nights} ${row.nights === 1 ? 'night' : 'nights'}`}${row.overnight ? ', reached by an overnight journey' : ''}`).join('; '),
            days: view.days.filter((day) => !day.homeward).map((day) => ({
              n: day.n,
              label: day.label,
              place: day.home ? `leaving home in the evening for ${day.overnight}` : [day.place, ...day.trips.map((row) => `day trip to ${row.place}`), ...(day.overnight ? [`overnight to ${day.overnight}`] : []), ...(day.leaves ? [`leaves that night for the ${day.leaves.kind.toLowerCase()} at ${day.leaves.time}${this.ends(day).to ? '' : ', no hotel needed'}`] : [])].join(', '),
              ...this.ends(day),
              items: items.filter((row) => row.day === day.n).map((row) => `[${codeOf.get(row.id)}] ${row.time ? `${row.time} ` : ''}${row.kind === 'Note' ? 'Note: ' : ''}${row.title}${this.held(row) ? ' (booked)' : row.booking === 'to_book' ? ' (not booked yet)' : ''}${now?.visits.has(row.id) ? ` (${now.visits.get(row.id)})` : ''}`),
            })),
            open,
            ...(over ? { over } : {}),
            ...(now ? { now: { day: now.day, time: now.time, last: this.lastSeen(id, now), next: left.map((row) => `${row.time ? `${row.time} ` : ''}${row.title}`).join(', ') } } : {}),
            entry: view.entries.length ? `${view.entries.map((row) => `${view.entries.length > 1 ? `${row.countryName}: ` : ''}${row.headline}. ${row.summary}`).join(' ')} Checklist: ${view.checks.map((row) => row.title).join(', ')}` : '',
          },
          message,
          history,
          input.day === undefined ? 0 : int(input.day, 'Day', 0, 60),
        ));
        return { source: 'ai', answer, changes: await this.placed(plan, this.proposals(plan, codes, changes, now)) };
      } catch (error) {
        this.ai.warn('Niya', error);
      }
    }
    // Still useful without the AI: the one thing we always know.
    if (now) {
      const next = left.length ? `Still on today's plan: ${left.slice(0, 4).map((row) => `${row.title}${row.time ? ` at ${row.time}` : ''}`).join('; ')}.` : "Nothing more is planned today.";
      return { source: 'builtin', answer: `Niya is not available right now. ${next} For emergency numbers, tap Help on the Today page.`, changes: [] };
    }
    if (over) return { source: 'builtin', answer: 'Niya is not available right now. You can still add what you did to any day, and photos in your journal.', changes: [] };
    const todo = open.length ? `Still to sort on this trip: ${open.join('; ')}.` : 'Everything on this trip is sorted.';
    return { source: 'builtin', answer: `Niya is not available right now. ${todo}`, changes: [] };
  }

  /**
   * The route after one change, or null when it cannot be done. Apps from
   * before 2027 send only a place name with new nights.
   */
  private rerouted(stops: PlanStop[], change: Change): { stops: PlanStop[]; free: 'before' | 'here' | null } | null {
    const named = stops.findIndex((st) => st.place.toLowerCase() === change.place.toLowerCase());
    const k = change.stopId ? stops.findIndex((st) => st.id === change.stopId) : change.type === 'nights' ? named : -1;
    const rows = stops.map((row) => ({ ...row }));
    if (change.type === 'removePlace') return k < 0 || rows.length < 2 ? null : { stops: rows.filter((_, i) => i !== k), free: null };
    if (change.type === 'overnight') return k < 0 ? null : turnNight(rows, k, change.nights > 0);
    if (change.type === 'nights' && k >= 0) {
      rows[k].nights = change.nights;
      return { stops: rows, free: null };
    }
    if (!change.place || rows.length >= 12) return null;
    const trip = countriesIn(stops);
    const country = countryOf(change.place, change.country || (trip.length ? '' : homeOfArea(change.place)), trip);
    const fresh: PlanStop = { id: randomUUID(), planId: stops[0]?.planId ?? '', position: 0, place: change.place, nights: change.nights, stayName: '', nightlyPaise: 0, country, overnight: false, early: '' };
    rows.splice(k < 0 ? rows.length : k + 1, 0, fresh);
    return { stops: rows, free: null };
  }

  /** Where they were last, by what they ticked today. */
  private lastSeen(id: string, now: UnderWay) {
    const seen = this.plans.itemsOf(id).filter((row) => row.day === now.day && now.visits.get(row.id) === 'visited');
    const at = (itemId: string) => this.planner.find('visits', (row) => row.itemId === itemId)?.markedAt ?? '';
    return seen.sort((a, b) => at(b.id).localeCompare(at(a.id)))[0]?.title ?? '';
  }

  /** Where a day starts and ends, and how long it is on the road, in a few words for Niya. */
  private ends(day: ReturnType<PlannerService['view']>['days'][number]) {
    const name = (end: DayEnd) => `${end.title}${end.booked ? ' (booked)' : ' (not booked)'}`;
    const ways = [day.start?.options[0], ...day.hops.map((row) => row.options[0]), day.end?.options[0]].flatMap((row) => (row ? minutesIn(row.sub) : []));
    const total = ways.reduce((a, b) => a + b, 0);
    return { from: day.start ? name(day.start) : '', to: day.end && day.end.itemId !== day.start?.itemId ? name(day.end) : '', road: total ? `${total} min on the road` : '' };
  }

  /**
   * Our own look at the places Niya wants to add: on the map, not on top of a
   * booking, and how far from what is next to them.
   */
  private async placed(plan: TripPlan, rows: (Change & { label: string })[]) {
    const adds = rows.filter((row) => row.type === 'add');
    // When the route changes too, the days are not these any more.
    if (!adds.length || rows.some((row) => routeTypes.includes(row.type))) return rows;
    const days = this.plans.daysOf(plan);
    const gone = new Set(rows.filter((row) => row.type === 'remove' || row.type === 'move').map((row) => row.itemId));
    const items = this.plans.itemsOf(plan.id).filter((row) => !gone.has(row.id));
    const seeds = adds.map((row) => ({ day: row.day, time: row.time, kind: row.kind, title: row.title, sub: row.sub, pricePaise: 0, booking: 'none' as const, source: 'ai' as const }));
    const found = await this.plans.pinned(seeds, this.plans.answersOf(plan), this.plans.stopsOf(plan.id));
    return rows.map((row) => {
      const i = adds.indexOf(row);
      if (i < 0) return row;
      const clash = !!row.time && items.some((item) => item.day === row.day && this.held(item) && item.kind !== 'Stay' && !!item.time && Math.abs(minuteOf(item.time) - minuteOf(row.time)) < 60);
      const time = clash ? '' : row.time;
      const { lat = null, lng = null } = found[i] as { lat?: number | null; lng?: number | null };
      const item = { ...this.newItem({ id: '' } as Actor, plan.id, { day: row.day, kind: row.kind, title: row.title }), time, lat, lng };
      const day = this.plans.bySpot(items, days, item);
      const at = day.findIndex((other) => other.id === item.id);
      const before = day.slice(0, at).findLast((other) => other.kind !== 'Note') ?? stayOfNight(items, days, row.day - 1);
      const [way] = before && !['Flight', 'Train', 'Ferry', 'Commute'].includes(before.kind) ? hopBetween({ name: before.title, lat: before.lat, lng: before.lng }, { name: row.title, lat, lng }, days[row.day - 1]?.country || undefined) : [];
      return {
        ...row,
        time,
        label: `Add ${row.title} · ${days[row.day - 1].label}${time ? `, ${time}` : ''}`,
        way: way && before ? `${way.mode}, ${way.sub.replace(' without traffic', '')} from ${before.title}` : '',
        unsure: this.plans.unknown(row.title, days[row.day - 1]?.place ?? ''),
      };
    });
  }

  /** Drops what cannot be done and says the rest in words. */
  private proposals(plan: TripPlan, codes: Map<string, PlanItem>, changes: AskChange[], now: UnderWay | null = null) {
    const before = this.plans.stopsOf(plan.id);
    const blank = { itemId: '', stopId: '', day: 0, time: '', kind: 'Sight' as ItemKind, title: '', sub: '', place: '', country: '', nights: 0 };
    const nightsText = (n: number) => `${n} ${n > 1 ? 'nights' : 'night'}`;
    let stops = before;
    const route = new Map<AskChange, Change & { label: string }>();
    for (const row of changes) {
      if (!routeTypes.includes(row.type) || row.nights < 0 || row.nights > 30) continue;
      const code = /^s(\d+)$/.exec(row.item);
      const named = before.filter((st) => st.place.toLowerCase() === row.place.toLowerCase());
      // Two visits to one place: without the code we would be guessing.
      const at = code ? before[Number(code[1]) - 1] : row.type !== 'addPlace' && named.length === 1 ? named[0] : undefined;
      if (!at && row.type !== 'addPlace' && (row.type !== 'nights' || named.length || !row.place || row.nights < 1)) continue;
      const change: Change = { ...blank, type: row.type === 'nights' && !at ? 'addPlace' : row.type, stopId: at?.id ?? '', place: row.type === 'addPlace' ? row.place : (at?.place ?? row.place), country: row.type === 'addPlace' ? (row.country ?? '') : '', nights: row.nights };
      if (change.type === 'nights' && at!.nights === row.nights) continue;
      if (change.type === 'overnight' && (at!.overnight ?? false) === row.nights > 0) continue;
      const next = this.rerouted(stops, change);
      if (!next || routeProblem(next.stops)) continue;
      if (now && !keepsThePast(now, this.plans.daysOf(plan, before), this.plans.daysOf(plan, next.stops))) continue;
      stops = next.stops.map((st, position) => ({ ...st, position }));
      const again = change.type !== 'addPlace' && before.filter((st) => st.place === at!.place).length > 1 ? ` (${before.filter((st, i) => st.place === at!.place && i <= before.indexOf(at!)).length === 1 ? 'first' : 'later'} visit)` : '';
      const label = {
        nights: () => (row.nights ? `${at!.place}${again}: ${nightsText(row.nights)} instead of ${at!.nights}` : `${at!.place}${again}: a day trip, no night`),
        addPlace: () => `Add ${change.place}${at ? ` after ${at.place}` : ''}, ${row.nights ? nightsText(row.nights) : 'as a day trip'}`,
        removePlace: () => `Take ${at!.place}${again} off the route`,
        overnight: () => (row.nights ? `Travel to ${at!.place}${again} overnight` : `Travel to ${at!.place}${again} by day`),
      }[change.type as 'nights' | 'addPlace' | 'removePlace' | 'overnight']();
      route.set(row, { ...change, label });
    }
    const days = this.plans.daysOf(plan, stops);
    const when = (n: number, time: string) => `${days[n - 1].label}${time ? `, ${time}` : ''}`;
    const rows: (Change & { label: string })[] = [];
    for (const asked of changes) {
      const known = route.get(asked);
      const row = now ? inTime(now, asked) : asked;
      if (known) rows.push(known);
      if (routeTypes.includes(row.type)) continue;
      const item = codes.get(row.item);
      if (now && !stillPossible(now, row, item)) continue;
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

    // One at a time: each needs the days as they are after the one before it.
    for (const row of changes.filter((item) => routeTypes.includes(item.type))) {
      const plan = this.planner.find('plans', (item) => item.id === id)!;
      const now = this.plans.stopsOf(id);
      const next = this.rerouted(now, row);
      if (!next) throw new ConflictException('Your route has changed since. Ask again');
      if (next.free) await this.plans.freeNight(plan, now.findIndex((st) => st.id === row.stopId), next.free);
      await this.plans.applyRoute(user, plan, next.stops);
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
    await this.plans.changed(user, id, changes.length > 1 ? `${changes.length} changes with Niya` : changes[0].type === 'add' ? `Added ${changes[0].title} with Niya` : 'A change with Niya');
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
        found = await this.allowance.use(user.id, () => this.ai.bookings(said, file, { destination: countriesIn(this.plans.stopsOf(id)).join(', ') || plan.destination, when: answers.dateMode === 'specific' ? `starting ${plan.startDate}, ${answers.days} days, ${peopleText(answers)}` : `${answers.days} days in ${plan.month}` }));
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
    const startDate = plan && first && (flexible ? first >= today : first < plan.startDate && (first >= today || plan.startDate < today)) ? first : '';
    const dayOn = (date: string) => (date && plan && !flexible ? daysBetween(plan.startDate, date) + 1 : 0);
    const rows = found.map((row) => ({ kind: row.kind, title: titleOf(row), time: row.time, day: dayOn(row.date), code: row.reference }));
    const after = plan ? this.afterTrip(plan, rows) : '';
    const last = plan ? (after ? days.length + 1 : this.plans.dayCount(plan)) : 0;
    return {
      startDate,
      startLabel: startDate ? dayLabel(startDate).label : '',
      bookings: found.map((row) => {
        const n = dayOn(row.date);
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
          ...(daysOn(row) ? { arriveDay: daysOn(row) } : {}),
          /** 0: the date is not on this trip, so the traveler picks a day. */
          day: n >= 1 && n <= (row.kind === 'Stay' ? days.length : last) ? n : 0,
          /** The day after the trip: they leave in the `night`, or the trip gets a `day` longer. */
          ...(after && n === days.length + 1 && row.kind !== 'Stay' ? { after } : {}),
        };
      }),
    };
  }

  /**
   * What a way home on the day after the last one does. `night`: it leaves after
   * midnight, so the last day stays the last and nobody needs a hotel. `day`:
   * they are there one night longer. '': nothing to do, or no such booking.
   */
  private afterTrip(plan: TripPlan, rows: { kind: string; title: string; time: string; day: number; code: string; itemId?: string }[], stops = this.plans.stopsOf(plan.id)): '' | 'night' | 'day' {
    const last = this.plans.daysOf(plan, stops).length;
    const ways = rows.filter((row) => row.day === last + 1 && takesAway(row));
    if (!ways.length || last < 2) return '';
    // Not the one that a changed booking replaces.
    const items = this.plans.itemsOf(plan.id).filter((item) => !rows.some((row) => (row.itemId ? row.itemId === item.id : !!row.code && row.code === item.confirmation)));
    // On their way since the day before: a change of planes, or home the next morning.
    const left = items.some((row) => row.day === last && !isLeg(row) && isTicket(row, true)) || rows.some((row) => row.day === last && takesAway(row));
    if (left || ways.some(leavesInTheNight)) return 'night';
    if (items.some((row) => row.day === last + 1 && takesAway(row))) return '';
    return last < maxTripDays ? 'day' : '';
  }

  /** One night more in the last place. What they do on the last day stays on its date. */
  private async stayLonger(user: Actor, id: string, before: Snapshot, last: number) {
    const from = leavesFrom(before.stops);
    await this.plans.applyRoute(user, before.plan, before.stops.map((row) => (row.id === from?.id ? { ...row, nights: row.nights + 1 } : row)));
    const kept = before.items.filter((row) => row.day === last && !isLeg(row));
    if (kept.length) await this.planner.put('items', kept);
    await this.planner.put('plans', { ...this.planner.find('plans', (row) => row.id === id)!, dayTitles: before.plan.dayTitles ?? {} });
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
    // Their flight leaves the evening before the trip and lands on its first day. The trip gets that night in
    // front, so every hotel and every day keeps its date.
    const nightOut = !!startDate && before.plan.dateMode !== 'flexible' && startDate === addDays(before.plan.startDate, -1) && !before.stops[0]?.overnight && input.bookings.some((raw) => {
      const row = obj(raw, 'Booking');
      return row.kind === 'Flight' && row.date === startDate && landsAfter({ kind: 'Flight', time: String(row.time ?? ''), details: (row.details ?? {}) as PlanItem['details'] }) > 0;
    });
    const route = nightOut ? before.stops.map((row, i) => (i ? row : { ...row, overnight: true })) : before.stops;
    // With the day they get home on, when they travel through the night.
    const last = this.plans.daysOf(plan, route).length;
    const dayFor = (row: Record<string, unknown>) => {
      const date = typeof row.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && plan.dateMode !== 'flexible' ? daysBetween(plan.startDate, row.date) + 1 : 0;
      return Number(row.day) >= 1 ? Number(row.day) : date;
    };
    const after = this.afterTrip(plan, input.bookings.map((raw) => {
      const row = obj(raw, 'Booking');
      return { kind: String(row.kind), title: String(row.title ?? ''), time: String(row.time ?? ''), day: dayFor(row), code: String(row.confirmation ?? ''), itemId: String(row.itemId ?? '') };
    }), route);
    const total = after ? last + 1 : last + this.plans.dayCount(before.plan) - this.plans.daysOf(before.plan, before.stops).length;
    const rows = input.bookings.map((raw) => {
      const row = obj(raw, 'Booking');
      const day = dayFor(row);
      if (day < 1 || day > total) throw new BadRequestException(`Pick a day for ${typeof row.title === 'string' && row.title ? row.title.slice(0, 80) : 'each booking'}`);
      return { ...parseNewItem({ ...row, day, booking: 'attached', source: 'search' }), itemId: text(row.itemId, 'Item', 64) };
    });
    if (nightOut) await this.plans.applyRoute(user, before.plan, route);
    if (startDate) await this.plans.setDates(user, id, { startDate });
    if (after === 'day') await this.stayLonger(user, id, this.snapshot(id), last);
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
    await this.plans.changed(user, id, saved.length === 1 ? `Booked: ${rows[0].title}` : `Added ${saved.length} bookings`);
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
    if (before.plan.startDate !== after.plan.startDate || before.plan.dateMode !== after.plan.dateMode || before.plan.lengthLabel !== after.plan.lengthLabel || before.plan.title !== after.plan.title || JSON.stringify(before.plan.dayTitles ?? {}) !== JSON.stringify(after.plan.dayTitles ?? {})) {
      const { startDate, dateMode, month, lengthLabel, title, dayTitles } = before.plan;
      await this.planner.put('plans', { ...this.planner.find('plans', (row) => row.id === id)!, startDate, dateMode, month, lengthLabel, dayTitles: dayTitles ?? {}, ...(before.plan.title === after.plan.title ? {} : { title }) });
      if (after.plan.dateMode !== 'flexible') await shiftProgress(this.planner, id, after.plan.startDate, startDate);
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

  /** Saves an item in time order on its day, or without a time where it is on the way. */
  private put(planId: string, item: PlanItem) {
    const plan = this.planner.find('plans', (row) => row.id === planId);
    return this.planner.put('items', this.plans.bySpot(this.plans.itemsOf(planId), plan ? this.plans.daysOf(plan) : [], item));
  }
}

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** "3.2 km, about 1 h 10 min" as minutes. */
const minutesIn = (text: string) => {
  const row = /about (?:(\d+) h)?\s?(?:(\d+) min)?/.exec(text);
  return row ? Number(row[1] ?? 0) * 60 + Number(row[2] ?? 0) : [];
};

function parseChange(value: unknown): Change {
  const row = obj(value, 'Change');
  const type = oneOf(row.type, ['add', 'remove', 'move', 'nights', 'addPlace', 'removePlace', 'overnight'] as const, 'Change');
  const time = text(row.time, 'Time', 5);
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new BadRequestException('Times look like 09:30');
  return {
    type,
    itemId: text(row.itemId, 'Item', 64, { required: type === 'remove' || type === 'move' }),
    stopId: text(row.stopId, 'Place', 64, { required: type === 'removePlace' || type === 'overnight' }),
    day: type === 'add' || type === 'move' ? int(row.day, 'Day', 1, 60) : 0,
    time,
    kind: type === 'add' ? oneOf(row.kind, itemKinds, 'Kind') : 'Sight',
    title: text(row.title, 'Title', 160, { required: type === 'add' }),
    sub: text(row.sub, 'Details', 240),
    place: text(row.place, 'Place', 80, { required: type === 'nights' || type === 'addPlace' }),
    country: text(row.country, 'Country', 80),
    nights: routeTypes.includes(type) && type !== 'removePlace' ? int(row.nights, 'Nights', 0, 30) : 0,
  };
}

/** How many days after it leaves a journey lands, when the confirmation says so. */
function daysOn(row: FoundBooking) {
  if (row.kind === 'Stay' || row.kind === 'Activity' || row.kind === 'Food' || !row.date || !row.endDate) return 0;
  const days = daysBetween(row.date, row.endDate);
  return days >= 1 && days <= 3 ? days : 0;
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

