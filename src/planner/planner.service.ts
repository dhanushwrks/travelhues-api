import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { cleanFileName, decodeUpload, fileSignatureOk, filesDir, signFile } from '../http/uploads.js';
import { RateLimit } from '../maps/rate-limit.js';
import { PlacesSearch } from '../reels/places-search.js';
import { destinationCountry, entryGuide, planChecks } from './entry-rules.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { addDays, buildPlan, builtInDraft, dayLabel, daysFromStops, draftView, monthOf, type SeedItem } from './plan-builder.js';
import { areasFor, hopBetween, movesBetween, type Area } from './planner.areas.js';
import { activityFor, destinations, offersFor, quotesFor, spotsFor, systemTemplates } from './planner.catalog.js';
import { maxTripDays, parseAnswers, parseBookingRead, parseCreatePlan, parseDraftRequest, parseItemPatch, parseNewItem, parseNights, parseRoute, parseStartDate } from './planner.parse.js';
import { confidentMatch } from '../reels/places-search.js';
import { flightOptions, stayOptions } from './travel-options.js';
import { readBookingText, TripAi } from './trip-ai.js';
import { requireMockPayments } from '../commerce/payments.js';
import { PlannerStore } from './planner.store.js';
import { rupeesOf, type Answers, type PlanFile, type PlanItem, type PlanStop, type TripPlan, type TripTemplate } from './planner.types.js';

type Actor = { id: string };

const maxFilesPerItem = 8;
const fileLinkSeconds = 600;
/** Google lookups when a drafted plan is saved, so its places land on the map. */
const maxPinned = 20;
const transport = new Set(['Flight', 'Train', 'Ferry', 'Commute']);
const slowDown = 'That is a lot of requests. Try again in a minute.';

/** Traveler side: catalog, trip templates, plans, days, bookings and checks. */
@Injectable()
export class PlannerService {
  constructor(
    private readonly planner: PlannerStore,
    private readonly store: StoreService,
    private readonly google: PlacesSearch,
    private readonly limit: RateLimit,
    private readonly ai: TripAi,
  ) {}

  private readonly logger = new Logger(PlannerService.name);

  /** Passport used for entry rules: the profile's country, Indian when unset (the app launches in India). */
  private passportOf(userId?: string) {
    const profile = userId ? this.store.getProfiles().find((row) => row.id === userId) : undefined;
    return { passport: (profile?.country || 'IN').toUpperCase(), assumed: !profile?.country };
  }

  entry(destination: string, passport: string | undefined, userId?: string) {
    const own = this.passportOf(userId);
    const guide = entryGuide(destination, passport || own.passport);
    if (!guide) throw new NotFoundException('We do not have entry rules for that place yet');
    return { ...guide, passportAssumed: !passport && own.assumed };
  }

  // ── Catalog ───────────────────────────────────────────────────────────────

  destinationsView() {
    return destinations.map((item) => ({
      name: item.name,
      cover: item.cover,
      airports: item.airports,
      stops: item.stops.map((st) => ({ place: st.place, nights: st.nights, stay: st.stay, nightly: st.nightly })),
      sub: item.stops.map((st) => st.place).join(', '),
    }));
  }

  private profiles() {
    return new Map(this.store.getProfiles().map((profile) => [profile.id, profile]));
  }

  liveTemplates(): TripTemplate[] {
    const profiles = this.profiles();
    const creatorRows = this.planner.filter('templates', (row) => {
      if (row.status !== 'live' || !row.creatorId) return false;
      const owner = profiles.get(row.creatorId);
      return !!owner && !owner.disabled && !owner.deletedAt;
    });
    return [...creatorRows, ...systemTemplates];
  }

  template(id: string): TripTemplate {
    const found = systemTemplates.find((row) => row.id === id || row.slug === id) ?? this.planner.find('templates', (row) => row.id === id || row.slug === id);
    if (!found || found.status === 'archived') throw new NotFoundException('That trip was not found');
    return found;
  }

  private creatorCard(profile: Profile | undefined) {
    if (!profile) return null;
    return {
      id: profile.id,
      username: profile.username,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl ?? '',
      headline: (profile as { headline?: string }).headline ?? '',
    };
  }

  /** Drafts are private: only the creator, or a traveler it was made for, can open one. */
  private requireVisible(template: TripTemplate, userId?: string) {
    if (template.status === 'live' || (userId && template.creatorId === userId)) return;
    const given = userId && this.planner.find('unlocks', (row) => row.templateId === template.id && row.userId === userId);
    if (!given) throw new NotFoundException('That trip was not found');
  }

  unlocked(template: TripTemplate, userId?: string) {
    if (template.pricePaise === 0) return true;
    if (!userId) return false;
    if (template.creatorId === userId) return true;
    return !!this.planner.find('unlocks', (row) => row.templateId === template.id && row.userId === userId);
  }

  cardView(template: TripTemplate, profiles = this.profiles()) {
    const creator = template.creatorId ? this.creatorCard(profiles.get(template.creatorId)) : null;
    const days = template.dayPlan.length || template.stops.reduce((a, b) => a + b.nights, 0) + 1;
    return {
      id: template.id,
      slug: template.slug,
      title: template.title,
      country: template.country,
      places: template.places,
      cover: template.cover,
      mood: template.mood,
      days,
      price: rupeesOf(template.pricePaise),
      source: creator ? 'creator' : 'travelhues',
      creator,
      rating: template.rating,
      buyers: template.buyers,
      saves: template.saves,
      status: template.status,
    };
  }

  catalog(query: { country?: string; source?: string; mood?: string; q?: string }) {
    const profiles = this.profiles();
    const country = (query.country ?? '').trim().toLowerCase();
    const q = (query.q ?? '').trim().toLowerCase();
    return this.liveTemplates()
      .filter((row) => !country || row.country.toLowerCase() === country)
      .filter((row) => !query.source || query.source === 'All' || (query.source === 'Creators' ? !!row.creatorId : !row.creatorId))
      .filter((row) => !query.mood || query.mood === 'All' || row.mood === query.mood)
      .filter((row) => {
        if (!q) return true;
        const owner = row.creatorId ? profiles.get(row.creatorId)?.displayName ?? '' : 'TravelHues';
        return `${row.title} ${row.country} ${row.places.join(' ')} ${owner}`.toLowerCase().includes(q);
      })
      .map((row) => this.cardView(row, profiles));
  }

  templateDetail(id: string, viewerId?: string) {
    const template = this.template(id);
    this.requireVisible(template, viewerId);
    const open = this.unlocked(template, viewerId);
    const free = Math.max(1, template.freeDays);
    const outline =
      template.dayPlan.length > 0
        ? template.dayPlan
        : daysFromStops(template.stops.map((st) => ({ place: st.place, nights: st.nights, stayName: st.stayName })), '2027-01-01').map((d) => ({
            title: d.last ? 'Fly home' : d.place,
            sub: d.last ? 'Morning checkout' : `Stay: ${d.stay}`,
            place: d.place,
            stay: d.stay,
            items: [],
          }));
    return {
      ...this.cardView(template),
      freeDays: template.freeDays,
      unlocked: open,
      stops: template.stops.map((st) => ({ place: st.place, nights: st.nights, stayName: st.stayName })),
      days: outline.map((day, i) => {
        const locked = !open && i >= free;
        return locked
          ? { n: i + 1, title: 'Unlocks with the plan', sub: 'Stays, timings and tips', locked: true, items: [] }
          : { n: i + 1, title: day.title || day.place, sub: day.sub || (day.stay ? `Stay: ${day.stay}` : ''), locked: false, items: day.items };
      }),
      perks: template.creatorId
        ? ['Day-by-day plan you can change with AI', 'Partner links for every stay, flight and activity', 'Priority DMs and calls with the creator, when they take bookings', 'Updates when the creator revisits']
        : ['Day-by-day plan you can change with AI', 'Partner links for every stay, flight and activity', 'Visa and packing checklist for your passport'],
    };
  }

  /** Mock payment: unlocks a paid creator trip. Real payments go through orders. */
  async unlock(user: Actor, id: string) {
    const template = this.template(id);
    if (template.status !== 'live') throw new NotFoundException('That trip was not found');
    if (this.unlocked(template, user.id)) return this.templateDetail(id, user.id);
    if (template.pricePaise > 0) requireMockPayments();
    await this.planner.put('unlocks', {
      id: randomUUID(),
      templateId: template.id,
      userId: user.id,
      pricePaise: template.pricePaise,
      provider: 'mock',
      createdAt: new Date().toISOString(),
    });
    await this.planner.put('templates', { ...template, buyers: template.buyers + 1, updatedAt: new Date().toISOString() });
    return this.templateDetail(id, user.id);
  }

  // ── Drafting a trip ───────────────────────────────────────────────────────

  private readonly foundAreas = new Map<string, Area[]>();

  /** Parts of a country to choose from. Ours for launch countries; the AI's for anywhere else. */
  async areas(destination: string, who: string) {
    const name = destination.trim().slice(0, 80);
    if (!name) throw new BadRequestException('Pick a place first');
    const own = areasFor(name);
    if (own.length) return { destination: name, areas: own };
    const key = name.toLowerCase();
    const known = this.foundAreas.get(key);
    if (known) return { destination: name, areas: known };
    if (!this.ai.configured()) return { destination: name, areas: [] };
    this.limit.take(`ai-areas:${who}`, 8, undefined, slowDown);
    try {
      const found = await this.ai.areas(name);
      if (this.foundAreas.size > 500) this.foundAreas.clear();
      this.foundAreas.set(key, found);
      return { destination: name, areas: found };
    } catch (error) {
      this.ai.warn('Areas', error);
      return { destination: name, areas: [] };
    }
  }

  /**
   * An itinerary from the answers and the traveler's own words, or a change to
   * the draft on screen. Nothing is saved. `source` tells the app who wrote it.
   */
  async draft(body: unknown, who: string) {
    const input = parseDraftRequest(body);
    if (this.ai.configured()) {
      this.limit.take(`ai-draft:${who}`, 5, undefined, slowDown);
      try {
        const trip = await this.ai.trip(input.answers, input.change && input.previous.length ? { previous: input.previous, change: input.change } : undefined);
        return draftView(input.answers, trip.route, 'ai', trip.summary, trip.days);
      } catch (error) {
        this.ai.warn('The itinerary', error);
      }
    }
    // A change cannot be made without the AI; keep the traveler's draft instead of replacing it.
    if (input.change) throw new ServiceUnavailableException('The trip assistant is not available right now. Your draft is unchanged');
    return builtInDraft(input.answers, input.nights);
  }

  /** Facts from a pasted confirmation or a ticket file, to fill the booking form. Nothing is stored. */
  async readBooking(user: Actor, body: unknown) {
    const input = parseBookingRead(body);
    const file = input.dataUrl ? decodeUpload(input.dataUrl) : undefined;
    if (this.ai.configured()) {
      this.limit.take(`ai-booking:${user.id}`, 8, undefined, slowDown);
      try {
        return { kind: input.kind, source: 'ai', booking: await this.ai.booking(input.kind, input.email, file) };
      } catch (error) {
        this.ai.warn('Reading a booking', error);
      }
    }
    return { kind: input.kind, source: 'text', booking: readBookingText(input.kind, input.email) };
  }

  flightOptions(body: unknown) {
    const record = (body ?? {}) as { answers?: unknown; from?: unknown };
    const from = typeof record.from === 'string' && /^[A-Z]{3}$/.test(record.from) ? record.from : 'BLR';
    return flightOptions(parseAnswers(record.answers), from);
  }

  stayOptions(body: unknown) {
    const record = (body ?? {}) as { answers?: unknown; place?: unknown; checkIn?: unknown; nights?: unknown };
    const place = typeof record.place === 'string' ? record.place.trim().slice(0, 80) : '';
    if (!place) throw new BadRequestException('Pick a place first');
    const checkIn = typeof record.checkIn === 'string' && record.checkIn ? parseStartDate({ startDate: record.checkIn }) : '';
    return stayOptions(place, parseAnswers(record.answers), checkIn, parseNights([record.nights ?? 1])![0]);
  }

  /** Place search before a plan exists, for a stay the traveler already booked. */
  searchAround(destination: string, place: string, q: string, who: string) {
    return this.searchPlaces(destination.trim(), place.trim().slice(0, 80) || destination.trim(), q, `places:${who}`, 30);
  }

  /**
   * Google places for one day of a plan, biased to that day's stop. Falls
   * back to the built-in list when Google is not set up or does not answer.
   */
  async placeSearch(user: Actor, id: string, dayNumber: number, q: string) {
    const plan = this.own(user, id);
    const days = this.daysOf(plan);
    const day = days.find((d) => d.n === dayNumber) ?? days[0];
    return this.searchPlaces(plan.destination, day?.place ?? plan.destination, q, `plan-places:${user.id}`, 60);
  }

  private async searchPlaces(destination: string, place: string, q: string, limitKey: string, perMinute: number) {
    const query = q.trim().slice(0, 120);
    const country = destinationCountry[destination] ?? '';
    if (!query) return { place, source: 'catalog', results: this.catalogPlaces(place, '') };
    this.limit.take(limitKey, perMinute);
    try {
      const near = await this.google.center(place, country);
      const found = await this.google.search(query, country, near, 8);
      return {
        place,
        source: 'google',
        results: found.map((row) => ({
          placeId: row.googlePlaceId,
          name: row.name,
          address: row.address,
          lat: row.lat,
          lng: row.lng,
          rating: row.rating,
          ratingCount: row.ratingCount,
          mapsUrl: row.mapsUrl,
          photoName: row.photoName,
          kind: kindFor(row.types),
        })),
      };
    } catch (error) {
      this.logger.warn(`Place search fell back to the built-in list: ${(error as Error).message}`);
      return { place, source: 'catalog', results: this.catalogPlaces(place, query) };
    }
  }

  private catalogPlaces(place: string, q: string) {
    return this.places_(place, q).map((row) => ({ placeId: '', name: row.name, address: row.sub, lat: null, lng: null, rating: null, ratingCount: null, mapsUrl: '', photoName: '', kind: row.kind }));
  }

  places(place: string, q: string) {
    return this.places_(place, q);
  }

  private places_(place: string, q: string) {
    const query = q.trim().toLowerCase();
    return spotsFor(place).filter((row) => !query || row.name.toLowerCase().includes(query));
  }

  // ── Plans ─────────────────────────────────────────────────────────────────

  private own(user: Actor, id: string): TripPlan {
    const plan = this.planner.find('plans', (row) => row.id === id);
    if (!plan) throw new NotFoundException('That trip was not found');
    if (plan.ownerId !== user.id) throw new ForbiddenException('That trip belongs to someone else');
    return plan;
  }

  async create(user: Actor, body: unknown) {
    const input = parseCreatePlan(body);
    let template: TripTemplate | null = null;
    if (input.mode === 'creator') {
      if (!input.templateId) throw new BadRequestException('Pick a trip to start from');
      template = this.template(input.templateId);
      this.requireVisible(template, user.id);
      if (!this.unlocked(template, user.id)) throw new ForbiddenException('Unlock this trip first');
    }
    const profile = this.store.getProfiles().find((row) => row.id === user.id) as (Profile & { homeAirport?: string }) | undefined;
    const built = buildPlan({
      ownerId: user.id,
      answers: input.answers,
      mode: input.mode,
      template,
      route: input.route,
      items: input.items && input.mode !== 'creator' ? await this.pinned(input.items, input.answers, input.route) : undefined,
      homeAirport: profile?.homeAirport || 'BLR',
    });
    const total = built.stops.reduce((a, b) => a + b.nights, 0) + 1;
    if (built.items.some((row) => row.day > total)) throw new BadRequestException(`This trip has ${total} days`);
    await this.planner.put('plans', built.plan);
    await this.planner.put('stops', built.stops);
    await this.planner.put('items', built.items);
    await this.planner.put('checks', built.checks);
    return { ...this.view(user, built.plan.id), created: built.keys };
  }

  /** Finds the AI's places on Google so they show on the map. Unsure matches stay unpinned. */
  private async pinned(items: (SeedItem & { source?: string })[], answers: Answers, route?: { place: string; nights: number }[]): Promise<SeedItem[]> {
    const wanted = items.filter((row) => row.source === 'ai' && !row.placeId && (row.kind === 'Sight' || row.kind === 'Food' || row.kind === 'Activity')).slice(0, maxPinned);
    if (!wanted.length || !process.env.GOOGLE_MAPS_SERVER_KEY) return items;
    const country = destinationCountry[answers.destination] ?? '';
    const days = daysFromStops((route ?? []).map((row) => ({ ...row, stayName: '' })), '');
    const found = new Map<SeedItem, Partial<SeedItem>>();
    await Promise.all(
      wanted.map(async (row) => {
        const place = days.find((day) => day.n === row.day)?.place ?? answers.destination;
        try {
          const [match] = await this.google.search(`${row.title}, ${place}`, country, null, 1);
          if (match && confidentMatch(row.title, match, country)) {
            found.set(row, { placeId: match.googlePlaceId, lat: match.lat, lng: match.lng, address: match.address, mapsUrl: match.mapsUrl, photoName: match.photoName });
          }
        } catch {
          // The plan is still useful without this pin.
        }
      }),
    );
    return items.map((row) => ({ ...row, ...found.get(row) }));
  }

  list(user: Actor) {
    return this.planner
      .filter('plans', (row) => row.ownerId === user.id)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((plan) => this.summary(plan));
  }

  /** Dates are only shown once the traveler has fixed them. */
  private daysOf(plan: TripPlan, stops = this.stopsOf(plan.id)) {
    return daysFromStops(stops, plan.dateMode === 'flexible' ? '' : plan.startDate);
  }

  /** The answers behind a saved plan, for the agent and the partner searches. */
  private answersOf(plan: TripPlan): Answers {
    const stops = this.stopsOf(plan.id);
    return {
      destination: plan.destination,
      areas: [...new Set(stops.map((row) => row.place))],
      dateMode: plan.dateMode ?? 'specific',
      month: plan.month,
      startDate: plan.startDate,
      days: stops.reduce((a, b) => a + b.nights, 0) + 1,
      lengthLabel: plan.lengthLabel,
      who: plan.who,
      travellers: plan.travellers,
      adults: plan.adults ?? plan.travellers,
      children: plan.children ?? 0,
      infants: plan.infants ?? 0,
      budget: (plan.budget as string) === 'Splurge' ? 'Luxury' : plan.budget,
      pace: plan.pace,
      interests: plan.interests,
      brief: plan.brief ?? '',
    };
  }

  private stopsOf(planId: string) {
    return this.planner.filter('stops', (row) => row.planId === planId).sort((a, b) => a.position - b.position);
  }

  private itemsOf(planId: string) {
    return this.planner.filter('items', (row) => row.planId === planId).sort((a, b) => a.day - b.day || a.position - b.position);
  }

  private bookingStats(items: PlanItem[]) {
    const bookable = items.filter((row) => row.booking !== 'none');
    const done = bookable.filter((row) => row.booking === 'booked' || row.booking === 'attached');
    const spent = done.reduce((a, row) => a + row.pricePaise, 0);
    const pct = bookable.length ? Math.round((done.length / bookable.length) * 100) : 0;
    return {
      total: bookable.length,
      done: done.length,
      spent: rupeesOf(spent),
      pct,
      text: bookable.length === 0 ? 'Nothing to book yet' : done.length === bookable.length ? 'Everything is booked' : `${done.length} of ${bookable.length} booked`,
    };
  }

  private summary(plan: TripPlan) {
    const stops = this.stopsOf(plan.id);
    const nights = stops.reduce((a, b) => a + b.nights, 0);
    const end = addDays(plan.startDate, nights);
    const today = new Date().toISOString().slice(0, 10);
    const flexible = plan.dateMode === 'flexible';
    const daysToGo = Math.round((Date.parse(`${plan.startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    return {
      id: plan.id,
      title: plan.title,
      destination: plan.destination,
      cover: plan.cover,
      mode: plan.mode,
      dateMode: plan.dateMode ?? 'specific',
      month: plan.month,
      startDate: flexible ? '' : plan.startDate,
      endDate: flexible ? '' : end,
      nights,
      travellers: plan.travellers,
      who: plan.who,
      places: [...new Set(stops.map((row) => row.place))],
      dateRange: flexible ? `${plan.month || 'Dates open'} · ${nights + 1} days` : `${dayLabel(plan.startDate).label} – ${dayLabel(end).label}`,
      daysToGo,
      bookings: this.bookingStats(this.itemsOf(plan.id)),
    };
  }

  view(user: Actor, id: string) {
    const plan = this.own(user, id);
    const stops = this.stopsOf(id);
    const items = this.itemsOf(id);
    const days = this.daysOf(plan, stops);
    const { startDate: _placeholder, ...answers } = this.answersOf(plan);
    // A stay the traveler added covers its own nights; a creator's stay covers its stop.
    const stayOn = (n: number) => items.find((row) => row.kind === 'Stay' && !row.ref && n >= row.day && n < row.day + (row.details?.nights ?? 1));
    return {
      ...this.summary(plan),
      answers,
      homeAirport: plan.homeAirport,
      templateId: plan.templateId,
      stops: stops.map((st) => {
        const stay = items.find((row) => row.ref === `stay-${st.position}`);
        return { id: st.id, position: st.position, place: st.place, nights: st.nights, stayName: st.stayName, nightly: rupeesOf(st.nightlyPaise), booking: stay?.booking ?? 'to_book', itemId: stay?.id ?? null };
      }),
      todo: this.todo(items, days, (n) => !!stayOn(n)),
      days: days.map((day) => ({
        n: day.n,
        date: day.date,
        dow: day.dow,
        num: day.num,
        label: day.label,
        place: day.place,
        stay: day.last ? day.stay : (stayOn(day.n)?.title ?? day.stay),
        last: day.last,
        items: items.filter((row) => row.day === day.n).map((row) => this.itemView(row)),
      })),
      ...this.beforeYouGo(plan, stops.reduce((a, b) => a + b.nights, 0)),
    };
  }

  /** What the trip still needs: flights, a stay for every night, a way between places. */
  private todo(items: PlanItem[], days: ReturnType<typeof daysFromStops>, hasStay: (n: number) => boolean) {
    const rows: { kind: 'Flight' | 'Stay' | 'Move'; place: string; from: string; day: number; nights: number }[] = [];
    const last = days.length;
    const flights = items.filter((row) => row.kind === 'Flight');
    if (!flights.some((row) => row.day === 1)) rows.push({ kind: 'Flight', place: days[0]?.place ?? '', from: '', day: 1, nights: 0 });
    for (const day of days) {
      if (day.last) continue;
      const before = days[day.n - 2];
      if (before && before.place !== day.place && !items.some((row) => row.day === day.n && transport.has(row.kind))) {
        rows.push({ kind: 'Move', place: day.place, from: before.place, day: day.n, nights: 0 });
      }
      if (day.stay || hasStay(day.n)) continue;
      const open = rows.at(-1);
      if (open?.kind === 'Stay' && open.place === day.place && open.day + open.nights === day.n) open.nights += 1;
      else rows.push({ kind: 'Stay', place: day.place, from: '', day: day.n, nights: 1 });
    }
    if (last > 1 && !flights.some((row) => row.day === last)) rows.push({ kind: 'Flight', place: 'home', from: days[last - 1].place, day: last, nights: 0 });
    return rows;
  }

  private beforeYouGo(plan: TripPlan, nights: number) {
    const { passport, assumed } = this.passportOf(plan.ownerId);
    const guide = entryGuide(plan.destination, passport);
    const done = new Set(this.planner.filter('checks', (row) => row.planId === plan.id && row.done && !!row.key).map((row) => row.key));
    return {
      entry: guide
        ? {
            country: guide.country,
            countryName: guide.countryName,
            passport: guide.passport,
            passportAssumed: assumed,
            headline: guide.headline,
            summary: guide.summary,
            specific: guide.specific,
            checkedOn: guide.checkedOn,
            sources: guide.sources,
          }
        : null,
      checks: planChecks(guide, plan.dateMode === 'flexible' ? '' : plan.startDate, nights, done),
    };
  }

  private itemView(row: PlanItem) {
    return {
      id: row.id,
      day: row.day,
      time: row.time,
      kind: row.kind,
      title: row.title,
      sub: row.sub,
      price: rupeesOf(row.pricePaise),
      booking: row.booking,
      partner: row.partner,
      confirmation: row.confirmation,
      source: row.source,
      note: row.note ?? '',
      details: row.details ?? {},
      place: row.placeId
        ? { placeId: row.placeId, lat: row.lat, lng: row.lng, address: row.address, mapsUrl: row.mapsUrl, photoName: row.photoName }
        : null,
      files: this.planner
        .filter('files', (file) => file.itemId === row.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(fileView),
    };
  }

  async remove(user: Actor, id: string) {
    this.own(user, id);
    const files = this.planner.filter('files', (row) => row.planId === id);
    await this.planner.remove('files', (row) => row.planId === id);
    await Promise.all(files.map((row) => this.deleteFile(row)));
    await this.planner.remove('items', (row) => row.planId === id);
    await this.planner.remove('stops', (row) => row.planId === id);
    await this.planner.remove('checks', (row) => row.planId === id);
    await this.planner.remove('plans', (row) => row.id === id);
    return { ok: true };
  }

  /** Changes the nights at one stop. */
  async setNights(user: Actor, id: string, stopId: string, body: unknown) {
    const plan = this.own(user, id);
    const nights = parseNights([(body as { nights?: unknown } | null)?.nights])?.[0];
    if (!nights) throw new BadRequestException('Nights at a stop must be a whole number from 1 to 30');
    const stops = this.stopsOf(id);
    if (!stops.some((st) => st.id === stopId)) throw new NotFoundException('That stop was not found');
    return this.applyRoute(user, plan, stops.map((st) => (st.id === stopId ? { ...st, nights } : st)));
  }

  /** Adds, removes, reorders or resizes the places of a trip. Places keep their id; a new one has none. */
  async setRoute(user: Actor, id: string, body: unknown) {
    const plan = this.own(user, id);
    const before = this.stopsOf(id);
    const used = new Set<string>();
    const stops = parseRoute((body as { stops?: unknown } | null)?.stops).map((row, position): PlanStop => {
      const old = row.id && !used.has(row.id) ? before.find((st) => st.id === row.id) : undefined;
      if (old) used.add(old.id);
      const same = old?.place === row.place;
      return { id: old?.id ?? randomUUID(), planId: id, position, place: row.place, nights: row.nights, stayName: same ? old!.stayName : '', nightlyPaise: same ? old!.nightlyPaise : 0 };
    });
    return this.applyRoute(user, plan, stops);
  }

  /**
   * Saves a new route. A creator's stays and the flight home follow the route;
   * everything else keeps its day, or moves to the new last day.
   */
  private async applyRoute(user: Actor, plan: TripPlan, stops: PlanStop[]) {
    const before = this.stopsOf(plan.id);
    const days = this.daysOf(plan, stops);
    if (days.length > maxTripDays) throw new BadRequestException(`Trips can be up to ${maxTripDays} days`);
    const oldLast = before.reduce((a, b) => a + b.nights, 0) + 1;
    const doomed = new Set<string>();
    const items = this.itemsOf(plan.id).flatMap((row): PlanItem[] => {
      if (/^(stay|move)-/.test(row.ref)) {
        const old = before[Number(row.ref.split('-')[1])];
        const next = stops.find((st) => st.id === old?.id && (st.stayName || row.ref.startsWith('move-')));
        const booked = row.booking === 'booked' || row.booking === 'attached';
        if (!next && !booked) {
          doomed.add(row.id);
          return [];
        }
        // A booking outlives its stop: it becomes an item of its own.
        if (!next) return [{ ...row, ref: '', day: Math.min(row.day, days.length) }];
        const moved = { ...row, ref: `${row.ref.split('-')[0]}-${next.position}`, day: days.find((d) => d.stopIndex === next.position)?.n ?? 1 };
        if (row.ref.startsWith('stay-')) {
          moved.title = `${next.stayName}, ${next.nights} ${next.nights > 1 ? 'nights' : 'night'}`;
          moved.pricePaise = next.nightlyPaise * next.nights;
        }
        return [moved];
      }
      const home = row.ref === 'flight-home' || (row.kind === 'Flight' && row.day === oldLast);
      return [{ ...row, day: home ? days.length : Math.min(row.day, days.length) }];
    });
    // Free the old positions first: (plan, position) is unique in the database.
    const kept = new Set(stops.map((st) => st.id));
    await this.planner.remove('stops', (row) => row.planId === plan.id && !kept.has(row.id));
    const moved = before.filter((st) => kept.has(st.id) && stops.find((row) => row.id === st.id)!.position !== st.position);
    if (moved.length) await this.planner.put('stops', moved.map((st) => ({ ...st, position: st.position + 100 })));
    await this.planner.put('stops', stops);
    if (doomed.size) await this.dropItems(doomed);
    await this.planner.put('items', items);
    await this.planner.put('plans', { ...plan, lengthLabel: `${days.length} days`, updatedAt: new Date().toISOString() });
    return this.view(user, plan.id);
  }

  /** Fixes the dates of a flexible trip: Day 1 becomes this date. */
  async setDates(user: Actor, id: string, body: unknown) {
    const plan = this.own(user, id);
    const startDate = parseStartDate(body);
    await this.planner.put('plans', { ...plan, dateMode: 'specific', startDate, month: monthOf(startDate), updatedAt: new Date().toISOString() });
    return this.view(user, id);
  }

  async addItem(user: Actor, id: string, body: unknown) {
    const plan = this.own(user, id);
    const { booking, ...input } = parseNewItem(body);
    const days = this.daysOf(plan);
    if (input.day > days.length) throw new BadRequestException(`This trip has ${days.length} days`);
    const existing = this.itemsOf(id).filter((row) => row.day === input.day);
    if (existing.some((row) => row.title === input.title)) throw new BadRequestException('That is already on this day');
    const row: PlanItem = {
      ...input,
      id: randomUUID(),
      planId: id,
      position: existing.length,
      booking: booking ?? (input.pricePaise > 0 && input.kind !== 'Note' ? 'to_book' : 'none'),
      ref: '',
      createdAt: new Date().toISOString(),
    };
    await this.planner.put('items', input.time ? this.byTime(existing, row) : row);
    return this.view(user, id);
  }

  /** Puts an item with a time in order among the timed ones, one without a time last, and numbers the day again. */
  private byTime(others: PlanItem[], row: PlanItem): PlanItem[] {
    const rest = others.filter((item) => item.id !== row.id);
    const later = rest.findIndex((item) => item.time > row.time);
    const lastTimed = rest.findLastIndex((item) => !!item.time);
    const at = !row.time ? -1 : later >= 0 ? later : lastTimed >= 0 ? lastTimed + 1 : -1;
    const list = at < 0 ? [...rest, row] : [...rest.slice(0, at), row, ...rest.slice(at)];
    return list.map((item, position) => ({ ...item, position }));
  }

  private item(planId: string, itemId: string) {
    const row = this.planner.find('items', (item) => item.planId === planId && item.id === itemId);
    if (!row) throw new NotFoundException('That item was not found');
    return row;
  }

  async patchItem(user: Actor, id: string, itemId: string, body: unknown) {
    const plan = this.own(user, id);
    const row = this.item(id, itemId);
    const patch = parseItemPatch(body);
    // Anything can carry the traveler's own booking; partner bookings need a price.
    if (patch.booking && patch.booking !== 'attached' && row.booking === 'none') throw new BadRequestException('There is nothing to book for this item');
    if (patch.day !== undefined) {
      const days = this.daysOf(plan).length;
      if (patch.day > days) throw new BadRequestException(`This trip has ${days} days`);
    }
    const next: PlanItem = {
      ...row,
      day: patch.day ?? row.day,
      time: patch.time ?? row.time,
      booking: patch.booking ?? row.booking,
      partner: patch.partner ?? row.partner,
      confirmation: patch.confirmation ?? row.confirmation,
      note: patch.note ?? row.note ?? '',
      title: patch.title ?? row.title,
      details: patch.details ? { ...row.details, ...patch.details } : (row.details ?? {}),
    };
    const moved = next.day !== row.day || next.time !== row.time;
    await this.planner.put('items', moved ? this.byTime(this.itemsOf(id).filter((item) => item.day === next.day), next) : next);
    // Outbound and home flights are one ticket: booking one books both.
    if (patch.booking && row.ref.startsWith('flight-')) {
      const pair = this.planner.find('items', (item) => item.planId === id && item.ref.startsWith('flight-') && item.id !== row.id);
      if (pair) await this.planner.put('items', { ...pair, booking: patch.booking, partner: next.partner, confirmation: next.confirmation });
    }
    return this.view(user, id);
  }

  async removeItem(user: Actor, id: string, itemId: string) {
    this.own(user, id);
    const row = this.item(id, itemId);
    await this.dropItems(new Set([itemId]));
    if (row.ref.startsWith('stay-')) {
      const stop = this.stopsOf(id)[Number(row.ref.split('-')[1])];
      if (stop) await this.planner.put('stops', { ...stop, stayName: '', nightlyPaise: 0 });
    }
    return this.view(user, id);
  }

  private async dropItems(ids: Set<string>) {
    const files = this.planner.filter('files', (file) => ids.has(file.itemId));
    await this.planner.remove('files', (file) => ids.has(file.itemId));
    await Promise.all(files.map((file) => this.deleteFile(file)));
    await this.planner.remove('items', (item) => ids.has(item.id));
  }

  private dayOf(user: Actor, id: string, dayNumber: number) {
    const plan = this.own(user, id);
    const days = this.daysOf(plan);
    const day = days.find((d) => d.n === dayNumber);
    if (!day) throw new NotFoundException('That day was not found');
    return { plan, day, days, items: this.itemsOf(id).filter((row) => row.day === dayNumber) };
  }

  /** Things to do on one day, from the agent, or from our own list when it is off. */
  async dayIdeas(user: Actor, id: string, dayNumber: number, body: unknown) {
    const { plan, day, items } = this.dayOf(user, id, dayNumber);
    const raw = (body as { ask?: unknown } | null)?.ask;
    const ask = typeof raw === 'string' ? raw.trim().slice(0, 300) : '';
    const today = items.map((row) => row.title);
    const elsewhere = this.itemsOf(id).filter((row) => row.day !== dayNumber && !transport.has(row.kind) && row.kind !== 'Stay').map((row) => row.title);
    if (this.ai.configured()) {
      this.limit.take(`ai-ideas:${user.id}`, 10, undefined, slowDown);
      try {
        return { source: 'ai', place: day.place, ideas: await this.ai.ideas(this.answersOf(plan), { n: day.n, label: day.label, place: day.place, items: today }, elsewhere, ask) };
      } catch (error) {
        this.ai.warn('Day ideas', error);
      }
    }
    const taken = new Set([...today, ...elsewhere]);
    const ideas = [...spotsFor(day.place), { name: activityFor(day.place), sub: 'Half or full day', kind: 'Activity' as const }]
      .filter((row) => !taken.has(row.name))
      .map((row) => ({ time: '', kind: row.kind, title: row.name, sub: row.sub }));
    return { source: 'builtin', place: day.place, ideas };
  }

  /** How to get around on a day: into this place, from the airport, and between its pinned places. */
  commutes(user: Actor, id: string, dayNumber: number) {
    const { plan, day, days, items } = this.dayOf(user, id, dayNumber);
    const groups: { from: string; to: string; options: ReturnType<typeof movesBetween> }[] = [];
    const before = days[day.n - 2];
    if (before && !day.last && before.place !== day.place) groups.push({ from: before.place, to: day.place, options: movesBetween(before.place, day.place, plan.destination) });
    const pinned = items.filter((row) => row.lat !== null && row.lng !== null);
    for (const [i, row] of pinned.entries()) {
      const next = pinned[i + 1];
      if (!next) break;
      const options = hopBetween({ name: row.title, lat: row.lat, lng: row.lng }, { name: next.title, lat: next.lat, lng: next.lng });
      if (options.length) groups.push({ from: row.title, to: next.title, options });
    }
    return { place: day.place, groups };
  }

  quotes(user: Actor, id: string, itemId: string) {
    this.own(user, id);
    const row = this.item(id, itemId);
    if (row.booking === 'none') throw new BadRequestException('There is nothing to book for this item');
    return { item: this.itemView(row), quotes: quotesFor(row.kind, row.pricePaise), sample: true };
  }

  dayOffers(user: Actor, id: string, dayNumber: number) {
    const plan = this.own(user, id);
    const stops: PlanStop[] = this.stopsOf(id);
    const day = this.daysOf(plan, stops).find((d) => d.n === dayNumber);
    if (!day) throw new NotFoundException('That day was not found');
    const offers = offersFor(day.place, day.last ? '' : day.stay, plan.travellers).map((row) => ({
      id: row.id,
      tab: row.tab,
      kind: row.kind,
      title: row.title,
      sub: row.partner ? `${row.partner} · ${row.sub}` : row.sub,
      partner: row.partner,
      saving: row.saving,
      price: rupeesOf(row.pricePaise),
    }));
    const picks = ['act-a', 'food-a', 'go-b', 'stay-c'].map((key) => offers.find((row) => row.id.endsWith(key))!).filter(Boolean);
    return {
      place: day.place,
      stay: day.stay,
      picksTitle: `Near ${(!day.last && day.stay.split(',')[0]) || day.place}`,
      picks,
      offers,
      places: spotsFor(day.place),
      sample: true,
    };
  }

  /** Ticks a before-you-go rule (by key, e.g. `tdac`). */
  async setCheck(user: Actor, id: string, key: string, body: unknown) {
    const plan = this.own(user, id);
    const done = (body as { done?: unknown } | null)?.done;
    if (typeof done !== 'boolean') throw new BadRequestException('Done must be true or false');
    const guide = entryGuide(plan.destination, this.passportOf(plan.ownerId).passport);
    const rule = guide?.rules.find((row) => row.key === key);
    if (!rule) throw new NotFoundException('That check was not found');
    const row = this.planner.find('checks', (item) => item.planId === id && item.key === key);
    await this.planner.put('checks', {
      id: row?.id ?? randomUUID(),
      planId: id,
      key,
      position: guide!.rules.indexOf(rule),
      title: rule.title,
      sub: rule.sub,
      urgent: rule.urgent,
      done,
    });
    return this.view(user, id);
  }

  // ── Booking files ─────────────────────────────────────────────────────────

  async addFile(user: Actor, id: string, itemId: string, body: unknown) {
    this.own(user, id);
    const item = this.item(id, itemId);
    const input = (body ?? {}) as { fileName?: unknown; dataUrl?: unknown };
    if (this.planner.filter('files', (row) => row.itemId === itemId).length >= maxFilesPerItem) {
      throw new ConflictException(`Up to ${maxFilesPerItem} files per booking`);
    }
    const { mimeType, ext, bytes } = decodeUpload(input.dataUrl);
    const fileId = randomUUID();
    const row: PlanFile = {
      id: fileId,
      planId: id,
      itemId,
      fileName: cleanFileName(typeof input.fileName === 'string' ? input.fileName : '', ext),
      mimeType,
      sizeBytes: bytes.length,
      storageName: `${fileId}.${ext}`,
      uploadedBy: user.id,
      createdAt: new Date().toISOString(),
    };
    const path = this.filePath(row);
    await mkdir(join(filesDir(), 'plans'), { recursive: true });
    await writeFile(path, bytes);
    try {
      await this.planner.put('files', row);
      // A file on an item means the traveler holds the booking.
      if (item.booking === 'none' || item.booking === 'to_book') await this.planner.put('items', { ...item, booking: 'attached' });
    } catch (error) {
      await this.deleteFile(row);
      throw error;
    }
    return this.view(user, id);
  }

  async removeFile(user: Actor, id: string, itemId: string, fileId: string) {
    this.own(user, id);
    const row = this.planner.find('files', (file) => file.id === fileId && file.planId === id && file.itemId === itemId);
    if (!row) throw new NotFoundException('That file was not found');
    await this.planner.remove('files', (file) => file.id === fileId);
    await this.deleteFile(row);
    return this.view(user, id);
  }

  /** A short-lived link, so the phone can open the file in a viewer without a token. */
  fileLink(user: Actor, id: string, fileId: string) {
    this.own(user, id);
    const row = this.planner.find('files', (file) => file.id === fileId && file.planId === id);
    if (!row) throw new NotFoundException('That file was not found');
    const expires = Math.floor(Date.now() / 1000) + fileLinkSeconds;
    return { url: `/plan-files/${row.id}?exp=${expires}&sig=${signFile(`plan:${row.id}`, expires)}`, expiresAt: new Date(expires * 1000).toISOString() };
  }

  openFile(fileId: string, exp: string, sig: string) {
    const row = this.planner.find('files', (file) => file.id === fileId);
    if (!row || !fileSignatureOk(`plan:${fileId}`, exp, sig)) throw new NotFoundException('That link has expired');
    const path = this.filePath(row);
    if (!existsSync(path)) throw new NotFoundException('That file was not found');
    return { stream: createReadStream(path), mimeType: row.mimeType, fileName: row.fileName };
  }

  private filePath(row: PlanFile) {
    return join(filesDir(), 'plans', row.storageName);
  }

  private async deleteFile(row: PlanFile) {
    await unlink(this.filePath(row)).catch(() => undefined);
  }
}

function fileView(row: PlanFile) {
  return { id: row.id, fileName: row.fileName, mimeType: row.mimeType, sizeBytes: row.sizeBytes, createdAt: row.createdAt };
}

/** Maps Google place types to the planner's kinds. */
function kindFor(types: string[]): PlanItem['kind'] {
  const has = (...names: string[]) => names.some((name) => types.includes(name));
  if (has('lodging', 'hotel', 'resort_hotel', 'hostel', 'guest_house')) return 'Stay';
  if (has('restaurant', 'cafe', 'bar', 'food', 'bakery', 'meal_takeaway', 'night_club')) return 'Food';
  if (has('airport', 'train_station', 'transit_station', 'bus_station', 'ferry_terminal')) return 'Commute';
  if (has('spa', 'amusement_park', 'aquarium', 'zoo', 'gym', 'travel_agency')) return 'Activity';
  return 'Sight';
}
