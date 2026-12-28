import { CreatorDays, type LikeDay } from './creator-days.js';
import { ProService } from './pro.service.js';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { isHeld } from '../controls/held.js';
import { openFile, removeFile, saveFile } from '../http/sealed-files.js';
import { cleanFileName, decodeUpload, fileSignatureOk, filesDir, signFile } from '../http/uploads.js';
import { RateLimit } from '../maps/rate-limit.js';
import { PlacesSearch } from '../reels/places-search.js';
import { maxTravelers, parseCheck, parseSavedLink, passportLines, passportSummary, visaLines, visaSummary } from './before-you-go.js';
import { codeOf, countryNameOf, entryGuide, passportNeededUntil, storeApps } from './entry-rules.js';
import { ourName, schengen } from './country-names.js';
import { helpFor } from './emergency.js';
import { copyItems } from './trip-copy.js';
import { countriesIn, countryOf, earlyChoices, isDayTrip, joinStops, leavesFrom, nightsIn, routeProblem, splitCountries, tripTitle, turnNight, type RouteStop } from './trip-route.js';
import { daysIn, passportDay, tripChecks, tripEntries, tripRules, type TripRule, type TripVisit } from './trip-entry.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { Profile } from '../people/people.types.js';
import { ControlsService } from '../controls/controls.service.js';
import { StoreService } from '../store/store.service.js';
import { addDays, arrivesOn, buildPlan, builtInDraft, dayLabel, daysFromStops, draftView, firstNight, monthOf, movesOn, startFromMonth, type BuiltPlan, type DayShape, type SeedItem } from './plan-builder.js';
import { pageOf } from '../places/plannable.js';
import { areaNamed, areasToPick, hopBetween, islandNamed, movesBetween, type Area } from './planner.areas.js';
import { backTo, bestSlot, checkOutOf, closesBack, dayEnds, endsBack, isWayOut, leavesAt, outboundSlot, stayBehind, stayOfNight, staysOn, withCar, type DayEnd } from './day-base.js';
import type { DraftItem } from './planner.types.js';
import { onlyUnsure, problemsIn, waysTo, withRoom, type CheckedDay, type CheckedItem } from './plan-check.js';
import { airportName, airportRide, airportWays, flightAirports, homeAirportOf, startAirport, longTaxi, rideAirport, townOf, transferLinks } from './airport-ride.js';
import { homeCountry, inIndia, isLeg, isTicket, journeyView, landsAfter, legChoice, legDone, legItem, legMap, legNames, legSeeds, leavesInTheNight, modesTo, nightRide, openLeg, takesAway, waysFor, withTickets, type Getting, type Journey, type Leg } from './getting-there.js';
import { activityLinks, bookedWithPartners, searchWords } from './activity-partners.js';
import { anyStay, ideaCard, notBooked, parseNearby, pick, placesToEat, reach, sameKindOfStay, stayLinksFor, thingsToSee, toCard } from './nearby.js';
import { dailySpending, tripBudget } from './trip-budget.js';
import { visaFreeCard } from './visa-free.js';
import { activitiesIn, activityFor, destinations, ideasFor, partOf, spotsFor, systemTemplates } from './planner.catalog.js';
import { isBuild } from './creator-builds.js';
import { creatorLink } from './creator-links.js';
import { PromoPhotos } from './promo-photos.js';
import { publicHttpUrl } from '../trips/link-preview.js';
import { maxTripDays, parseAnswers, parseBookingRead, parseCreatePlan, parseCreatorExtras, parseDayTitle, parseDraftRequest, parseItemPatch, parseMode, parseNewItem, parseNights, parseRoute, parseSpot, parseStartDate, parseTripTitle } from './planner.parse.js';
import { confidentMatch, officialName } from '../reels/places-search.js';
import { airportOf, flightLinks, flightOptions, hopLinks, stayLinks, stayOptions } from './travel-options.js';
import { beenOn, readBookingText, TripAi, type AiTrip } from './trip-ai.js';
import { isOver, mayBeOver, progressView, shiftProgress } from './trip-mode.js';
import { removePhotos } from './trip-photos.js';
import { AiAllowance, aiStop, today as indiaToday, type AiStop } from './ai-allowance.js';
import { guideKinds, parsePlaceAsk, placeFields, toGooglePlace, type PlaceAsk, type PlaceGuide } from './place-details.js';
import { partnerLink, partnerName, type PartnerLink, type Search } from '../partners/partner-links.js';
import { ViatorDeals } from '../partners/viator.js';
import { TripWeather } from './trip-weather.js';
import { CreatorsService } from '../commerce/creators.service.js';
import { requireMockPayments } from '../commerce/payments.js';
import { cleanInviteCode, maxMembers, missingTripPage, newInviteCode, publicTripPage, type PlanRole } from './plan-share.js';
import { PlacePhotos } from './place-photos.js';
import { PlannerStore } from './planner.store.js';
import { TripReviews } from './trip-reviews.js';
import { rupeesOf, type Answers, type PlanCheck, type PlanFile, type PlanItem, type PlanLink, type PlanStop, type PlanMode, type TripPlan, type TripTemplate } from './planner.types.js';

type Actor = { id: string };

const maxFilesPerItem = 8;
const fileLinkSeconds = 600;
/** Rupees a person a day for food, local transport and tickets. Our own starting point for the traveler to change, not a price. */
/** Google lookups when a drafted plan is saved, so its places land on the map. */
const maxPinned = 20;
const lookKey = (title: string, place: string) => `${title}|${place}`.toLowerCase();
/** Nothing to show for a place the AI does not know. */
const shown = (guide: PlaceGuide | null) => (guide?.about ? guide : null);

/** What the partner buttons on a line of the list are for. */
const partnersTitles: Record<string, string> = { flights: 'Book now', stay: 'Book now', insurance: 'Get it now', 'money-sim': 'Buy forex', esim: 'Get an eSIM', visa: 'Get visa support' };

/** Always the same for a person and a trip, so two quick taps save it once. */
const savedTripId = (userId: string, templateId: string) => createHash('sha256').update(`${userId}|${templateId}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');

const visaHelp = 'They apply for you, for a fee';

const transport = new Set(['Flight', 'Train', 'Ferry', 'Commute']);
const slowDown = 'That is a lot of requests. Try again in a minute.';

/** Traveler side: catalog, trip templates, plans, days, bookings and checks. */
@Injectable()
export class PlannerService implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(
    private readonly planner: PlannerStore,
    private readonly store: StoreService,
    private readonly google: PlacesSearch,
    private readonly limit: RateLimit,
    private readonly ai: TripAi,
    private readonly viator: ViatorDeals,
    private readonly allowance: AiAllowance,
    private readonly reviews: TripReviews,
    private readonly controls: ControlsService,
    private readonly photos: PlacePhotos,
    private readonly weather: TripWeather,
    private readonly notifications: NotificationsService,
    private readonly creatorDays: CreatorDays,
    private readonly pro: ProService,
    private readonly creatorPhotos: PromoPhotos,
    private readonly creators: CreatorsService,
  ) {}

  private syncTimer?: NodeJS.Timeout;

  /** Soon after the start and then every ten minutes; most rounds find nothing to do. */
  onApplicationBootstrap() {
    this.allowance.pro = (who) => this.pro.allows(who, 'moreNiya');
    const sync = () => void this.creatorDays.sync(() => this.liveTemplates());
    sync();
    this.syncTimer = setInterval(sync, 600_000).unref();
  }

  onApplicationShutdown() {
    clearInterval(this.syncTimer);
  }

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
    const help = (key: string, attach = '', visaFree = false) => (key === 'visa' && guide.specific && attach && !visaFree ? partnerLink('atlys', 'visa', visaHelp, { destination }) : []);
    const rules = guide.rules.map((rule) => ({ ...rule, apps: storeApps(rule), partners: help(rule.key, rule.attach, rule.visaFree), partnersTitle: partnersTitles[rule.key] ?? '' }));
    return { ...guide, rules, passportAssumed: !passport && own.assumed };
  }

  // ── Catalog ───────────────────────────────────────────────────────────────

  destinationsView() {
    return destinations.filter((item) => !item.within).map((item) => ({
      name: item.name,
      cover: item.cover,
      airports: item.airports,
      stops: item.stops.map((st) => ({ place: st.place, nights: st.nights, stay: st.stay, nightly: st.nightly })),
      sub: [...new Set(item.stops.map((st) => st.place))].join(', '),
      // Our own rough guide, see trip-budget.ts.
      budget: tripBudget(item.name),
      // For Indian passports; the app shows it to nobody else.
      visaFree: visaFreeCard(item.name),
    }));
  }

  private profiles() {
    return new Map(this.store.getProfiles().map((profile) => [profile.id, profile]));
  }

  /** A trip to [country], or to a part of it that is planned on its own (Kerala for India). */
  goesTo(row: Pick<TripTemplate, 'country'>, country: string) {
    const wanted = country.trim().toLowerCase();
    return !wanted || row.country.toLowerCase() === wanted || partOf(row.country).toLowerCase() === wanted;
  }

  liveTemplates(): TripTemplate[] {
    const profiles = this.profiles();
    const creatorRows = this.planner.filter('templates', (row) => {
      if (row.status !== 'live' || !row.creatorId || isHeld(row.creatorId) || this.controls.takenDown('trips', row.id)) return false;
      const owner = profiles.get(row.creatorId);
      return !!owner && !owner.disabled && !owner.deletedAt;
    });
    const { featured } = this.controls.all;
    const place = (id: string) => (featured.includes(id) ? featured.indexOf(id) : featured.length);
    return [...creatorRows.sort((a, b) => place(a.id) - place(b.id)), ...systemTemplates];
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
    const open = template.status === 'live' && !isHeld(template.creatorId) && !this.controls.takenDown('trips', template.id);
    if (open || (userId && template.creatorId === userId)) return;
    const given = userId && this.planner.find('unlocks', (row) => row.templateId === template.id && row.userId === userId);
    if (!given) throw new NotFoundException('That trip was not found');
  }

  unlocked(template: TripTemplate, userId?: string) {
    if (template.pricePaise === 0) return true;
    if (!userId) return false;
    if (template.creatorId === userId) return true;
    return !!this.planner.find('unlocks', (row) => row.templateId === template.id && row.userId === userId);
  }

  scoreOf(templateIds: string[]) {
    return this.reviews.score(templateIds);
  }

  cardView(template: TripTemplate, profiles = this.profiles()) {
    const creator = template.creatorId ? this.creatorCard(profiles.get(template.creatorId)) : null;
    const days = template.dayPlan.length || template.stops.reduce((a, b) => a + b.nights, 0) + 1;
    return {
      id: template.id,
      slug: template.slug,
      title: template.title,
      country: template.country,
      homeCountry: homeCountry(template.country),
      places: template.places,
      cover: template.cover,
      mood: template.mood,
      days,
      price: rupeesOf(template.pricePaise),
      source: creator ? 'creator' : 'travelhues',
      creator,
      ...this.reviews.score([template.id]),
      buyers: template.buyers,
      saves: template.saves + this.planner.filter('savedTrips', (row) => row.templateId === template.id).length,
      status: template.status,
    };
  }

  catalog(query: { country?: string; source?: string; mood?: string; q?: string }) {
    const profiles = this.profiles();
    const q = (query.q ?? '').trim().toLowerCase();
    return this.liveTemplates()
      .filter((row) => this.goesTo(row, query.country ?? ''))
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
    const by = this.profiles().get(template.creatorId ?? '')?.displayName ?? '';
    const link = (url: string | undefined) => creatorLink(template.id, url, by);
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
      stops: template.stops.map((st) => ({ place: st.place, nights: st.nights, stayName: st.stayName, photos: open ? (st.photos ?? []) : [], link: open ? link(st.affiliateUrl) : null })),
      /** For everyone, also before they pay: a scam alert helps nobody behind a lock. */
      notes: template.notes ?? [],
      days: outline.map((day, i) => {
        const locked = !open && i >= free;
        return locked
          ? { n: i + 1, title: 'Unlocks with the plan', sub: 'Stays, timings and tips', locked: true, items: [] }
          : { n: i + 1, title: day.title || day.place, sub: day.sub || (day.stay ? `Stay: ${day.stay}` : ''), locked: false, items: day.items.map(({ bookUrl, ...item }) => ({ ...item, ...(bookUrl ? { link: link(bookUrl) } : {}) })) };
      }),
      perks: template.creatorId
        ? ['Day-by-day plan you can change with Niya, our AI', 'Partner links for every stay, flight and activity', 'Priority DMs and calls with the creator, when they take bookings', 'Updates when the creator revisits']
        : ['Day-by-day plan you can change with Niya, our AI', 'Partner links for every stay, flight and activity', 'Visa and packing checklist for your passport'],
    };
  }

  /** Newest first. A draft still shows: they paid for it. */
  bought(user: Actor) {
    const profiles = this.profiles();
    return this.planner
      .filter('unlocks', (row) => row.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .flatMap((row) => {
        const template = this.planner.find('templates', (item) => item.id === row.templateId && item.status !== 'archived');
        return template ? [{ ...this.cardView(template, profiles), paid: rupeesOf(row.pricePaise), boughtAt: row.createdAt }] : [];
      });
  }

  /** Kept for later, newest first. One its creator took down is left out until it is back. */
  savedTrips(user: Actor) {
    const profiles = this.profiles();
    return this.planner
      .filter('savedTrips', (row) => row.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .flatMap((row) => {
        try {
          const template = this.template(row.templateId);
          this.requireVisible(template, user.id);
          return [{ ...this.cardView(template, profiles), savedAt: row.createdAt }];
        } catch (error) {
          if (error instanceof NotFoundException) return [];
          throw error;
        }
      });
  }

  /** Saving one twice keeps the first. */
  async saveTrip(user: Actor, id: string) {
    const template = this.template(id);
    this.requireVisible(template, user.id);
    if (!this.planner.find('savedTrips', (row) => row.userId === user.id && row.templateId === template.id)) {
      if (this.planner.filter('savedTrips', (row) => row.userId === user.id).length >= 500) throw new BadRequestException('You have saved 500 trips. Remove some first');
      await this.planner.put('savedTrips', { id: savedTripId(user.id, template.id), userId: user.id, templateId: template.id, createdAt: new Date().toISOString() });
    }
    return { saved: true };
  }

  async unsaveTrip(user: Actor, id: string) {
    await this.planner.remove('savedTrips', (row) => row.userId === user.id && row.templateId === (this.planner.find('templates', (item) => item.slug === id)?.id ?? id));
    return { saved: false };
  }

  /** Mock payment: unlocks a paid creator trip. Real payments go through orders. */
  async unlock(user: Actor, id: string) {
    const template = this.template(id);
    if (template.status !== 'live' || isHeld(template.creatorId) || this.controls.takenDown('trips', template.id)) throw new NotFoundException('That trip was not found');
    if (this.unlocked(template, user.id)) return this.templateDetail(id, user.id);
    if (template.pricePaise > 0) requireMockPayments();
    await this.planner.put('unlocks', {
      id: randomUUID(),
      templateId: template.id,
      userId: user.id,
      pricePaise: template.pricePaise,
      ...(template.creatorId && template.pricePaise > 0 ? this.creators.split(template.creatorId, 'trip', template.pricePaise) : {}),
      provider: 'mock',
      createdAt: new Date().toISOString(),
    });
    await this.planner.put('templates', { ...template, buyers: template.buyers + 1, updatedAt: new Date().toISOString() });
    if (template.creatorId) {
      const name = this.notifications.nameOf(user.id);
      await this.notifications.tell(template.creatorId, { kind: 'sale', topic: `template:${template.id}`, actorId: user.id, title: `${name} ${template.pricePaise > 0 ? 'unlocked' : 'is using'} ${template.title}`, go: `/creator/trips/${template.id}` });
    }
    return this.templateDetail(id, user.id);
  }

  // ── Drafting a trip ───────────────────────────────────────────────────────

  private readonly foundAreas = new Map<string, Omit<Area, 'lat' | 'lng'>[]>();
  /** Typed places the AI told us are in India. */
  private readonly foundIndia = new Set<string>();

  private isIndia(destination: string) {
    return inIndia(destination) || this.foundIndia.has(destination.trim().toLowerCase());
  }

  private rememberIndia(destination: string) {
    if (this.foundIndia.size > 2000) this.foundIndia.clear();
    this.foundIndia.add(destination.trim().toLowerCase());
  }

  /** Parts of a country to choose from. Ours for launch countries; the AI's for anywhere else. */
  async areas(destination: string, who: string) {
    const name = destination.trim().slice(0, 80);
    if (!name) throw new BadRequestException('Pick a place first');
    const own = areasToPick(name);
    // `modes`: how people can get there from home. More than one only inside India.
    const answer = (areas: Omit<Area, 'lat' | 'lng'>[]) => ({ destination: name, areas, modes: modesTo(name, this.isIndia(name)) });
    if (own.length) return answer(own);
    const key = name.toLowerCase();
    const known = this.foundAreas.get(key);
    if (known) return answer(known);
    if (!this.ai.configured()) return answer([]);
    this.limit.take(`ai-areas:${who}`, 8, undefined, slowDown);
    try {
      const { areas: found, india } = await this.allowance.use(who, () => this.ai.areas(name));
      if (this.foundAreas.size > 500) this.foundAreas.clear();
      this.foundAreas.set(key, found);
      if (india) this.rememberIndia(name);
      return answer(found);
    } catch (error) {
      this.ai.warn('Areas', error);
      return answer([]);
    }
  }

  /**
   * An itinerary from the answers and the traveler's own words, or a change to
   * the draft on screen. Nothing is saved. `source` tells the app who wrote it,
   * and `stopped` why it was not the AI when the day's requests are used up.
   */
  async draft(body: unknown, who: string) {
    const input = parseDraftRequest(body);
    // Nobody has to get to a trip that is over.
    if (beenOn(input.answers)) input.getting = null;
    let stopped: AiStop | null = null;
    if (this.ai.configured()) {
      this.limit.take(`ai-draft:${who}`, 5, undefined, slowDown);
      // A new trip falls back to our own draft. A change cannot, so say why.
      if (input.change) await this.allowance.check(who);
      try {
        const began = Date.now();
        const like = !beenOn(input.answers) && this.pro.allows(who, 'creatorDays') ? await this.creatorDays.near(input.answers, () => this.liveTemplates(), (place, home) => this.findTown(place, home)) : [];
        const trip = await this.allowance.use(who, () => this.ai.trip(input.answers, input.change && input.previous.length ? { previous: input.previous, change: input.change } : undefined, input.getting, like));
        if (trip.travel?.india) this.rememberIndia(input.answers.destination);
        const days = await this.checked(input.answers, trip, Date.now() - began);
        const wishes = trip.wishes?.map((row) => ({ ...row, items: row.items.filter((title) => days.some((day) => day.some((at) => at.title === title))) })) ?? [];
        return { ...draftView(input.answers, trip.route, 'ai', trip.summary, days), wishes, question: trip.question ?? null, inspiredBy: this.credits(like, trip.used ?? [], days), ...this.travels(input.answers, input.getting, trip.route, trip.travel) };
      } catch (error) {
        this.ai.warn('The itinerary', error);
        stopped = aiStop(error);
      }
    }
    // A change cannot be made without the AI; keep the traveler's draft instead of replacing it.
    if (input.change) throw new ServiceUnavailableException('The trip assistant is not available right now. Your draft is unchanged');
    const draft = builtInDraft(input.answers, input.nights, input.getting?.overnight);
    // Nobody but them knows what they did: empty days, never our own ideas.
    if (beenOn(input.answers)) return { ...draft, stopped, summary: 'Your days are ready. Add what you did to each of them.', days: draft.days.map((day) => ({ ...day, items: [] })) };
    return { ...draft, stopped, ...this.travels(input.answers, input.getting, draft.stops) };
  }

  /** Creators to thank: the days Niya says she used, and those with a place that is in the plan. */
  private credits(like: LikeDay[], used: LikeDay[], days: DraftItem[][]) {
    const titles = new Set(days.flat().map((at) => at.title.toLowerCase()));
    const thanked = like.filter((row) => used.includes(row) || row.names.some((name) => titles.has(name.toLowerCase())));
    const profiles = this.profiles();
    return [...new Map(thanked.map(({ template }) => [template.id, template])).values()].flatMap(({ id, slug, title, creatorId }) => {
      const creator = this.creatorCard(profiles.get(creatorId ?? ''));
      return creator ? [{ id, slug, title, creator }] : [];
    });
  }

  /**
   * The AI's days after our own checks: places found on the map, days with a
   * problem written once more, and hours that leave time to get there. A plan
   * that cannot be checked is still a plan, so nothing here makes a draft fail.
   */
  private async checked(answers: Answers, trip: AiTrip, tookMs: number): Promise<DraftItem[][]> {
    const lands = answers.countries?.length ? answers.countries : [answers.destination];
    const route = trip.route.map((row) => ({ ...row, country: countryOf(row.place, row.country, lands), stayName: '' }));
    const shapes = daysFromStops(route, '');
    const look = async (days: DraftItem[][]): Promise<CheckedDay[]> => {
      const seeds: SeedItem[] = days.flatMap((rows, i) => rows.map((row) => ({ ...row, day: i + 1, pricePaise: 0, booking: 'none' as const, source: 'ai' as const })));
      const found = await this.pinned(seeds, answers, route);
      return days.map((rows, i) => {
        const at = shapes[i];
        const mine = found.filter((row) => row.day === i + 1);
        return {
          n: i + 1, place: at?.place ?? '', country: at?.country ?? '', last: at?.last ?? false,
          away: !!at?.trips.length || !!at?.overnight || rows.some((row) => transport.has(row.kind)),
          point: at ? this.pointOf(at.place, at.country || answers.destination) : null,
          items: mine.map(({ time, kind, title, sub, lat, lng, placeId }): CheckedItem => ({ time, kind, title, sub, lat, lng, placeId, ...(at && !placeId && this.unknown(title, at.place) ? { unsure: true } : {}) })),
        };
      });
    };
    let days = await look(trip.days);
    const problems = problemsIn(days);
    // Nobody waits a minute and a half: after a slow answer the plan stays as it is.
    // What people say they did is not ours to mend.
    const been = beenOn(answers);
    if (!been && !onlyUnsure(problems) && tookMs < 30_000) {
      const wrong = new Set(problems.map((row) => Number(/^Day (\d+)/.exec(row)?.[1])));
      try {
        const better = await this.ai.mend(answers, days.filter((row) => wrong.has(row.n)), problems, days.filter((row) => !wrong.has(row.n)).flatMap((row) => row.items.map((item) => item.title)), 25_000);
        const next = await look(days.map((row) => better.get(row.n) ?? row.items));
        // Rides decide where they are; a day that lost one is not better.
        const rides = (rows: DraftItem[]) => rows.filter((row) => transport.has(row.kind)).length;
        const merged = days.map((row, i) => (rides(next[i].items) === rides(row.items) ? next[i] : row));
        if (problemsIn(merged).length < problems.length) days = merged;
      } catch (error) {
        this.ai.warn('Mending the itinerary', error);
      }
    }
    return days.map((day) => {
      // The hours of the last day follow the way home.
      const rows = day.last || been ? day.items : withRoom(day.items);
      const ways = waysTo(rows, day.country);
      return rows.map(({ time, kind, title, sub, unsure }, i) => ({ time, kind, title, sub, ...(ways[i] ? { way: ways[i] } : {}), ...(unsure ? { unsure } : {}) }));
    });
  }

  /** How the draft starts and ends: the way there and the way home, with what else there is. */
  private travels({ destination, countries = [] }: Answers, getting: Getting | null, route: RouteStop[], found?: AiTrip['travel']) {
    if (!getting) return {};
    const modes = modesTo(destination, [destination, ...countries].every((name) => this.isIndia(name)));
    const ways = (name: Leg) => waysFor(modes, found?.[name].ways ?? []);
    const there = legChoice(ways('there'), getting.mode, found?.there.best);
    // The same way back: a car they drove there has to come home too.
    return journeyView({ there, home: legChoice(ways('home'), there.mode) }, getting, route);
  }

  /** Facts from a pasted confirmation or a ticket file, to fill the booking form. Nothing is stored. */
  async readBooking(user: Actor, body: unknown) {
    const input = parseBookingRead(body);
    const file = input.dataUrl ? decodeUpload(input.dataUrl) : undefined;
    if (this.ai.configured()) {
      this.limit.take(`ai-booking:${user.id}`, 8, undefined, slowDown);
      await this.allowance.check(user.id);
      try {
        return { kind: input.kind, source: 'ai', booking: await this.allowance.use(user.id, () => this.ai.booking(input.kind, input.email, file)) };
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
  searchAround(destination: string, place: string, q: string, who: string, stays = false) {
    return this.searchPlaces(destination.trim(), place.trim().slice(0, 80) || destination.trim(), q, `places:${who}`, 30, stays ? 'stay' : '');
  }

  /**
   * Google places for one day of a plan, biased to that day's stop. Falls
   * back to the built-in list when Google is not set up or does not answer.
   */
  async placeSearch(user: Actor, id: string, dayNumber: number, q: string, want: 'eat' | 'do' | '' = '') {
    const plan = this.plan(user, id, 'view');
    const days = this.daysOf(plan);
    // The day they get home has no place of its own.
    const day = days.find((d) => d.n === dayNumber) ?? (dayNumber > days.length ? days.at(-1)! : days[0]);
    const near = (at: { place: string; country: string } | undefined) => this.searchPlaces(at?.country || plan.destination, at?.place ?? plan.destination, q, `plan-places:${user.id}`, 60, want === 'eat' ? 'eat' : '');
    if (want) {
      const at = day.trips[0] ?? day;
      const query = q.trim().slice(0, 80);
      // Something to do is also something to book: the same words, on the partners' own pages.
      return { ...(await near(at)), bookAt: want === 'do' && query && !this.over(plan) ? activityLinks(query, at.place, at.country || plan.destination) : [] };
    }
    if (!day?.trips.length) return near(day);
    // On a day trip most of it is there; the stay is still where they sleep.
    const [there, base] = await Promise.all([near(day.trips[0]), near(day)]);
    const seen = new Set(there.results.map((row) => row.placeId || row.name));
    return { ...there, results: [...there.results.slice(0, 6), ...base.results.filter((row) => !seen.has(row.placeId || row.name)).slice(0, 4)] };
  }

  /**
   * Places to book around what someone is looking at. `similar` says the stays
   * are of the same kind. Stays need Google; things to do have our own list.
   */
  async nearby(body: unknown, who: string) {
    const ask = parseNearby(body);
    if (!ask.place) throw new BadRequestException('Pick a place first');
    this.limit.take(`nearby:${who}`, 60);
    const around = ask.lat !== null && ask.lng !== null;
    const country = codeOf(ask.destination);
    try {
      const area = areaNamed(ask.place);
      const center = around ? { lat: ask.lat!, lng: ask.lng! } : area ? { lat: area.lat, lng: area.lng } : await this.google.center(ask.place, country);
      if (center) {
        const same = ask.want === 'stay' ? sameKindOfStay(ask.name) : null;
        const look = async (types: string[]) => pick(await this.google.nearby(types, center, reach(ask.want, around), { do: notBooked, eat: ['lodging'], stay: [] }[ask.want]), ask);
        let rows = same ? await look(same) : [];
        const similar = rows.length > 0;
        if (!similar) rows = await look({ stay: anyStay, do: thingsToSee, eat: placesToEat }[ask.want]);
        if (rows.length) {
          // Our own tour for the place comes first: it is something to book, and many sights are not.
          const tour = ask.want === 'do' && !around ? activitiesIn(ask.destination).find((row) => row.place === ask.place && row.title !== ask.name) : undefined;
          return { place: ask.place, source: 'google', similar, items: [...(tour ? [ideaCard(tour.title, ask)] : []), ...rows.map((row) => toCard(row, ask))] };
        }
      }
    } catch (error) {
      this.logger.warn(`No places nearby from Google: ${(error as Error).message}`);
    }
    if (ask.want !== 'do') return { place: ask.place, source: 'none', similar: false, items: [] };
    const own = ideasFor(ask.place).filter((row) => row.tab === 'Activities' && row.title !== ask.name);
    return { place: ask.place, source: 'ours', similar: false, items: own.map((row) => ideaCard(row.title, ask)) };
  }

  /** Priced tours from Viator for what is on screen, or none: we never make up a price. */
  async deals(body: unknown, who: string) {
    const ask = parseNearby(body);
    if (!ask.place) throw new BadRequestException('Pick a place first');
    this.limit.take(`deals:${who}`, 60);
    const none = { place: ask.place, partner: '', affiliate: false, items: [] };
    if (!this.viator.on) return none;
    // Beside a stay, tours of the town. Beside an activity, that one and others like it.
    const words = ask.want === 'do' && ask.name ? searchWords(ask.name, ask.place) : [ask.place, ask.place === ask.destination ? '' : ask.destination].filter(Boolean).join(' ');
    try {
      let found = await this.viator.search(words, ask.search);
      if (!found.length && ask.search.start) found = await this.viator.search(words);
      return { place: ask.place, partner: partnerName('viator'), affiliate: found.some((deal) => deal.earns), items: found.map(({ earns: _earns, ...deal }) => ({ ...deal, go: { partner: 'viator', vertical: 'activity', product: deal.product, words, place: ask.place, destination: ask.destination } })) };
    } catch (error) {
      this.logger.warn(`No deals from Viator: ${(error as Error).message}`);
      return none;
    }
  }

  // ── About a place ─────────────────────────────────────────────────────────

  /** Rating, hours, photos and reviews from Google, read now and not kept. */
  async placeDetails(body: unknown, who: string) {
    const ask = parsePlaceAsk(body);
    this.limit.take(`place:${who}`, 40);
    try {
      let id = ask.placeId;
      if (!id) {
        const country = codeOf(ask.destination);
        const name = officialName(ask.name);
        const [match] = await this.google.search([name, ask.place || ask.destination].filter(Boolean).join(', '), country, null, 1);
        if (match && confidentMatch(name, match, country)) id = match.googlePlaceId;
      }
      return { google: id ? toGooglePlace(await this.google.details(id, placeFields)) : null };
    } catch (error) {
      this.logger.warn(`No place details from Google: ${(error as Error).message}`);
      return { google: null };
    }
  }

  /** One picture for a card, with who took it. */
  async placePhoto(body: unknown, who: string) {
    const ask = parsePlaceAsk(body);
    this.limit.take(`photo:${who}`, 120);
    return { photo: await this.photos.of(ask) };
  }

  /** What to expect there, before it is on a plan. */
  async placeGuide(body: unknown, who: string) {
    const ask = parsePlaceAsk(body);
    if (!guideKinds.has(ask.kind)) return { guide: null };
    return { guide: shown(await this.guideFor(ask, who)) };
  }

  /** The same for something on the plan, saved with it the first time it is opened. */
  async itemGuide(user: Actor, id: string, itemId: string) {
    this.plan(user, id, 'view');
    const row = this.item(id, itemId);
    if (!row.details?.guide && guideKinds.has(row.kind)) await this.saveGuide(row, await this.guideFor(this.askOf(row), user.id));
    return this.view(user, id);
  }

  private askOf(row: PlanItem): PlaceAsk {
    const plan = this.planner.find('plans', (item) => item.id === row.planId)!;
    const day = this.daysOf(plan).find((item) => item.n === row.day);
    return { placeId: row.placeId, name: row.title, place: day?.place ?? '', destination: day?.country || plan.destination, kind: row.kind };
  }

  private async saveGuide(row: PlanItem, guide: PlaceGuide | null) {
    // Read again: they may have changed or removed it while the AI was writing.
    const now = this.planner.find('items', (item) => item.id === row.id);
    if (guide && now && now.title === row.title) await this.planner.put('items', { ...now, details: { ...now.details, guide } });
  }

  private readonly guides = new Map<string, Promise<PlaceGuide>>();
  private readonly guideKey = (ask: PlaceAsk) => ask.placeId || `${ask.name}|${ask.place || ask.destination}`.toLowerCase();

  /** Written once for everyone: from memory, from another plan with the same place, or by the AI now. */
  private knownGuide(ask: PlaceAsk) {
    const saved = ask.placeId ? this.planner.find('items', (row) => row.placeId === ask.placeId && !!row.details?.guide) : undefined;
    return saved?.details.guide ?? null;
  }

  private async guideFor(ask: PlaceAsk, who: string): Promise<PlaceGuide | null> {
    const known = this.knownGuide(ask);
    if (known) return known;
    const key = this.guideKey(ask);
    const writing = this.guides.get(key);
    if (writing) return writing.catch(() => null);
    if (!this.ai.configured()) return null;
    await this.allowance.check(who, 'guide');
    const meanwhile = this.guides.get(key);
    if (meanwhile) return meanwhile.catch(() => null);
    const next = this.allowance.use(who, () => this.ai.guide(ask.name, ask.kind, ask.place, ask.destination), 'guide');
    if (this.guides.size > 2000) this.guides.clear();
    this.guides.set(key, next);
    try {
      return await next;
    } catch (error) {
      this.guides.delete(key);
      this.ai.warn('The place guide', error);
      return null;
    }
  }

  private async searchPlaces(destination: string, place: string, q: string, limitKey: string, perMinute: number, only: 'stay' | 'eat' | '' = '') {
    const query = q.trim().slice(0, 120);
    const country = codeOf(destination);
    const own = (words: string) => this.catalogPlaces(place, words).filter((row) => only !== 'eat' || row.kind === 'Food');
    if (!query) return { place, source: 'catalog', results: own('') };
    this.limit.take(limitKey, perMinute);
    try {
      const near = await this.google.center(place, country);
      const found = await { stay: () => this.google.stays(query, country, near), eat: () => this.google.food(query, country, near), '': () => this.google.search(query, country, near, 8) }[only]();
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
          kind: only === 'stay' ? 'Stay' as const : only === 'eat' ? 'Food' as const : kindFor(row.types),
        })),
      };
    } catch (error) {
      this.logger.warn(`Place search fell back to the built-in list: ${(error as Error).message}`);
      return { place, source: 'catalog', results: own(query) };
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

  private roleOf(user: Actor, plan: TripPlan): PlanRole | null {
    if (plan.ownerId === user.id) return 'owner';
    return this.planner.find('members', (row) => row.planId === plan.id && row.userId === user.id)?.role ?? null;
  }

  /** The plan, if this person may do that much with it: look, change it, or run it. */
  private plan(user: Actor, id: string, need: 'view' | 'edit' | 'owner'): TripPlan {
    const plan = this.planner.find('plans', (row) => row.id === id);
    if (!plan) throw new NotFoundException('That trip was not found');
    const role = this.roleOf(user, plan);
    if (!role) throw new ForbiddenException('That trip belongs to someone else');
    if (need === 'edit' && role === 'viewer') throw new ForbiddenException('You can look at this trip. Ask the owner to let you change it');
    if (need === 'owner' && role !== 'owner') throw new ForbiddenException('Only the person who made this trip can do that');
    return plan;
  }

  /** Tells the others on a shared trip what this person changed. Until they look, everything one person did is one line. */
  async changed(user: Actor, id: string, what: string) {
    const plan = this.planner.find('plans', (row) => row.id === id);
    const others = plan ? this.others(plan, user.id) : [];
    if (!plan || !others.length) return;
    await this.notifications.tell(others, {
      kind: 'trip_change', topic: `trip:${id}`, actorId: user.id, title: `${this.notifications.nameOf(user.id)} changed ${plan.title}`, body: what, go: `/trips/plan/${id}`,
      joined: (count) => ({ body: `${what}, and ${count - 1} more ${count === 2 ? 'change' : 'changes'}` }),
    });
  }

  private others(plan: TripPlan, but: string) {
    return [plan.ownerId, ...this.planner.filter('members', (row) => row.planId === plan.id).map((row) => row.userId)].filter((id) => id !== but);
  }

  viewable(user: Actor, id: string) {
    return this.plan(user, id, 'view');
  }

  nightsOf(id: string) {
    return nightsIn(this.stopsOf(id));
  }

  editable(user: Actor, id: string) {
    return this.plan(user, id, 'edit');
  }

  /** `builds`: the creator's own trip this becomes the working copy of. */
  async create(user: Actor, body: unknown, builds?: string) {
    const input = parseCreatePlan(body);
    let template: TripTemplate | null = null;
    if (input.mode === 'creator') {
      if (!input.templateId) throw new BadRequestException('Pick a trip to start from');
      template = this.template(input.templateId);
      this.requireVisible(template, user.id);
      if (builds && template.id !== builds) throw new BadRequestException('That is another trip');
      if (!this.unlocked(template, user.id)) throw new ForbiddenException('Unlock this trip first');
    }
    const profile = this.store.getProfiles().find((row) => row.id === user.id) as Profile | undefined;
    const built = buildPlan({
      ownerId: user.id,
      answers: input.answers,
      mode: input.mode,
      template,
      by: builds ? '' : (this.profiles().get(template?.creatorId ?? '')?.displayName ?? ''),
      route: input.route,
      overnight: input.getting?.overnight,
      items: input.items && input.mode !== 'creator' ? await this.pinned(input.items, input.answers, input.route) : undefined,
      homeAirport: startAirport(input.getting?.from ?? '', profile),
      builds,
    });
    // Everybody who uses a creator's trip starts from their own home.
    // A trip that is over has no way there left to sort.
    if (!builds && !mayBeOver(this.daysOf(built.plan, built.stops).at(-1)?.date ?? '')) built.items.push(...this.legsFor(user.id, built, input.getting, input.mode === 'creator' ? {} : input.journey, input.mode));
    const total = nightsIn(built.stops) + 1;
    if (built.items.some((row) => row.day > total)) throw new BadRequestException(`This trip has ${total} days`);
    // Drafted items were looked up before the plan was built; a template's or built-in plan's are looked up here.
    const items = input.items && input.mode !== 'creator' ? built.items : await this.pinned(built.items, input.answers, built.stops);
    await this.planner.put('plans', built.plan);
    await this.planner.put('stops', built.stops);
    await this.planner.put('items', items);
    await this.planner.put('checks', built.checks);
    return { ...(await this.open(user, built.plan.id)), created: built.keys };
  }

  /** "Use for a new trip": the days of a trip they can see, as a trip of their own. `{startDate}`, or `{month}` while the dates are open. */
  async copy(user: Actor, id: string, body: unknown) {
    this.limit.take(`trip-copy:${user.id}`, 10, undefined, slowDown);
    const plan = this.plan(user, id, 'view');
    if (isBuild(plan)) throw new BadRequestException('Publish this trip, then use it from your page');
    const template = plan.templateId ? this.planner.find('templates', (row) => row.id === plan.templateId) : undefined;
    // What a creator sells is not passed on for free by somebody who bought it.
    if (template && plan.ownerId !== user.id && !this.unlocked(template, user.id)) throw new ForbiddenException("This trip was made from a creator's itinerary. Unlock it on their page to use it");
    const { startDate, month } = (body ?? {}) as { startDate?: unknown; month?: unknown };
    const said = typeof month === 'string' && /^[A-Z][a-z]{2} \d{4}$/.test(month) ? month : '';
    const copy = await this.copyOf(user, plan, startDate ? { dateMode: 'specific', startDate: parseStartDate(body) } : { dateMode: 'flexible', startDate: startFromMonth(said), month: said });
    return this.open(user, copy.id);
  }

  /** `builds`: the creator's own trip this becomes the working copy of. */
  async copyOf(user: Actor, plan: TripPlan, when: Pick<TripPlan, 'dateMode' | 'startDate'> & { month?: string }, builds?: string) {
    const now = new Date().toISOString();
    const planId = randomUUID();
    const from = this.stopsOf(plan.id);
    const own = plan.ownerId === user.id;
    const profile = this.store.getProfiles().find((row) => row.id === user.id) as Profile | undefined;
    const copy: TripPlan = {
      ...plan,
      id: planId,
      ownerId: user.id,
      ...when,
      month: when.dateMode === 'specific' ? monthOf(when.startDate) : (when.month ?? ''),
      brief: own ? plan.brief : '',
      templateId: builds ? null : plan.templateId,
      buildsTemplateId: builds ?? null,
      homeAirport: own ? plan.homeAirport : startAirport('', profile),
      storySlug: null,
      inviteCode: '',
      inviteRole: 'editor',
      createdAt: now,
      updatedAt: now,
    };
    const stops = from.map((row) => ({ ...row, id: randomUUID(), planId, nightlyPaise: 0 }));
    const skipped = new Set(this.planner.filter('visits', (row) => row.planId === plan.id && row.state === 'skipped').map((row) => row.itemId));
    const items = copyItems(this.itemsOf(plan.id), { planId, ownerId: user.id, last: this.daysOf(plan, from).length, india: this.allIndia(plan, from), skipped, now });
    await this.planner.put('plans', copy);
    await this.planner.put('stops', stops);
    if (items.length) await this.planner.put('items', items);
    return copy;
  }

  /** Whether the whole trip is inside India: then trains, buses and cars go there too. */
  private allIndia(plan: TripPlan, stops: PlanStop[]) {
    return [plan.destination, ...countriesIn(stops)].every((name) => this.isIndia(name));
  }

  /** The way there and back: as picked in the draft, or as answered when they fill the days themselves. */
  private legsFor(ownerId: string, built: BuiltPlan, getting: Getting | null, picked: Partial<Journey>, mode: PlanMode): PlanItem[] {
    const { plan, stops, items } = built;
    const said = getting ?? { from: '', mode: '' as const, arrive: '' as const, leave: '' as const };
    const modes = modesTo(plan.destination, this.allIndia(plan, stops) || legNames.some((leg) => (picked[leg]?.ways.length ?? 0) > 1));
    const journey: Partial<Journey> = legNames.some((leg) => picked[leg])
      ? Object.fromEntries(Object.entries(picked).map(([leg, row]) => [leg, legChoice(waysFor(modes, row.ways), row.mode)]))
      : mode === 'self' && said.mode && modes.includes(said.mode)
        ? { there: legChoice(waysFor(modes, []), said.mode), home: legChoice(waysFor(modes, []), said.mode) }
        : {};
    return legSeeds(journey, said, stops).map((seed) => ({
      ...seed,
      id: randomUUID(),
      planId: plan.id,
      position: items.filter((row) => row.day === seed.day).length,
      partner: '',
      confirmation: '',
      note: '',
      ref: '',
      placeId: '',
      lat: null,
      lng: null,
      address: '',
      mapsUrl: '',
      photoName: '',
      addedBy: ownerId,
      createdAt: plan.createdAt,
    }));
  }

  /**
   * What Google said about a place, for half an hour: a draft is checked, changed
   * and saved within minutes, and each step needs the same places. Null: not known there.
   */
  private readonly looked = new Map<string, { until: number; found: Partial<SeedItem> | null }>();

  private lookedUp(title: string, place: string) {
    const row = this.looked.get(lookKey(title, place));
    return row && row.until > Date.now() ? row : undefined;
  }

  /** Whether Google was asked for this place and does not know it. */
  unknown(title: string, place: string) {
    return this.lookedUp(title, place)?.found === null;
  }

  /** Finds the AI's and creators' places on Google so they show on the map. Unsure matches stay unpinned. */
  async pinned<T extends SeedItem>(items: T[], answers: Answers, route?: RouteStop[]): Promise<T[]> {
    const trip = answers.countries?.length ? answers.countries : [answers.destination];
    const days = daysFromStops((route ?? []).map((row) => ({ ...row, country: countryOf(row.place, row.country, trip), stayName: '' })), '');
    const baseOf = (row: T) => {
      const day = days.find((item) => item.n === row.day);
      return { day, place: day?.place ?? answers.destination, country: day?.country || answers.destination };
    };
    const found = new Map<T, Partial<SeedItem>>();
    const open = items.filter((row) => (row.source === 'ai' || row.source === 'template') && !row.placeId && (row.kind === 'Sight' || row.kind === 'Food' || row.kind === 'Activity'));
    const wanted = open
      .filter((row) => {
        const known = this.lookedUp(row.title, baseOf(row).place);
        if (known?.found) found.set(row, known.found);
        return !known;
      })
      .slice(0, maxPinned);
    if (!process.env.GOOGLE_MAPS_SERVER_KEY || !open.length) return items;
    if (this.looked.size > 2000) this.looked.clear();
    await Promise.all(
      wanted.map(async (row) => {
        const { day, ...base } = baseOf(row);
        const keep = (what: Partial<SeedItem> | null) => this.looked.set(lookKey(row.title, base.place), { until: Date.now() + 30 * 60_000, found: what });
        try {
          // On a day trip most things are there, not where they sleep.
          for (const at of [...(day?.trips ?? []), base]) {
            const code = codeOf(at.country);
            // The first answer can be a stall or the local name; the place itself is often next.
            const options = await this.google.search(`${officialName(row.title)}, ${at.place}`, code, null, 3);
            const match = options.find((option) => confidentMatch(officialName(row.title), option, code));
            if (!match) continue;
            const place = { placeId: match.googlePlaceId, lat: match.lat, lng: match.lng, address: match.address, mapsUrl: match.mapsUrl, photoName: match.photoName };
            found.set(row, place);
            keep(place);
            return;
          }
          keep(null);
        } catch {
          // The plan is still useful without this pin.
        }
      }),
    );
    return items.map((row) => ({ ...row, ...found.get(row) }));
  }

  list(user: Actor) {
    return this.planner
      .filter('plans', (row) => !isBuild(row) && this.roleOf(user, row) !== null)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((plan) => ({ ...this.summary(plan), share: this.shareView(user, plan) }));
  }

  /** Dates are only shown once the traveler has fixed them. */
  daysOf(plan: TripPlan, stops = this.stopsOf(plan.id)) {
    return daysFromStops(stops, plan.dateMode === 'flexible' ? '' : plan.startDate);
  }

  /** A completed trip: nothing to book, prepare or be reminded of any more. */
  over(plan: TripPlan, stops = this.stopsOf(plan.id)) {
    const days = this.daysOf(plan, stops);
    return isOver((this.homeDay(plan, days, this.itemsOf(plan.id)) ?? days.at(-1))?.date ?? '');
  }

  /** The answers behind a saved plan, for the agent and the partner searches. */
  answersOf(plan: TripPlan): Answers {
    const stops = this.stopsOf(plan.id);
    return {
      destination: plan.destination,
      areas: stops.map((row) => row.place),
      places: stops.map(({ place, country = '', nights, overnight = false }) => ({ place, country, nights, overnight })),
      countries: countriesIn(stops),
      dateMode: plan.dateMode ?? 'specific',
      month: plan.month,
      startDate: plan.startDate,
      days: nightsIn(stops) + 1,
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

  /** The places in order, each with its country. Trips from before 2027 hold one country for all of them. */
  stopsOf(planId: string): PlanStop[] {
    const rows = this.planner.filter('stops', (row) => row.planId === planId).sort((a, b) => a.position - b.position);
    if (rows.every((row) => row.country)) return rows;
    const plan = this.planner.find('plans', (row) => row.id === planId);
    const trip = splitCountries(plan?.destination ?? '');
    return rows.map((row) => ({ ...row, country: countryOf(row.place, row.country, trip) }));
  }

  /** What is on the trip, day by day. A planned journey steps aside for its ticket, and comes back when that is removed. */
  itemsOf(planId: string) {
    return withTickets(this.savedItems(planId));
  }

  private savedItems(planId: string) {
    return this.planner.filter('items', (row) => row.planId === planId).sort((a, b) => a.day - b.day || a.position - b.position);
  }

  /** How people can get to this trip from home. */
  private modesOf(plan: TripPlan, items: PlanItem[]) {
    return modesTo(plan.destination, this.allIndia(plan, this.stopsOf(plan.id)) || items.some((row) => (row.details?.ways?.length ?? 0) > 1));
  }

  /** `open` counts what nobody has sorted yet, the same rows the app lists, so a trip is never "all booked" with a night or a ride missing. */
  private bookingStats(items: PlanItem[], open: number, over: boolean) {
    // A journey that is still to book is counted under `open`.
    const bookable = items.filter((row) => row.booking !== 'none' && !openLeg(row));
    const done = bookable.filter((row) => row.booking === 'booked' || row.booking === 'attached');
    const total = over ? done.length : bookable.length + open;
    const spent = done.reduce((a, row) => a + row.pricePaise, 0);
    const pct = total ? Math.round((done.length / total) * 100) : 0;
    return {
      total,
      done: done.length,
      spent: rupeesOf(spent),
      pct,
      text: over ? (total ? `${total} ${total === 1 ? 'booking' : 'bookings'} kept` : 'No bookings kept') : total === 0 ? 'Nothing to book yet' : done.length === total ? 'Everything is booked' : `${done.length} of ${total} booked`,
    };
  }

  /** Its name, dates and places, for a page about it. */
  about(plan: TripPlan) {
    const { title, dateRange, places } = this.summary(plan);
    return { title, dateRange, places };
  }

  private summary(plan: TripPlan) {
    const stops = this.stopsOf(plan.id);
    const items = this.itemsOf(plan.id);
    const shapes = this.daysOf(plan, stops);
    const open = this.todo(items, shapes, plan, stops).length;
    const nights = nightsIn(stops);
    // Home the next morning is one more day away.
    const count = nights + 1 + (this.homeDay(plan, shapes, items) ? 1 : 0);
    const end = addDays(plan.startDate, count - 1);
    const over = this.over(plan, stops);
    // The day it is in India: in UTC a trip would read a day further off until 5:30 in the morning.
    const today = indiaToday();
    const flexible = plan.dateMode === 'flexible';
    const daysToGo = Math.round((Date.parse(`${plan.startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    return {
      id: plan.id,
      title: plan.title,
      destination: countriesIn(stops)[0] || plan.destination,
      countries: countriesIn(stops),
      homeCountries: [...new Set((countriesIn(stops).length ? countriesIn(stops) : [plan.destination]).map(homeCountry))],
      cover: plan.cover,
      mode: plan.mode,
      dateMode: plan.dateMode ?? 'specific',
      month: plan.month,
      startDate: flexible ? '' : plan.startDate,
      endDate: flexible ? '' : end,
      nights,
      travellers: plan.travellers,
      who: plan.who,
      places: stops.map((row) => row.place).filter((place, i, all) => place !== all[i - 1]),
      buildsTripId: plan.buildsTemplateId ?? '',
      dateRange: isBuild(plan) ? `${count} days` : flexible ? `${plan.month || 'Dates open'} · ${count} days` : `${dayLabel(plan.startDate).label} – ${dayLabel(end).label}${over ? ` ${end.slice(0, 4)}` : ''}`,
      daysToGo,
      bookings: this.bookingStats(items, open, over),
      progress: progressView(this.planner, plan.id),
    };
  }

  /** Where each typed place is, once Google has answered. Null when it is not on the map. */
  private readonly typedPlaces = new Map<string, { lat: number; lng: number } | null>();

  private pointOf(place: string, destination: string) {
    const known = areaNamed(place, destination) ?? islandNamed(place, destination);
    if (known) return { lat: known.lat, lng: known.lng };
    return this.typedPlaces.get(`${place}|${destination}`.toLowerCase()) ?? null;
  }

  /** Looks up places the traveler typed, so the plan's map can open there. Known areas need no lookup. */
  private async locate(plan: TripPlan) {
    const typed = this.stopsOf(plan.id).filter((row) => !areaNamed(row.place, row.country) && !islandNamed(row.place, row.country ?? ''));
    const airports = this.flightsOf(plan).flatMap(({ from, to }) => [from, to]);
    await Promise.all([
      ...[...new Map(typed.map((row) => [`${row.place}|${row.country}`.toLowerCase(), row])).values()].map((row) => this.findTown(row.place, row.country ?? '')),
      ...[...new Set(airports)].map((code) => this.findAirport(code)),
    ]);
  }

  /** Where each airport is, once Google has answered. In memory only, like the towns. */
  private readonly airportPoints = new Map<string, { lat: number; lng: number } | null>();

  private async findAirport(code: string) {
    const name = airportName(code);
    if (!name || this.airportPoints.has(code) || !process.env.GOOGLE_MAPS_SERVER_KEY) return;
    try {
      const [match] = await this.google.search(`${name} ${code}`, '', null, 1);
      this.airportPoints.set(code, match && /airport/i.test(match.name) ? { lat: match.lat, lng: match.lng } : null);
    } catch {
      // The next visit tries again.
    }
  }

  /** The airports of every flight on the trip. */
  private flightsOf(plan: TripPlan) {
    const flights = this.itemsOf(plan.id).filter((row) => row.kind === 'Flight');
    if (!flights.length) return [];
    const stops = this.stopsOf(plan.id);
    const days = this.daysOf(plan, stops);
    const answers = this.answersOf(plan);
    return flights.map((row) => this.airportsOf(row, plan, answers, days, stops).airports);
  }

  /** Where a typed town is. Kept in memory only; when the map does not answer, the next visit tries again. */
  private async findTown(place: string, country: string) {
    const at = `${place}|${country}`.toLowerCase();
    const known = this.typedPlaces.get(at);
    if (known !== undefined || !process.env.GOOGLE_MAPS_SERVER_KEY) return known ?? null;
    try {
      const code = codeOf(country);
      const [match] = await this.google.search(ourName(place) === country ? place : `${place}, ${country}`, code, null, 1);
      const point = match && confidentMatch(place, match, code) ? { lat: match.lat, lng: match.lng } : null;
      if (this.typedPlaces.size > 2000) this.typedPlaces.clear();
      this.typedPlaces.set(at, point);
      return point;
    } catch {
      return null;
    }
  }

  /** The plan as the traveler opens it, with every place it can put on the map. */
  async open(user: Actor, id: string) {
    await this.locate(this.plan(user, id, 'view'));
    return this.view(user, id);
  }

  /** The weather of each day. Nothing while the trip has no dates: a month is a guess then. */
  async weatherOf(user: Actor, id: string) {
    const plan = this.plan(user, id, 'view');
    if (this.over(plan)) return this.weather.of([]);
    await this.locate(plan);
    return this.weather.of(
      this.daysOf(plan, this.stopsOf(id)).flatMap((day) => {
        const country = day.country || plan.destination;
        const point = day.date && !day.home ? this.pointOf(day.place, country) : null;
        return point ? [{ n: day.n, date: day.date, place: day.place, country, ...point }] : [];
      }),
    );
  }

  view(user: Actor, id: string) {
    const plan = this.plan(user, id, 'view');
    const stops = this.stopsOf(id);
    const days = this.daysOf(plan, stops);
    const saved = this.itemsOf(id).map((row) => this.withNights(row, stops));
    const homeDay = this.homeDay(plan, days, saved);
    const shownDays = homeDay ? [...days, homeDay] : days;
    // What was on the day they got home comes back to the last one when that day is gone.
    const items = saved.map((row) => (row.day > shownDays.length ? { ...row, day: shownDays.length } : row));
    const share = this.shareView(user, plan);
    const visits = new Map(this.planner.filter('visits', (row) => row.planId === id).map((row) => [row.itemId, row.state]));
    const logs = new Map(this.planner.filter('dayLogs', (row) => row.planId === id).map((row) => [row.onDate, row]));
    const names = new Map(share.people.map((row) => [row.id, row.you ? 'You' : row.name.split(' ')[0]]));
    const fullAnswers = this.answersOf(plan);
    const over = this.over(plan, stops);
    const shown = (row: PlanItem) => ({
      ...this.itemView(row),
      visit: visits.get(row.id) ?? '',
      ...(row.kind === 'Flight' ? this.airportsOn(row, plan, fullAnswers, items, days, stops) : {}),
      ...(row.kind === 'Flight' && share.role !== 'viewer' && !over ? this.rideTo(row, plan, fullAnswers, items, days, stops) : {}),
      ...(over ? {} : this.bookAt(row, plan, fullAnswers, days, stops)),
      ...(!over && plan.templateId && (row.booking === 'none' || row.booking === 'to_book') && row.details?.bookUrl ? { creatorLink: creatorLink(plan.templateId, row.details.bookUrl, row.details.by ?? '') } : {}),
      ...(openLeg(row) ? { mapUrl: legMap(row, days[row.day - 1]?.place ?? '', days[row.day - 1]?.country || plan.destination) } : {}),
      ...(landsAfter(row) ? { landsAfter: landsAfter(row) } : {}),
      ...(row.details?.back ? backTo(row, items, days) : {}),
      ...(share.role === 'viewer' ? { confirmation: '', note: '', files: [], savedLinks: [] } : {}),
      addedBy: share.people.length > 1 && row.addedBy ? (names.get(row.addedBy) ?? '') : '',
    });
    const { startDate: _placeholder, ...answers } = fullAnswers;
    const leavesOn = (n: number) => {
      const row = nightRide(items, n);
      return row ? { itemId: row.id, kind: row.kind, title: row.title, time: row.time } : null;
    };
    const todo = this.todo(items, days, plan, stops);
    // Asked as "how was it", never as something to book. Apart from `todo`, which older apps show as still to do.
    const missing = over && share.role !== 'viewer' ? this.gaps(items, days, plan, stops).map(({ bookAt: _links, ...row }) => row) : [];
    return {
      ...this.summary(plan),
      share,
      answers,
      homeAirport: plan.homeAirport,
      templateId: plan.templateId,
      from: this.notesFor(plan),
      stops: stops.map((st) => {
        const stay = items.find((row) => row.ref === `stay-${st.position}`);
        const point = this.pointOf(st.place, st.country || plan.destination);
        return { id: st.id, position: st.position, place: st.place, country: st.country, overnight: st.overnight ?? false, early: st.early ?? '', dayTrip: isDayTrip(stops, st.position), day: arrivesOn(days, st.position), nights: st.nights, stayName: st.stayName, nightly: rupeesOf(st.nightlyPaise), booking: stay?.booking ?? 'to_book', itemId: stay?.id ?? null, lat: point?.lat ?? null, lng: point?.lng ?? null, page: pageOf(st.place, st.country || plan.destination) };
      }),
      todo,
      missing,
      days: shownDays.map((day) => ({
        n: day.n,
        /** They are only getting home: the trip itself ended the evening before. */
        homeward: day === homeDay,
        title: plan.dayTitles?.[day.n] ?? '',
        date: day.date,
        dow: day.dow,
        num: day.num,
        label: day.label,
        place: day.place,
        country: day.country,
        overnight: day.overnight,
        home: day.home,
        trips: day.trips.map(({ place, country }) => ({ place, country })),
        // What arrives in the morning after a night on the way.
        arrivals: items.filter((row) => landsAfter(row) > 0 && row.day + landsAfter(row) === day.n).map((row) => ({ itemId: row.id, kind: row.kind, title: row.title, time: row.details?.arrive ?? '', airport: row.kind === 'Flight' ? this.landsAt(row, plan, fullAnswers, days, stops).name : '' })),
        /** What they leave with that night, after midnight. No stay is needed then. */
        leaves: leavesOn(day.n),
        stay: (day.last && !leavesOn(day.n)) || day.overnight ? day.stay : (this.stayOn(items, day.n)?.title ?? day.stay),
        last: day.last,
        closedAt: logs.get(day.date)?.closedAt ?? '',
        // Theirs, like the notes: people who only look do not see it.
        line: share.role === 'viewer' ? '' : (logs.get(day.date)?.line ?? ''),
        items: items.filter((row) => row.day === day.n).map(shown),
        hops: this.hopsOf(items.filter((row) => row.day === day.n), day.country || plan.destination, (row) => (row.day >= days.length ? null : this.landsAt(row, plan, fullAnswers, days, stops)), (row) => stayBehind(items, days, row), withCar(items)),
        // A day starts at the stay and ends back there. After a night in the air it starts at the airport.
        ...this.endsOf(items, days, day.n, (row) => this.landsAt(row, plan, fullAnswers, days, stops), day.country || plan.destination),
        stays: staysOn(items, days, day.n),
        checkOut: checkOutOf(items, days, day.n),
      })),
      nudges: share.role === 'viewer' || over ? [] : this.nudges(items, days, stops),
      help: this.helpOf(user, plan, days),
      ...this.beforeYouGo(user, plan, share.role, stops, days, items, todo),
      ...(over ? { checks: [] } : {}),
    };
  }

  /** What the creator of this trip wrote about it, while they still show it. */
  private notesFor(plan: TripPlan) {
    const template = plan.templateId ? this.planner.find('templates', (row) => row.id === plan.templateId) : undefined;
    const creator = template?.creatorId ? this.creatorCard(this.profiles().get(template.creatorId)) : null;
    if (!template || !creator || template.status === 'archived') return null;
    try {
      this.requireVisible(template, plan.ownerId);
    } catch {
      return null;
    }
    return { tripId: template.id, by: creator.displayName, username: creator.username, notes: (template.notes ?? []).map(({ id, kind, title }) => ({ id, kind, title })) };
  }

  /** Who to call in each country of the trip. With the plan, so the phone has it without a connection. */
  private helpOf(user: Actor, plan: TripPlan, days: DayShape[]) {
    const { passport } = this.passportOf(user.id);
    const names = new Map<string, Set<string>>();
    const add = (name: string) => {
      const code = codeOf(name) || name;
      names.set(code, (names.get(code) ?? new Set()).add(name));
    };
    for (const day of days) {
      if (day.home) continue;
      add(day.country || plan.destination);
      for (const trip of day.trips) add(trip.country || plan.destination);
    }
    // `names`: what the days call this country, so the app can show the right one first.
    return [...names].map(([code, said]) => ({ ...helpFor(code, countryNameOf(code) || [...said][0], passport, schengen.has(code)), names: [...said] }));
  }

  /** How to get from each place of a day to the next one, where the traveler has not said so themself. */
  private hopsOf(items: PlanItem[], country: string, airportOf: (flight: PlanItem) => { code: string; name: string } | null = () => null, stayOf: (back: PlanItem) => PlanItem | undefined = () => undefined, car = false) {
    const hops: { from: string; to: string; options: ReturnType<typeof hopBetween> }[] = [];
    let before: Pick<PlanItem, 'id' | 'title' | 'lat' | 'lng'> | null = null;
    let landed: PlanItem | null = null;
    for (const row of items) {
      // A note is not a stop. A ride, or a place we cannot put on the map, breaks the chain.
      if (row.kind === 'Note') continue;
      // From the airport they land at.
      const airport = before === null && landed ? airportOf(landed) : null;
      if (airport?.name && !transport.has(row.kind) && row.lat !== null && row.lng !== null) hops.push({ from: landed!.id, to: row.id, options: this.fromAirport(airport, { name: row.title, lat: row.lat, lng: row.lng }, country) });
      landed = row.kind === 'Flight' && landsAfter(row) === 0 ? row : null;
      const next = transport.has(row.kind) || row.lat === null || row.lng === null ? null : row;
      const options = before && next ? hopBetween({ name: before.title, lat: before.lat, lng: before.lng }, { name: next.title, lat: next.lat, lng: next.lng }, country, car) : [];
      if (before && next && options.length) hops.push({ from: before.id, to: next.id, options });
      // Back at the stay, the next place is reached from there.
      const stay = row.details?.back ? stayOf(row) : undefined;
      before = stay && stay.lat !== null ? { id: row.id, title: stay.title.replace(/, \d+ nights?$/, ''), lat: stay.lat, lng: stay.lng } : next;
    }
    return hops;
  }

  /** From an airport to a place. Until we know where the airport is, how long it takes is for Google Maps to say. */
  private fromAirport({ code, name }: { code: string; name: string }, to: { name: string; lat: number; lng: number }, country: string) {
    const ways = airportWays(name, to);
    const point = this.airportPoints.get(code);
    if (!point || ways[0].kind === 'Ferry') return ways;
    const known = hopBetween({ name, ...point }, to, country).filter((way) => way.mode !== 'Walk');
    return known.length ? known : ways;
  }

  /** Both ends of a day. After a night flight there is no stay to leave, so the day starts at the airport. */
  private endsOf(items: PlanItem[], days: DayShape[], n: number, airportOf: (flight: PlanItem) => { code: string; name: string }, country: string): { start: DayEnd | null; end: DayEnd | null } {
    const ends = dayEnds(items, days, n);
    const flight = ends.start || n > days.length ? undefined : items.find((row) => row.kind === 'Flight' && landsAfter(row) > 0 && row.day + landsAfter(row) === n);
    const airport = flight ? airportOf(flight) : null;
    const first = items.find((row) => row.day === n && row.kind !== 'Note');
    if (!flight || !airport?.name || !first || transport.has(first.kind)) return ends;
    const options = first.lat !== null && first.lng !== null ? this.fromAirport(airport, { name: first.title, lat: first.lat, lng: first.lng }, country) : [];
    return { ...ends, start: { title: airport.name, itemId: flight.id, booked: flight.booking === 'booked' || flight.booking === 'attached', placeId: first.id, options } };
  }

  /** The day they only get home: the way back takes the night, or leaves after midnight. Nothing says so but the journey itself. */
  private homeDay(plan: TripPlan, days: DayShape[], items: PlanItem[]): DayShape | null {
    const last = days.at(-1)!;
    if (isBuild(plan) || days.length < 2 || !items.some((row) => (row.day === last.n && landsAfter(row) > 0) || (row.day === last.n + 1 && takesAway(row)))) return null;
    const n = last.n + 1;
    const date = last.date ? addDays(last.date, 1) : '';
    return { ...last, n, date, ...(date ? dayLabel(date) : { dow: 'Day', num: String(n), label: `Day ${n}` }), place: 'Home', country: '', stay: '', last: false, trips: [] };
  }

  /** How many days the traveler sees, with the one they get home on. */
  dayCount(plan: TripPlan) {
    const days = this.daysOf(plan);
    return days.length + (this.homeDay(plan, days, this.itemsOf(plan.id)) ? 1 : 0);
  }

  /** The latest day something may go on. A way home that leaves after midnight makes the day after the trip. */
  private latestDay(plan: TripPlan, row: Pick<PlanItem, 'kind' | 'title' | 'time'>) {
    const days = this.daysOf(plan).length;
    return Math.max(this.dayCount(plan), !isBuild(plan) && days > 1 && leavesInTheNight(row) ? days + 1 : 0);
  }

  /** A creator's stay is for as long as its stop. Its nights are told apart from its name, as for any other stay. */
  private withNights(row: PlanItem, stops: PlanStop[]): PlanItem {
    const stop = row.ref.startsWith('stay-') ? stops[Number(row.ref.split('-')[1])] : undefined;
    return stop ? { ...row, title: row.title.replace(/, \d+ nights?$/, ''), details: { ...row.details, nights: stop.nights } } : row;
  }

  /** A stay the traveler added covers its own nights; a creator's stay covers its stop. */
  private stayOn(items: PlanItem[], n: number) {
    return items.find((row) => row.kind === 'Stay' && !row.ref && n >= row.day && n < row.day + (row.details?.nights ?? 1));
  }

  /** What the trip still needs. A trip that is over needs nothing any more. */
  private todo(items: PlanItem[], days: DayShape[], plan: TripPlan, stops: PlanStop[]) {
    return isOver(days.at(-1)?.date ?? '') ? [] : this.gaps(items, days, plan, stops);
  }

  /** What is not on the trip: flights, a stay for every night, a way between places. */
  private gaps(items: PlanItem[], days: DayShape[], plan: TripPlan, stops: PlanStop[]) {
    type Row = {
      kind: 'Flight' | 'Stay' | 'Move'; place: string; from: string; day: number; nights: number; country: string; leg?: Leg; mode?: string; modes?: string[];
      /** A journey through the night. */
      overnight?: boolean;
      /** They land long before check-in and want the room from the night before. */
      nightBefore?: boolean;
      bookAt?: PartnerLink[];
    };
    const rows: Row[] = [];
    const modes = this.modesOf(plan, items);
    const india = modes.length > 1;
    const answers = this.answersOf(plan);
    // There and back. The kind stays "Flight" for apps that know no other way.
    const travel = (leg: Leg, day: number) => {
      const own = items.find((row) => row.details?.leg === leg);
      if ((own && legDone(own)) || items.some((row) => (row.day === day || (leg === 'home' && row.day > day)) && !isLeg(row) && (row.kind === 'Flight' || isTicket(row, india)))) return [];
      return [{ kind: 'Flight' as const, place: leg === 'there' ? (days[0]?.place ?? '') : 'home', from: leg === 'there' ? '' : days[day - 1].place, day, nights: 0, country: leg === 'there' ? (days[0]?.country ?? '') : '', leg, mode: own?.details.mode ?? '', modes, ...(leg === 'there' && days[0]?.home ? { overnight: true } : {}) }];
    };
    const last = days.length;
    rows.push(...travel('there', 1));
    for (const day of days) {
      if (day.last) continue;
      // One that left yesterday counts today, unless it was the night journey itself.
      const rides = items.filter((row) => transport.has(row.kind) && (row.day === day.n || (row.day + landsAfter(row) === day.n && !days[row.day - 1]?.overnight))).length;
      const moves = movesOn(days, day.n).map((move) => ({ ...move, a: stops[move.from], b: stops[move.to] })).filter(({ a, b }) => a.place !== b.place || a.country !== b.country);
      // One ride settles one change of place; the day of a night train can have two.
      for (const { a, b, overnight } of moves.slice(rides)) {
        const abroad = a.country !== b.country;
        const [way] = movesBetween(a.place, b.place, a.country, b.country);
        const bookAt = abroad && way.kind === 'Flight' ? hopLinks({ place: a.place, country: a.country ?? '' }, { place: b.place, country: b.country ?? '' }, answers, day.date) : [];
        rows.push({ kind: 'Move', place: b.place, from: a.place, day: day.n, nights: 0, country: b.country ?? '', ...(overnight ? { overnight } : {}), ...(bookAt.length ? { bookAt } : {}) });
      }
      if (day.overnight || day.stay || this.stayOn(items, day.n) || nightRide(items, day.n)) continue;
      const open = rows.at(-1);
      if (open?.kind === 'Stay' && open.place === day.place && open.country === day.country && open.day + open.nights === day.n) open.nights += 1;
      else rows.push({ kind: 'Stay', place: day.place, from: '', day: day.n, nights: 1, country: day.country, ...(stops[day.stopIndex].early === 'before' && firstNight(days, day.stopIndex) === day.n ? { nightBefore: true } : {}) });
    }
    if (last > 1) rows.push(...travel('home', last));
    return rows;
  }

  /**
   * Things worth a tap: a journey through the night means one hotel night less,
   * and landing at dawn means hours without a room. `body` goes to the stop.
   */
  private nudges(items: PlanItem[], days: DayShape[], stops: PlanStop[]) {
    type Action = { label: string; body: Record<string, unknown> };
    const rows: { id: string; kind: 'overnight' | 'sameday' | 'early'; stopId: string; day: number; title: string; sub: string; actions: Action[] }[] = [];
    const seen = new Set<number>();
    for (const row of items) {
      const day = days[row.day - 1];
      if (!transport.has(row.kind) || !day || row.source === 'ai') continue;
      const after = landsAfter(row);
      const what = row.kind === 'Commute' ? 'journey' : row.kind.toLowerCase();
      const next = days[row.day + after - 1];
      // Where this journey ends up, and whether it takes the last night here or the first one there.
      const there = day.overnight ? day.toIndex : row.day === 1 && (row.kind === 'Flight' || isLeg(row)) ? 0 : after > 0 && next && !next.last && next.stopIndex !== day.stopIndex ? next.stopIndex : movesOn(days, row.day)[0]?.to;
      if (there === undefined || seen.has(there) || day.last) continue;
      const stop = stops[there];
      if (after > 0 && !day.overnight) {
        const here = there === day.stopIndex;
        const held = this.stayOn(items, row.day);
        const booked = held && (held.booking === 'booked' || held.booking === 'attached');
        seen.add(there);
        rows.push({
          id: `overnight-${stop.id}`,
          kind: 'overnight',
          stopId: stop.id,
          day: row.day,
          title: `Your ${what} to ${stop.place} takes the night`,
          sub: `You arrive the next day, so you need no hotel on day ${row.day}.${booked ? ` ${held.title} is booked for that night: change it with them first.` : ''}`,
          actions: [{ label: 'Take that night out', body: { overnight: true, takes: here ? 'here' : 'before' } }],
        });
      } else if (after === 0 && day.overnight && row.time && row.details?.arrive && !movesOn(days, row.day).some((move) => !move.overnight)) {
        seen.add(there);
        rows.push({ id: `sameday-${stop.id}`, kind: 'sameday', stopId: stop.id, day: row.day, title: `Your ${what} arrives the same day`, sub: `So you need a hotel in ${stop.place} that night.`, actions: [{ label: 'Add that night', body: { overnight: false, takes: 'here' } }] });
      }
      const lands = row.details?.arrive ?? '';
      const early = /^\d\d:\d\d$/.test(lands) ? lands < '09:00' : isLeg(row) && row.details.part === 'Night' && openLeg(row);
      const first = row.day + after;
      if (early && !stop.early && stop.nights > 0 && (day.overnight || after === 0) && firstNight(days, there) === first) {
        rows.push({
          id: `early-${stop.id}`,
          kind: 'early',
          stopId: stop.id,
          day: first,
          title: lands ? `You arrive in ${stop.place} at ${lands}` : `You arrive in ${stop.place} after midnight`,
          sub: 'Most hotels give you the room after 14:00. Book the night before too, or leave your bags and start the day.',
          actions: [{ label: 'Book the night before', body: { early: 'before' } }, { label: 'Leave the bags', body: { early: 'bags' } }],
        });
      }
    }
    return rows;
  }

  /** The entry rules of every country on this trip, for the owner's passport and the day they land there. */
  private visitsOf(plan: TripPlan, days = this.daysOf(plan)): TripVisit[] {
    return tripEntries({ destination: plan.destination, startDate: plan.startDate, flexible: plan.dateMode === 'flexible' }, this.passportOf(plan.ownerId).passport, days);
  }

  private beforeYouGo(user: Actor, plan: TripPlan, role: PlanRole, stops: PlanStop[], days: DayShape[], items: PlanItem[], todo: ReturnType<PlannerService['todo']>) {
    const { assumed } = this.passportOf(plan.ownerId);
    const visits = this.visitsOf(plan, days);
    const saved = new Map(this.planner.filter('checks', (row) => row.planId === plan.id && !!row.key).map((row) => [row.key, row]));
    const looking = role === 'viewer';
    const level = (plan.budget as string) === 'Splurge' ? 'Luxury' : plan.budget;
    const checks = tripChecks(visits, days.length, stops.map((row) => row.place)).map((row) => {
      const visit = visits.find((item) => (row.country ? item.code === row.country : true))!;
      const { guide, landing } = visit;
      const mark = saved.get(row.key);
      const settled = { done: mark?.done ?? false, auto: false, sub: row.sub, ...(row.rule === 'visa' && row.attach === '' ? { done: true, auto: true } : this.settledByTrip(row.key, items, todo)) };
      const passports = row.rule === 'passport' ? this.passportsOf(user, plan, mark, visits) : null;
      if (passports) Object.assign(settled, passportSummary(passports.lines, passports.people, settled.done));
      // Only when a visa is needed, and for real dates.
      const visas = row.rule === 'visa' && row.attach !== '' && landing ? this.visasOf(user, plan, saved.get('passport'), visit) : null;
      if (visas) Object.assign(settled, visaSummary(visas.lines, visas.people, settled.done));
      return {
        ...row,
        sub: looking && (passports || visas) ? row.sub : settled.sub,
        done: settled.done,
        // Done because of what is on the trip, or because no visa is needed: there is nothing to untick.
        auto: settled.auto,
        urgent: row.urgent && !settled.done,
        choice: looking ? '' : (mark?.choice ?? ''),
        ...(passports && !looking ? { passports } : {}),
        ...(visas && !looking ? { visas } : {}),
        ...this.attachments(looking ? () => false : (file) => file.planId === plan.id && file.checkKey === row.key),
        partners: settled.done && row.rule !== 'esim' ? [] : row.rule === 'visa' && (!guide.specific || row.attach === '') ? [] : this.checkPartners(row.rule, plan, todo, visit.country),
        partnersTitle: partnersTitles[row.rule] ?? '',
        // Only a starting point: the traveler changes the amount a day in the app.
        ...(row.rule === 'money-sim' ? { spending: { perDay: dailySpending(visit.country, level), days: visits.length > 1 ? daysIn(visit, days) : days.length, people: (plan.adults ?? plan.travellers) + (plan.children ?? 0) } } : {}),
      };
    });
    const entry = (visit: TripVisit) => ({
      country: visit.guide.country,
      countryName: visit.guide.countryName,
      passport: visit.guide.passport,
      passportAssumed: assumed,
      headline: visit.guide.headline,
      summary: visit.guide.summary,
      specific: visit.guide.specific,
      checkedOn: visit.guide.checkedOn,
      sources: visit.guide.sources,
    });
    const main = visits.find((row) => row.own) ?? visits[0];
    return {
      // For apps that know one country a trip.
      entry: main ? entry(main) : null,
      entries: visits.map((visit) => ({
        ...entry(visit),
        code: visit.code,
        names: visit.names,
        visits: visit.entries.map((row) => ({ from: row.from, to: row.to, label: row.from === row.to ? days[row.from - 1].label : `${days[row.from - 1].label} – ${days[row.to - 1].label}` })),
      })),
      checks,
    };
  }

  /** Flights and stays are done once they are on the trip and booked. */
  private settledByTrip(key: string, items: PlanItem[], todo: ReturnType<PlannerService['todo']>) {
    if (key !== 'flights' && key !== 'stay') return {};
    const kind = key === 'flights' ? 'Flight' : 'Stay';
    const open = todo.filter((row) => row.kind === kind);
    const last = Math.max(...items.map((row) => row.day), 0);
    const india = (open[0]?.modes?.length ?? 0) > 1 || items.some((row) => (row.details?.ways?.length ?? 0) > 1);
    // A journey that is only planned is under `open` already.
    const mine = items.filter((row) => (key === 'flights' ? legDone(row) || (!isLeg(row) && (row.kind === 'Flight' || ((row.day === 1 || row.day === last) && isTicket(row, india)))) : row.kind === kind));
    const unbooked = mine.filter((row) => row.booking !== 'booked' && row.booking !== 'attached' && !legDone(row));
    if (mine.length && !open.length && !unbooked.length) return { done: true, auto: true, sub: key === 'flights' ? (mine.some(legDone) || india ? 'Sorted, there and back' : 'Booked, there and back') : 'Booked for every night' };
    if (!mine.length) return {};
    if (unbooked.length) return { sub: `${unbooked.length} on your trip still to book` };
    if (key === 'flights') return { sub: `The ${india ? 'way' : 'flight'} ${open[0].leg} is ${india ? 'not booked yet' : 'missing'}` };
    const missing = open.reduce((sum, row) => sum + row.nights, 0);
    return { sub: `${missing} ${missing === 1 ? 'night' : 'nights'} without a stay` };
  }

  /** Whose passports and visas this trip checks. Until someone is picked, the owner's own. */
  private travelersOf(plan: TripPlan, mark: PlanCheck | undefined) {
    const known = this.planner.filter('travelers', (row) => row.ownerId === plan.ownerId || this.planner.filter('members', (m) => m.planId === plan.id && m.userId === row.ownerId).length > 0);
    const picked = (mark?.travelers ?? []).flatMap((id) => known.filter((row) => row.id === id));
    return {
      people: Math.max(1, (plan.adults ?? plan.travellers) + (plan.children ?? 0) + (plan.infants ?? 0)),
      travelers: picked.length ? picked : known.filter((row) => row.ownerId === plan.ownerId && row.isMe),
    };
  }

  private visasOf(user: Actor, plan: TripPlan, mark: PlanCheck | undefined, visit: TripVisit) {
    const { people, travelers } = this.travelersOf(plan, mark);
    const last = addDays(plan.startDate, visit.entries.at(-1)!.to - 1);
    return { country: visit.code, people, lines: visaLines(travelers, visit.code, visit.landing, last, user.id, visit.entries.length) };
  }

  private passportsOf(user: Actor, plan: TripPlan, mark: PlanCheck | undefined, visits: TripVisit[]) {
    const { people, travelers } = this.travelersOf(plan, mark);
    // Only the month is known: count from its last day, to be safe.
    const [year, month] = plan.startDate.split('-').map(Number);
    const first = plan.dateMode === 'flexible' ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : plan.startDate;
    const landing = addDays(first, passportDay(visits) - 1);
    return { neededUntil: passportNeededUntil(landing), people, lines: passportLines(travelers, landing, user.id) };
  }

  /** Picks which of your own travellers go on this trip. Those of the people planning with you stay. */
  async setTravelers(user: Actor, id: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const ids = (body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.length > maxTravelers || !ids.every((row) => typeof row === 'string')) throw new BadRequestException('Pick who is travelling');
    const own = new Set(this.planner.filter('travelers', (row) => row.ownerId === user.id).map((row) => row.id));
    if (!ids.every((row) => own.has(row))) throw new BadRequestException('Pick from your own travellers');
    const visits = this.visitsOf(plan);
    const rule = tripRules(visits).find((row) => row.key === 'passport');
    if (!rule) throw new NotFoundException('This trip needs no passport');
    const mark = this.planner.find('checks', (row) => row.planId === id && row.key === 'passport');
    const others = this.passportsOf(user, plan, mark, visits).lines.filter((row) => !row.mine).map((row) => row.id);
    await this.saveCheck(plan, rule, { travelers: [...others, ...new Set(ids as string[])] });
    return this.view(user, id);
  }

  /** What people keep with a booking or a line of the list. */
  private attachments(match: (row: { planId: string; itemId: string | null; checkKey?: string }) => boolean) {
    const byAge = (a: { createdAt: string }, b: { createdAt: string }) => a.createdAt.localeCompare(b.createdAt);
    return {
      files: this.planner.filter('files', match).sort(byAge).map(fileView),
      savedLinks: this.planner.filter('links', match).sort(byAge).map(({ id, url, label }) => ({ id, url, label })),
    };
  }

  /** Who sells what a line of the list asks for. */
  private checkPartners(key: string, plan: TripPlan, todo: ReturnType<PlannerService['todo']>, destination: string): PartnerLink[] {
    if (key === 'flights') return flightOptions(this.answersOf(plan), /^[A-Z]{3}$/.test(plan.homeAirport) ? plan.homeAirport : 'BLR', todo.find((row) => row.kind === 'Flight')?.leg ?? 'there').links;
    if (key === 'stay') {
      const open = todo.find((row) => row.kind === 'Stay');
      if (!open) return [];
      const first = plan.dateMode === 'flexible' ? '' : addDays(plan.startDate, open.day - 1);
      const start = first && open.nightBefore ? addDays(first, -1) : first;
      return stayLinks({ place: open.place, destination: open.country || destination, ...(start ? { start, end: addDays(first, open.nights) } : {}), adults: plan.adults ?? plan.travellers, children: plan.children ?? 0, infants: plan.infants ?? 0 });
    }
    if (key === 'esim') return partnerLink('airalo', 'esim', `eSIM for ${destination}`, { destination });
    if (key === 'money-sim') return partnerLink('bookmyforex', 'forex', 'Forex card or cash, delivered in India', { destination });
    if (key === 'visa') return partnerLink('atlys', 'visa', visaHelp, { destination });
    if (key === 'insurance') return partnerLink('insurance', 'insurance', 'See plans and prices on their site', { destination });
    return [];
  }

  /** The two airports of a flight, as far as the ticket or the trip says. */
  private airportsOf(flight: PlanItem, plan: TripPlan, answers: Answers, days: DayShape[], stops: PlanStop[]) {
    const { to: there, back } = flightOptions(answers, '');
    const move = movesOn(days, flight.day).at(-1);
    const [a, b] = move ? [stops[move.from], stops[move.to]] : [];
    const airports = flightAirports(flight, {
      homeAirport: plan.homeAirport, first: flight.day === 1, last: flight.day >= days.length, there, back,
      ...(a && b ? { move: { from: airportOf(a.place, a.country ?? ''), to: airportOf(b.place, b.country ?? '') } } : {}),
    });
    return { airports, a };
  }

  /** The airport a flight lands at. Its name is '' when we do not know it. */
  private landsAt(flight: PlanItem, plan: TripPlan, answers: Answers, days: DayShape[], stops: PlanStop[]) {
    const code = this.airportsOf(flight, plan, answers, days, stops).airports.to;
    return { code, name: airportName(code) };
  }

  /** Both airports of a flight, as stops of the day. `through`: they land there and fly on, so nobody goes to it. */
  private airportsOn(flight: PlanItem, plan: TripPlan, answers: Answers, items: PlanItem[], days: DayShape[], stops: PlanStop[]) {
    const { from, to } = this.airportsOf(flight, plan, answers, days, stops).airports;
    const at = (code: string, more: object) => (airportName(code) ? { code, name: airportName(code), ...more } : null);
    // A new flight: the distances are there the next time the trip is opened.
    void this.findAirport(from);
    void this.findAirport(to);
    return { leaves: at(from, { through: this.through(flight, from, plan, answers, items, days, stops) }), lands: at(to, { time: flight.details?.arrive ?? '' }) };
  }

  private through(flight: PlanItem, from: string, plan: TripPlan, answers: Answers, items: PlanItem[], days: DayShape[], stops: PlanStop[]) {
    const today = items.filter((row) => row.day === flight.day && row.kind !== 'Note');
    const before = today[today.findIndex((row) => row.id === flight.id) - 1];
    return before?.kind === 'Flight' && landsAfter(before) === 0 && this.airportsOf(before, plan, answers, days, stops).airports.to === from;
  }

  /** How to get to the airport a flight leaves from. */
  private rideTo(flight: PlanItem, plan: TripPlan, answers: Answers, items: PlanItem[], days: DayShape[], stops: PlanStop[]) {
    const home = flight.day > days.length;
    const last = days.at(-1)!;
    const day = days.find((row) => row.n === flight.day) ?? (home ? { ...last, date: last.date ? addDays(last.date, 1) : '' } : undefined);
    const { airports, a } = this.airportsOf(flight, plan, answers, days, stops);
    if (this.through(flight, airports.from, plan, answers, items, days, stops)) return {};
    const slept = stayOfNight(items, days, flight.day - 1);
    // What they do right before it: home on the first day, else the last place, or the stay.
    const today = items.filter((row) => row.day === flight.day && row.kind !== 'Note');
    // They go to a flight after midnight on the evening before, from the stay or from the last place of that day.
    const evening = flight.day > 1 && leavesInTheNight(flight) ? items.filter((row) => row.day === flight.day - 1) : [];
    const earlier = [...(slept ? [] : evening.filter((row) => row.kind !== 'Note' && row.kind !== 'Stay')), ...today.slice(0, today.findIndex((row) => row.id === flight.id))].filter((row) => rideAirport(row) !== airports.from);
    const fromHome = flight.day === 1 && !earlier.some((row) => transport.has(row.kind));
    const before = earlier.at(-1);
    const behind = fromHome ? undefined : !before ? slept : before.details?.back ? stayBehind(items, days, before) : transport.has(before.kind) ? undefined : before;
    const start = fromHome ? { kind: 'home' as const, title: '' } : behind ? { kind: behind.kind === 'Stay' ? ('stay' as const) : ('place' as const), title: behind.title.replace(/, \d+ nights?$/, '') } : null;
    const point = this.airportPoints.get(airports.from);
    const options = behind && point ? hopBetween({ name: start!.title, lat: behind.lat, lng: behind.lng }, { name: airportName(airports.from), ...point }, a?.country || day?.country || plan.destination, withCar(items)).filter((way) => way.mode !== 'Walk') : [];
    const ride = airportRide(flight, [...evening, ...items.filter((row) => row.day === flight.day)], airports, {
      stay: slept?.title || a?.place || day?.place || '',
      country: a?.country || day?.country || plan.destination,
      date: plan.dateMode === 'flexible' ? '' : (day?.date ?? ''),
      people: { adults: answers.adults, children: answers.children, infants: answers.infants },
      start,
      options,
    });
    return ride ? { ride } : {};
  }

  /** Where to book one item, until it is booked. */
  private bookAt(row: PlanItem, plan: TripPlan, answers: Answers, days: DayShape[], stops: PlanStop[]): { bookAt?: PartnerLink[] } {
    if (row.booking !== 'none' && row.booking !== 'to_book') return {};
    const day = days[row.day - 1];
    const { place, country: destination } = day ? focus(day, row.kind) : { place: '', country: '' };
    // A month alone has no real dates to search for.
    const date = plan.dateMode === 'flexible' ? '' : (day?.date ?? '');
    const people = { adults: answers.adults, children: answers.children, infants: answers.infants };
    if (row.kind === 'Flight') {
      const code = (value = '') => (/^[A-Z]{3}$/.test(value) ? value : '');
      const from = code(row.details?.from);
      const to = code(row.details?.to);
      const home = code(plan.homeAirport) || 'BLR';
      // One leg when we know both airports, or both places in the middle of the trip. Otherwise the way there or back.
      if (from && to && !isLeg(row)) return { bookAt: flightLinks({ destination, from, to, ...(date ? { start: date } : { month: plan.startDate.slice(0, 7) }), ...people, business: answers.budget === 'Luxury' }) };
      const move = row.day === 1 || day?.last || isLeg(row) ? undefined : movesOn(days, row.day).at(-1);
      const hop = move ? hopLinks({ place: stops[move.from].place, country: stops[move.from].country ?? '' }, { place: stops[move.to].place, country: stops[move.to].country ?? '' }, answers, date) : [];
      return { bookAt: hop.length ? hop : flightOptions(answers, home, day?.last || row.details?.leg === 'home' ? 'home' : 'there').links };
    }
    if (row.kind === 'Stay') return { bookAt: (row.placeId ? (search: Search) => stayLinksFor(row.title, search) : stayLinks)({ place, destination, ...(date ? { start: date, end: addDays(date, row.details?.nights ?? 1) } : {}), ...people }) };
    if (isLeg(row)) return row.details.mode === 'Taxi' ? { bookAt: longTaxi(row.details.leg === 'there' ? homeAirportOf(row.details.home ?? '') : flightOptions(answers, '').back, people, date) } : {};
    const airport = rideAirport(row);
    if (airport) return { bookAt: transferLinks(airport, people, date) };
    return bookedWithPartners(row.kind, row.booking) ? { bookAt: activityLinks(row.title, place, destination) } : {};
  }

  /** Things to do in a country, with where to book them. For Home, before there is a trip. */
  thingsToDo(destination: string) {
    const name = destination.trim() || 'Thailand';
    return { destination: name, items: activitiesIn(name).map((row) => ({ ...row, bookAt: activityLinks(row.title, row.place, name) })) };
  }

  private itemView(row: PlanItem) {
    return {
      id: row.id,
      day: row.day,
      time: row.time,
      kind: row.kind,
      title: row.title,
      // Saved before Klook and GetYourGuide were linked, with a made-up partner name.
      sub: row.sub.replace(/^(Activity|Food tour) partner [A-C] · /, ''),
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
      ...this.attachments((file) => file.itemId === row.id),
    };
  }

  async remove(user: Actor, id: string) {
    const plan = this.plan(user, id, 'owner');
    const others = this.others(plan, user.id);
    const files = this.planner.filter('files', (row) => row.planId === id);
    await this.planner.remove('files', (row) => row.planId === id);
    await Promise.all(files.map((row) => this.deleteFile(row)));
    await this.planner.remove('links', (row) => row.planId === id);
    await removePhotos(this.planner, (row) => row.planId === id);
    await this.planner.remove('journalLinks', (row) => row.planId === id);
    await this.planner.remove('visits', (row) => row.planId === id);
    await this.planner.remove('dayLogs', (row) => row.planId === id);
    await this.planner.remove('progress', (row) => row.planId === id);
    await this.planner.remove('items', (row) => row.planId === id);
    await this.planner.remove('stops', (row) => row.planId === id);
    await this.planner.remove('checks', (row) => row.planId === id);
    await this.planner.remove('packing', (row) => row.planId === id);
    await this.planner.remove('members', (row) => row.planId === id);
    await this.planner.remove('plans', (row) => row.id === id);
    // A published trip stays; a draft was nothing more than this.
    const draft = plan.buildsTemplateId && this.planner.find('templates', (row) => row.id === plan.buildsTemplateId && row.status === 'draft');
    if (draft) await this.planner.put('templates', { ...draft, status: 'archived', updatedAt: new Date().toISOString() });
    await this.notifications.drop((row) => row.topic === `trip:${id}`);
    if (others.length) await this.notifications.tell(others, { kind: 'trip_people', topic: 'trips', actorId: user.id, title: `${this.notifications.nameOf(user.id)} deleted ${plan.title}`, go: '/trips' });
    return { ok: true };
  }

  /**
   * Changes one stop: its nights, the night journey before it, or what they do
   * after landing early. Turning `overnight` on takes the night out of the
   * place before, or out of this one with `takes: 'here'`; off gives it back.
   */
  async setStop(user: Actor, id: string, stopId: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const input = (body ?? {}) as { nights?: unknown; overnight?: unknown; takes?: unknown; early?: unknown };
    const stops = this.stopsOf(id).map((row) => ({ ...row }));
    const k = stops.findIndex((st) => st.id === stopId);
    if (k < 0) throw new NotFoundException('That stop was not found');
    const at = stops[k];
    if (input.nights !== undefined) at.nights = parseNights([input.nights])![0];
    if (input.early !== undefined) {
      if (!earlyChoices.some((row) => row === input.early)) throw new BadRequestException('Pick what to do after you land');
      at.early = input.early as PlanStop['early'];
    }
    if (input.nights === undefined && input.early === undefined && typeof input.overnight !== 'boolean') throw new BadRequestException('Nights at a stop must be a whole number from 0 to 30');
    if (input.nights === undefined && typeof input.overnight !== 'boolean') {
      await this.planner.put('stops', at);
      return this.view(user, id);
    }
    const saved = async (view: Promise<unknown>) => {
      const said = await view;
      await this.changed(user, id, typeof input.overnight === 'boolean' ? `Changed the night before ${at.place}` : `${at.nights} ${at.nights === 1 ? 'night' : 'nights'} in ${at.place}`);
      return said;
    };
    if (typeof input.overnight !== 'boolean') return saved(this.applyRoute(user, plan, stops));
    const turned = turnNight(stops, k, input.overnight, input.takes === 'here');
    await this.freeNight(plan, k, turned.free);
    return saved(this.applyRoute(user, plan, turned.stops));
  }

  /** Takes the night of a journey out of a stay the traveler planned but has not booked. Call it before the route changes. */
  async freeNight(plan: TripPlan, k: number, free: 'before' | 'here' | null) {
    if (!free) return;
    const n = arrivesOn(this.daysOf(plan), k) - (free === 'before' ? 1 : 0);
    const stay = this.stayOn(this.savedItems(plan.id), n);
    if (!stay || stay.booking === 'booked' || stay.booking === 'attached') return;
    const nights = (stay.details?.nights ?? 1) - 1;
    // In the middle of a stay there is no night to take off at an end.
    if (nights < 1) await this.dropItems(new Set([stay.id]));
    else if (n === stay.day || n === stay.day + nights) await this.planner.put('items', { ...stay, details: { ...stay.details, nights } });
  }

  /** Adds, removes, reorders or resizes the places of a trip. Places keep their id; a new one has none. */
  async setRoute(user: Actor, id: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const before = this.stopsOf(id);
    const trip = countriesIn(before);
    const used = new Set<string>();
    const stops = parseRoute((body as { stops?: unknown } | null)?.stops).map((row, position): PlanStop => {
      const old = row.id && !used.has(row.id) ? before.find((st) => st.id === row.id) : undefined;
      if (old) used.add(old.id);
      const same = old?.place === row.place;
      return {
        id: old?.id ?? randomUUID(), planId: id, position, place: row.place, nights: row.nights, stayName: same ? old!.stayName : '', nightlyPaise: same ? old!.nightlyPaise : 0,
        country: row.country ?? (same ? old!.country : countryOf(row.place, '', trip)),
        overnight: row.overnight ?? (same ? old!.overnight : false),
        early: row.early ?? (same ? old!.early : ''),
      };
    });
    const view = await this.applyRoute(user, plan, stops);
    await this.changed(user, id, `New route: ${stops.map((row) => row.place).join(', ')}`);
    return view;
  }

  /**
   * Saves a new route. A creator's stays and the flight home follow the route;
   * everything else keeps its day, or moves to the new last day.
   */
  async applyRoute(user: Actor, plan: TripPlan, wanted: PlanStop[]) {
    const before = this.stopsOf(plan.id);
    const trip = countriesIn(before);
    const problem = routeProblem(wanted);
    if (problem) throw new BadRequestException(problem);
    const joined = joinStops(wanted.map((row) => ({ ...row, country: countryOf(row.place, row.country, trip) })));
    const stops = joined.stops.map((row, position): PlanStop => ({ ...row, position, overnight: row.overnight ?? false, early: row.nights > 0 ? (row.early ?? '') : '' }));
    const days = this.daysOf(plan, stops);
    if (days.length > maxTripDays) throw new BadRequestException(`Trips can be up to ${maxTripDays} days`);
    const oldDays = this.daysOf(plan, before);
    const oldLast = oldDays.length;
    /** Where an old stop is now, or -1. Two that were joined are in the same place. */
    const nowAt = (k: number) => {
      const row = wanted.findIndex((st) => st.id === before[k]?.id);
      return row < 0 ? -1 : joined.at[row];
    };
    const spanOf = (list: DayShape[], k: number) => list.filter((day) => day.stopIndex === k && !day.last && !day.home).map((day) => day.n);
    // Things to do move with their place; those of a dropped place keep their day.
    const dayAfter = (n: number) => {
      const old = oldDays[n - 1];
      if (!old || old.last) return days.length;
      // What they planned for a day trip goes with the day trip.
      const outing = old.trips.map((row) => nowAt(row.stopIndex)).find((k) => k >= 0);
      if (outing !== undefined) return arrivesOn(days, outing);
      const next = nowAt(old.stopIndex);
      if (next < 0) return Math.min(n, days.length);
      if (old.home) return days[0].home ? 1 : arrivesOn(days, next);
      const span = spanOf(days, next);
      const was = before[old.stopIndex];
      const row = wanted.findIndex((st) => st.id === was.id);
      // Behind the nights of the stops it was joined to.
      const ahead = wanted.slice(0, row).reduce((sum, st, i) => sum + (joined.at[i] === next ? st.nights : 0), 0);
      // A night on the way that comes out of this stop leaves its other days where they are.
      const slid = wanted[row].overnight === (was.overnight ?? false) ? 0 : Math.sign(was.nights - wanted[row].nights);
      const into = Math.max(0, spanOf(oldDays, old.stopIndex).indexOf(n) - slid) + ahead;
      return span[Math.min(into, span.length - 1)] ?? arrivesOn(days, next);
    };
    /** The night train stays on the evening it leaves. */
    const dayOfRide = (row: PlanItem) => {
      const old = oldDays[row.day - 1];
      if (old?.overnight && !old.home && landsAfter(row) > 0) {
        const to = nowAt(old.toIndex);
        const night = to < 0 ? undefined : days.find((day) => day.toIndex === to);
        if (night) return night.n;
      }
      return landsAfter(row) > 0 && days[row.day - 1]?.overnight ? row.day : dayAfter(row.day);
    };
    const dayTitles: Record<string, string> = {};
    for (const [n, name] of Object.entries(plan.dayTitles ?? {})) {
      const old = oldDays[Number(n) - 1];
      // The name of a day in a place that is gone goes with it.
      if (old && nowAt(old.stopIndex) >= 0) dayTitles[dayAfter(old.n)] ??= name;
    }
    const doomed = new Set<string>();
    const items = this.savedItems(plan.id).flatMap((row): PlanItem[] => {
      // The way there stays first and the way home last. While nothing is booked they go to whatever place is there now.
      if (row.details?.leg) {
        const { leg, mode, home = '', part = '', ways = [] } = row.details;
        const [was, now] = leg === 'there' ? [before[0]?.place, stops[0].place] : [leavesFrom(before)?.place, leavesFrom(stops)!.place];
        const day = leg === 'there' ? 1 : days.length;
        const overnight = leg === 'there' && !!stops[0].overnight;
        const details = leg === 'there' ? { ...row.details, overnight } : row.details;
        const turned = leg === 'there' && overnight !== (before[0]?.overnight ?? false);
        if (!openLeg(row) || (was === now && !turned) || !mode) return [{ ...row, day, ...(turned ? { details } : {}) }];
        const fresh = was === now ? ways : waysFor(ways.map((way) => way.mode), []);
        const { kind, title, sub } = legItem(leg, fresh.find((way) => way.mode === mode) ?? fresh[0], { from: home, place: now, part, overnight });
        return [{ ...row, day, kind, title, sub, details: { ...details, ways: fresh } }];
      }
      if (/^(stay|move)-/.test(row.ref)) {
        const old = before[Number(row.ref.split('-')[1])];
        const next = stops.find((st) => st.id === old?.id && ((st.stayName && st.nights > 0) || row.ref.startsWith('move-')));
        const booked = row.booking === 'booked' || row.booking === 'attached';
        if (!next && !booked) {
          doomed.add(row.id);
          return [];
        }
        // A booking outlives its stop: it becomes an item of its own.
        if (!next) return [{ ...this.withNights(row, before), ref: '', day: dayAfter(row.day) }];
        const night = days.find((day) => day.toIndex === next.position)?.n;
        const moved = { ...row, ref: `${row.ref.split('-')[0]}-${next.position}`, day: row.ref.startsWith('stay-') ? firstNight(days, next.position) || 1 : (night ?? arrivesOn(days, next.position)) };
        if (row.ref.startsWith('stay-')) {
          moved.title = `${next.stayName}, ${next.nights} ${next.nights > 1 ? 'nights' : 'night'}`;
          moved.pricePaise = next.nightlyPaise * next.nights;
        }
        return [moved];
      }
      // The flight out stays on the first day whatever comes first now.
      if (row.kind === 'Flight' && row.day === 1) return [row];
      return [{ ...row, day: row.day > oldLast ? days.length + 1 : row.ref === 'flight-home' || row.day === oldLast ? days.length : transport.has(row.kind) ? dayOfRide(row) : dayAfter(row.day) }];
    });
    await this.putStops(plan.id, stops);
    if (doomed.size) await this.dropItems(doomed);
    await this.planner.put('items', items);
    // A title we made up follows the countries; one they typed stays.
    const title = plan.title === tripTitle(trip) || plan.title === `${plan.destination} trip` ? tripTitle(countriesIn(stops)) : plan.title;
    await this.planner.put('plans', { ...plan, title, dayTitles, lengthLabel: `${days.length} days`, updatedAt: new Date().toISOString() });
    return this.open(user, plan.id);
  }

  /** Replaces the places of a trip. Old positions are freed first: (plan, position) is unique in the database. */
  async putStops(planId: string, stops: PlanStop[]) {
    const before = this.stopsOf(planId);
    const kept = new Set(stops.map((st) => st.id));
    await this.planner.remove('stops', (row) => row.planId === planId && !kept.has(row.id));
    const moved = before.filter((st) => kept.has(st.id) && stops.find((row) => row.id === st.id)!.position !== st.position);
    if (moved.length) await this.planner.put('stops', moved.map((st) => ({ ...st, position: st.position + 100 })));
    await this.planner.put('stops', stops);
  }

  /** Picks how they get there or back, and marks it booked. There is one of each on a trip. */
  async setJourney(user: Actor, id: string, name: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const leg = legNames.find((row) => row === name);
    if (!leg) throw new NotFoundException('That journey was not found');
    const { mode: raw, booked } = (body ?? {}) as { mode?: unknown; booked?: unknown };
    const mode = parseMode(raw);
    const saved = this.savedItems(id);
    const old = saved.find((row) => row.details?.leg === leg);
    if (old && !openLeg(old) && old.details.mode !== mode) throw new ConflictException('That is booked already. Remove the booking first');
    const modes = this.modesOf(plan, saved);
    if (!modes.includes(mode)) throw new BadRequestException(`There is no way to ${plan.destination} like that`);
    const stops = this.stopsOf(id);
    const other = saved.find((row) => row.details?.leg && row !== old);
    const owner = this.store.getProfiles().find((row) => row.id === plan.ownerId) as Profile | undefined;
    const from = old?.details.home ?? other?.details.home ?? (owner?.homeCity || townOf(owner?.homeAirport ?? ''));
    const ways = waysFor(modes, old?.details.ways ?? []);
    const [seed] = legSeeds({ [leg]: { mode, ways } }, { from, mode, arrive: old?.details.part ?? '', leave: old?.details.part ?? '' }, stops);
    const base = old ?? (this.legsFor(user.id, { plan, stops, items: saved, checks: [], keys: {} }, null, { [leg]: { mode, ways } }, 'self')[0] as PlanItem);
    await this.planner.put('items', { ...base, kind: seed.kind, title: seed.title, sub: seed.sub, details: { ...base.details, ...seed.details }, booking: booked === true ? 'booked' : base.booking });
    await this.changed(user, id, booked === true ? `Booked: ${seed.title}` : `Changed how you get ${leg}`);
    return this.view(user, id);
  }

  /** Fixes the dates of a flexible trip: Day 1 becomes this date. */
  async setDates(user: Actor, id: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const startDate = parseStartDate(body);
    await this.planner.put('plans', { ...plan, dateMode: 'specific', startDate, month: monthOf(startDate), updatedAt: new Date().toISOString() });
    if (plan.dateMode !== 'flexible') await shiftProgress(this.planner, id, plan.startDate, startDate);
    await this.changed(user, id, `It now starts on ${dayLabel(startDate).label}`);
    return this.view(user, id);
  }

  async addItem(user: Actor, id: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const { booking, ...input } = parseNewItem(body);
    Object.assign(input.details, this.extrasOf(plan, input.kind, body));
    const days = this.daysOf(plan);
    const count = this.latestDay(plan, input);
    if (input.day > count) throw new BadRequestException(`This trip has ${count} days`);
    const existing = this.itemsOf(id).filter((row) => row.day === input.day);
    const { at: asked, replaces } = parseSpot(body);
    const shape = days[input.day - 1];
    // On the day they leave, a place or the way back to the stay goes before the journey home.
    const away = transport.has(input.kind) && !input.details.back ? -1 : leavesAt(existing, shape);
    const out = isWayOut(input, existing);
    const at = asked ?? (out ? outboundSlot(existing, input) : away >= 0 && !input.time ? away : undefined);
    // The same note or taxi can be there twice.
    if (input.kind !== 'Note' && input.kind !== 'Commute' && existing.some((row) => row.title === input.title && row.id !== replaces)) throw new BadRequestException('That is already on this day');
    if (input.details.back) {
      if (input.kind !== 'Commute') throw new BadRequestException('Only a ride can go back to a stay');
      if (!stayBehind(this.itemsOf(id), days, { id: '', day: input.day })) throw new BadRequestException('There is no stay to go back to that day');
      if (at === undefined && endsBack(existing)) throw new BadRequestException('That day already ends at your stay');
      // They can go back more than once, but not twice in a row.
      const stops = (rows: PlanItem[]) => rows.filter((item) => item.kind !== 'Note');
      if (at !== undefined && (stops(existing.slice(0, at)).at(-1)?.details?.back || stops(existing.slice(at))[0]?.details?.back)) throw new BadRequestException('You go back to your stay there already');
    }
    const old = replaces ? this.item(id, replaces) : null;
    if (old && (old.kind !== 'Stay' || input.kind !== 'Stay' || old.booking === 'booked' || old.booking === 'attached')) throw new BadRequestException('Only a stay that is not booked can be replaced');
    const row: PlanItem = {
      ...input,
      id: randomUUID(),
      planId: id,
      position: existing.length,
      booking: booking ?? (input.pricePaise > 0 && input.kind !== 'Note' ? 'to_book' : 'none'),
      ref: '',
      addedBy: user.id,
      createdAt: new Date().toISOString(),
    };
    // After what is there, but before the ride back to the stay.
    const slot = at ?? existing.length - Number(closesBack(existing, shape));
    await this.planner.put('items', input.time && !(out && asked === undefined) ? this.byTime(existing, row) : slot < existing.length ? [...existing.slice(0, slot), row, ...existing.slice(slot)].map((item, position) => ({ ...item, position })) : row);
    if (old) await this.takeOut(id, old);
    await this.changed(user, id, old ? `${row.title} instead of ${old.title}` : `Added ${called(row)} to Day ${row.day}`);
    // What to expect there is saved too. Nobody waits for the AI: it fills in behind.
    if (guideKinds.has(row.kind)) {
      const known = this.knownGuide(this.askOf(row));
      if (known) await this.saveGuide(row, known);
      else void this.guideFor(this.askOf(row), user.id).then((guide) => this.saveGuide(row, guide)).catch((error: Error) => this.logger.warn(`No guide saved: ${error.message}`));
    }
    return this.view(user, id);
  }

  /** The same, but one without a time goes where the detour is smallest, counting from the stay and back. */
  bySpot(all: PlanItem[], days: DayShape[], row: PlanItem): PlanItem[] {
    const others = all.filter((item) => item.day === row.day && item.id !== row.id);
    const day = days[row.day - 1];
    const slot = row.time || !day || transport.has(row.kind) || row.kind === 'Stay' || row.kind === 'Note' ? -1 : bestSlot(others, row, day, stayOfNight(all, days, row.day - 1), stayOfNight(all, days, row.day));
    if (slot < 0) return this.byTime(others, row);
    return [...others.slice(0, slot), row, ...others.slice(slot)].map((item, position) => ({ ...item, position }));
  }

  /** Puts an item with a time in order among the timed ones, one without a time last, and numbers the day again. The flight out goes before what they do there. */
  byTime(others: PlanItem[], row: PlanItem): PlanItem[] {
    const rest = others.filter((item) => item.id !== row.id);
    if (isWayOut(row, rest)) {
      const first = outboundSlot(rest, row);
      return [...rest.slice(0, first), row, ...rest.slice(first)].map((item, position) => ({ ...item, position }));
    }
    const later = rest.findIndex((item) => item.time > row.time);
    const lastTimed = rest.findLastIndex((item) => !!item.time);
    const plan = this.planner.find('plans', (item) => item.id === row.planId);
    const last = !row.details?.back && closesBack(rest, plan && this.daysOf(plan)[row.day - 1]) ? rest.length - 1 : -1;
    const at = !row.time ? last : later >= 0 ? later : lastTimed >= 0 ? Math.min(lastTimed + 1, last < 0 ? rest.length : last) : last;
    const list = at < 0 ? [...rest, row] : [...rest.slice(0, at), row, ...rest.slice(at)];
    return list.map((item, position) => ({ ...item, position }));
  }

  /**
   * Puts one day in the order the traveler dragged it into. `ids` is the whole
   * day, and `moved` the dragged item, which may come from another day. An item
   * whose time no longer fits its neighbours loses the time, unless it is booked.
   */
  async setOrder(user: Actor, id: string, dayNumber: number, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const input = (body ?? {}) as { ids?: unknown; moved?: unknown };
    const all = this.itemsOf(id);
    // The one that was dragged may come from another day.
    const guest = all.find((row) => row.id === input.moved && row.day !== dayNumber);
    if (guest && !(dayNumber >= 1 && dayNumber <= this.dayCount(plan))) throw new NotFoundException('That day was not found');
    if (guest?.ref.startsWith('stay-')) throw new BadRequestException('A stay follows the nights of your trip. Change the nights instead');
    const rows = [...all.filter((row) => row.day === dayNumber), ...(guest ? [{ ...guest, day: dayNumber }] : [])];
    const ids = Array.isArray(input.ids) ? (input.ids as unknown[]) : [];
    const list = ids.map((itemId) => rows.find((row) => row.id === itemId));
    if (list.length !== rows.length || new Set(ids).size !== rows.length || list.some((row) => !row)) {
      throw new ConflictException('This day has changed. Try again');
    }
    const next = (list as PlanItem[]).map((row, position) => ({ ...row, position }));
    const at = next.findIndex((row) => row.id === input.moved);
    const moved = next[at];
    if (moved?.time && moved.booking !== 'booked' && moved.booking !== 'attached') {
      const late = next.slice(0, at).some((row) => row.time > moved.time);
      const early = next.slice(at + 1).some((row) => !!row.time && row.time < moved.time);
      if (late || early) next[at] = { ...moved, time: '' };
    }
    const left = guest ? all.filter((row) => row.day === guest.day && row.id !== guest.id).map((row, position) => ({ ...row, position })) : [];
    await this.planner.put('items', [...next, ...left]);
    // The order within a day is not worth a line.
    if (guest) await this.changed(user, id, `Moved ${called(guest)} to Day ${dayNumber}`);
    return this.view(user, id);
  }

  /** Pictures and a booking link, on a trip a creator is building. */
  private extrasOf(plan: TripPlan, kind: PlanItem['kind'], body: unknown, shown: string[] = []): { photos?: string[]; bookUrl?: string } {
    const extras = parseCreatorExtras(body);
    if (!extras.photos && extras.bookUrl === undefined) return {};
    if (!isBuild(plan)) throw new BadRequestException('Only a creator building a trip can add that');
    if (!['Stay', 'Sight', 'Activity', 'Food'].includes(kind)) throw new BadRequestException('Add that to a place, an activity or a stay');
    if (extras.photos) this.creatorPhotos.check(plan.ownerId, extras.photos, shown);
    if (extras.bookUrl) publicHttpUrl(extras.bookUrl);
    return extras;
  }

  /** Gives a day a name of their own. An empty one takes it off again. */
  async nameDay(user: Actor, id: string, n: number, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const title = parseDayTitle(body);
    if (!(n >= 1 && n <= this.dayCount(plan))) throw new NotFoundException('That day was not found');
    const { [n]: _old, ...rest } = plan.dayTitles ?? {};
    await this.planner.put('plans', { ...plan, dayTitles: title ? { ...rest, [n]: title } : rest, updatedAt: new Date().toISOString() });
    await this.changed(user, id, title ? `Day ${n} is now “${title}”` : `Changed the name of Day ${n}`);
    return this.view(user, id);
  }

  /** Gives the trip a name of their own. An empty one calls it after its countries again. */
  async rename(user: Actor, id: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const title = parseTripTitle(body) || tripTitle(countriesIn(this.stopsOf(id)));
    if (title === plan.title) return this.view(user, id);
    await this.planner.put('plans', { ...plan, title, updatedAt: new Date().toISOString() });
    await this.changed(user, id, `The trip is now called “${title}”`);
    return this.view(user, id);
  }

  /** Whether the way home takes the night. It is kept with the journey: the ticket, or the one still to book. */
  async setHomeNight(user: Actor, id: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const on = (body as { on?: unknown } | null)?.on;
    if (typeof on !== 'boolean') throw new BadRequestException('Say if you travel home overnight');
    const last = this.daysOf(plan).length;
    if (last < 2) throw new BadRequestException('Add a night to your trip first');
    // A ticket that leaves after midnight says it already.
    if (this.itemsOf(id).some((row) => row.day > last && takesAway(row))) {
      if (on) return this.view(user, id);
      throw new BadRequestException('Your way home leaves on that day. Change it first');
    }
    const today = () => this.itemsOf(id).filter((row) => row.day === last);
    let way = today().findLast((row) => transport.has(row.kind) && (row.kind !== 'Commute' || isLeg(row)));
    if (!way && !on) return this.view(user, id);
    if (!way) {
      await this.setJourney(user, id, 'home', { mode: this.modesOf(plan, this.savedItems(id))[0] });
      way = today().find((row) => row.details?.leg === 'home')!;
    }
    const { arriveDay: _said, ...details } = way.details;
    if (openLeg(way)) {
      const part = on ? ('Night' as const) : way.details.part === 'Night' ? ('' as const) : (way.details.part ?? '');
      const ways = way.details.ways ?? [];
      const picked = ways.find((row) => row.mode === way.details.mode) ?? { mode: way.details.mode!, about: '' };
      const { sub } = legItem('home', picked, { from: way.details.home ?? '', place: leavesFrom(this.stopsOf(id))?.place ?? '', part });
      await this.planner.put('items', { ...way, sub, details: { ...details, part } });
    } else await this.planner.put('items', { ...way, details: { ...details, arriveDay: on ? 1 : 0 } });
    // What was on the day they got home goes to the day before.
    if (!on) for (const row of this.savedItems(id).filter((item) => item.day > last)) await this.planner.put('items', this.byTime(this.itemsOf(id).filter((item) => item.day === last), { ...row, day: last }));
    await this.changed(user, id, on ? 'You travel home overnight' : 'You are home the same day');
    return this.view(user, id);
  }

  private item(planId: string, itemId: string) {
    const row = this.planner.find('items', (item) => item.planId === planId && item.id === itemId);
    if (!row) throw new NotFoundException('That item was not found');
    return row;
  }

  async patchItem(user: Actor, id: string, itemId: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const row = this.item(id, itemId);
    const patch = parseItemPatch(body);
    const extras = this.extrasOf(plan, row.kind, body, row.details?.photos);
    // Anything can carry the traveler's own booking; partner bookings need a price.
    if (patch.booking && patch.booking !== 'attached' && row.booking === 'none' && !isLeg(row)) throw new BadRequestException('There is nothing to book for this item');
    if (patch.day !== undefined) {
      const days = this.latestDay(plan, { kind: row.kind, title: patch.title ?? row.title, time: patch.time ?? row.time });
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
      details: { ...row.details, ...patch.details, ...extras, ...(patch.title && patch.title !== row.title ? { guide: undefined } : {}) },
    };
    const moved = next.day !== row.day || next.time !== row.time;
    await this.planner.put('items', moved ? this.byTime(this.itemsOf(id).filter((item) => item.day === next.day), next) : next);
    // Outbound and home flights are one ticket: booking one books both.
    if (patch.booking && row.ref.startsWith('flight-')) {
      const pair = this.planner.find('items', (item) => item.planId === id && item.ref.startsWith('flight-') && item.id !== row.id);
      if (pair) await this.planner.put('items', { ...pair, booking: patch.booking, partner: next.partner, confirmation: next.confirmation });
    }
    const booked = next.booking !== row.booking && (next.booking === 'booked' || next.booking === 'attached');
    if (booked) await this.changed(user, id, `Booked: ${next.title}`);
    else if (next.day !== row.day) await this.changed(user, id, `Moved ${called(next)} to Day ${next.day}`);
    else if (next.time !== row.time) await this.changed(user, id, next.time ? `${called(next)} is now at ${next.time}` : `Changed ${called(next)}`);
    else if (next.title !== row.title) await this.changed(user, id, `Changed ${called(next)}`);
    return this.view(user, id);
  }

  async removeItem(user: Actor, id: string, itemId: string) {
    this.plan(user, id, 'edit');
    const row = this.item(id, itemId);
    await this.takeOut(id, row);
    await this.changed(user, id, `Removed ${called(row)}`);
    return this.view(user, id);
  }

  private async takeOut(id: string, row: PlanItem) {
    await this.dropItems(new Set([row.id]));
    if (!row.ref.startsWith('stay-')) return;
    const stop = this.stopsOf(id)[Number(row.ref.split('-')[1])];
    if (stop) await this.planner.put('stops', { ...stop, stayName: '', nightlyPaise: 0 });
  }

  async dropItems(ids: Set<string>) {
    const doomed = (row: { itemId: string | null }) => !!row.itemId && ids.has(row.itemId);
    const files = this.planner.filter('files', doomed);
    await this.planner.remove('files', doomed);
    await this.planner.remove('links', doomed);
    await Promise.all(files.map((file) => this.deleteFile(file)));
    await this.planner.remove('visits', (row) => ids.has(row.itemId));
    await this.planner.remove('items', (item) => ids.has(item.id));
  }

  private dayOf(user: Actor, id: string, dayNumber: number) {
    const plan = this.plan(user, id, 'view');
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
    const at = focus(day);
    const elsewhere = this.itemsOf(id).filter((row) => row.day !== dayNumber && !transport.has(row.kind) && row.kind !== 'Stay').map((row) => row.title);
    let stopped: AiStop | null = null;
    if (this.ai.configured()) {
      this.limit.take(`ai-ideas:${user.id}`, 10, undefined, slowDown);
      try {
        return { source: 'ai', place: at.place, ideas: await this.allowance.use(user.id, () => this.ai.ideas(this.answersOf(plan), { n: day.n, label: day.label, place: at.place, items: today, stay: stayOfNight(this.itemsOf(id), this.daysOf(plan), day.n)?.title }, elsewhere, ask)) };
      } catch (error) {
        this.ai.warn('Day ideas', error);
        stopped = aiStop(error);
      }
    }
    const taken = new Set([...today, ...elsewhere]);
    const ideas = [...spotsFor(at.place), { name: activityFor(at.place), sub: 'Half or full day', kind: 'Activity' as const }]
      .filter((row) => !taken.has(row.name))
      .map((row) => ({ time: '', kind: row.kind, title: row.name, sub: row.sub }));
    return { source: 'builtin', place: at.place, ideas, stopped };
  }

  /** How to get around on a day: into this place, from the airport, and between its pinned places. */
  commutes(user: Actor, id: string, dayNumber: number) {
    const { plan, day, days, items } = this.dayOf(user, id, dayNumber);
    const groups: { from: string; to: string; options: ReturnType<typeof movesBetween> }[] = [];
    const stops = this.stopsOf(id);
    const add = (a: { place: string; country?: string }, b: { place: string; country?: string }) => {
      if (a.place !== b.place || a.country !== b.country) groups.push({ from: a.place, to: b.place, options: movesBetween(a.place, b.place, a.country, b.country) });
    };
    if (!day.last) for (const move of movesOn(days, day.n)) add(stops[move.from], stops[move.to]);
    for (const trip of day.trips) add(day, trip);
    const pinned = items.filter((row) => row.lat !== null && row.lng !== null);
    for (const [i, row] of pinned.entries()) {
      const next = pinned[i + 1];
      if (!next) break;
      const options = hopBetween({ name: row.title, lat: row.lat, lng: row.lng }, { name: next.title, lat: next.lat, lng: next.lng }, day.country || plan.destination, withCar(this.itemsOf(id)));
      if (options.length) groups.push({ from: row.title, to: next.title, options });
    }
    return { place: day.place, groups };
  }

  /** Apps from before December 2026 ask for this. There are no sample prices any more; booking links are on the item. */
  quotes(user: Actor, id: string, itemId: string) {
    this.plan(user, id, 'edit');
    return { item: this.itemView(this.item(id, itemId)), quotes: [] };
  }

  dayOffers(user: Actor, id: string, dayNumber: number) {
    const plan = this.plan(user, id, 'view');
    const stops = this.stopsOf(id);
    const day = this.daysOf(plan, stops).find((d) => d.n === dayNumber);
    if (!day) throw new NotFoundException('That day was not found');
    const at = focus(day);
    const offers = ideasFor(at.place).map((row) => ({
      ...row,
      partner: '',
      saving: '',
      price: 0,
      ...(row.tab === 'Activities' || row.id.endsWith('food-a') ? { bookAt: activityLinks(row.title, at.place, at.country || plan.destination) } : {}),
    }));
    return {
      place: at.place,
      stay: day.stay,
      picksTitle: `Near ${(!day.last && !day.overnight && !day.trips.length && day.stay.split(',')[0]) || at.place}`,
      picks: offers.filter((row) => row.id.endsWith('act-a') || row.id.endsWith('food-a')),
      offers,
      places: spotsFor(at.place),
    };
  }

  /** Ticks a before-you-go line (by key, e.g. `tdac`), or settles it with one of its choices. */
  async setCheck(user: Actor, id: string, key: string, body: unknown) {
    const plan = this.plan(user, id, 'edit');
    const rule = this.rule(plan, key);
    await this.saveCheck(plan, rule, parseCheck(body, rule.rule));
    return this.view(user, id);
  }

  private rule(plan: TripPlan, key: string): TripRule {
    const found = tripRules(this.visitsOf(plan)).find((row) => row.key === key);
    if (!found) throw new NotFoundException('That check was not found');
    return found;
  }

  private async saveCheck(plan: TripPlan, { key, rule }: TripRule, change: Partial<Pick<PlanCheck, 'done' | 'choice' | 'travelers'>>) {
    const row = this.planner.find('checks', (item) => item.planId === plan.id && item.key === key);
    await this.planner.put('checks', {
      id: row?.id ?? randomUUID(),
      planId: plan.id,
      key,
      position: tripRules(this.visitsOf(plan)).findIndex((item) => item.key === key),
      title: rule.title,
      sub: rule.sub,
      urgent: rule.urgent,
      done: row?.done ?? false,
      choice: row?.choice ?? '',
      travelers: row?.travelers ?? [],
      ...change,
    });
  }

  // ── Planning together ─────────────────────────────────────────────────────

  private shareView(user: Actor, plan: TripPlan) {
    const profiles = this.profiles();
    const role = this.roleOf(user, plan);
    const person = (id: string, as: PlanRole) => {
      const profile = profiles.get(id);
      return { id, name: profile?.displayName || 'Traveler', avatarUrl: profile?.avatarUrl ?? '', role: as, you: id === user.id };
    };
    const members = this.planner.filter('members', (row) => row.planId === plan.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return {
      role: role ?? 'viewer',
      people: [person(plan.ownerId, 'owner'), ...members.map((row) => person(row.userId, row.role))],
      // Only the owner hands out the link.
      invite: role === 'owner' && plan.inviteCode ? { code: plan.inviteCode, role: plan.inviteRole } : null,
    };
  }

  /** Turns the invite link on or off, changes what it allows, or replaces it. */
  async setInvite(user: Actor, id: string, body: unknown) {
    const plan = this.plan(user, id, 'owner');
    const input = (body ?? {}) as { on?: unknown; role?: unknown; fresh?: unknown };
    if (input.role !== undefined && input.role !== 'editor' && input.role !== 'viewer') throw new BadRequestException('People can edit or only look');
    const inviteRole = input.role ?? plan.inviteRole ?? 'editor';
    const inviteCode = input.on === false ? '' : plan.inviteCode && input.fresh !== true ? plan.inviteCode : newInviteCode();
    await this.planner.put('plans', { ...plan, inviteRole, inviteCode });
    return this.view(user, id);
  }

  /** What an invite email says, and who is on the trip already. Never sent to anyone as it is. */
  inviteFacts(user: Actor, id: string) {
    const plan = this.plan(user, id, 'owner');
    const members = this.planner.filter('members', (row) => row.planId === id);
    if (members.length >= maxMembers) throw new ConflictException(`A trip can have up to ${maxMembers + 1} people`);
    const { title, startDate, endDate, month, places } = this.summary(plan);
    const profiles = this.profiles();
    return {
      owner: profiles.get(plan.ownerId)?.displayName ?? '',
      title,
      startDate: isBuild(plan) ? '' : startDate,
      endDate,
      month,
      days: this.dayCount(plan),
      places,
      code: plan.inviteCode ?? '',
      role: plan.inviteRole ?? ('editor' as const),
      emails: [plan.ownerId, ...members.map((row) => row.userId)].map((who) => profiles.get(who)?.email?.toLowerCase() ?? '').filter(Boolean),
    };
  }

  private invited(code: string) {
    const wanted = cleanInviteCode(code);
    const plan = wanted ? this.planner.find('plans', (row) => row.inviteCode === wanted) : undefined;
    if (!plan) throw new NotFoundException('That invite is not working. Ask for a new link');
    return plan;
  }

  /** What an invite is for, before joining. Codes are guessable only by trying, so tries are counted. */
  invite(code: string, who: string, userId?: string) {
    this.limit.take(`plan-invite:${who}`, 20, undefined, slowDown);
    const plan = this.invited(code);
    const { title, destination, cover, dateRange, places, id } = this.summary(plan);
    return {
      title,
      destination,
      cover,
      dateRange,
      places,
      owner: this.profiles().get(plan.ownerId)?.displayName || 'A traveler',
      role: plan.inviteRole,
      // Already on the trip: the app opens it instead of asking.
      planId: userId && this.roleOf({ id: userId }, plan) ? id : null,
    };
  }

  async join(user: Actor, code: string) {
    this.limit.take(`plan-invite:${user.id}`, 20, undefined, slowDown);
    const plan = this.invited(code);
    if (this.roleOf(user, plan)) return { planId: plan.id };
    const members = () => this.planner.filter('members', (row) => row.planId === plan.id);
    const row = { id: randomUUID(), planId: plan.id, userId: user.id, role: plan.inviteRole, createdAt: new Date().toISOString() };
    // Checked again inside the write queue, so a double tap adds one person.
    await this.planner.put('members', row, () => {
      if (members().some((item) => item.userId === user.id)) throw new ConflictException('You are already on this trip');
      if (members().length >= maxMembers) throw new ConflictException(`A trip can have up to ${maxMembers + 1} people`);
    });
    await this.notifications.tell(this.others(plan, user.id), { kind: 'trip_people', topic: `trip:${plan.id}`, actorId: user.id, title: `${this.notifications.nameOf(user.id)} joined ${plan.title}`, body: plan.inviteRole === 'editor' ? 'You can plan it together now' : 'They can look at the plan', go: `/trips/plan/${plan.id}` });
    return { planId: plan.id };
  }

  async setMember(user: Actor, id: string, memberId: string, body: unknown) {
    const plan = this.plan(user, id, 'owner');
    const role = (body as { role?: unknown } | null)?.role;
    if (role !== 'editor' && role !== 'viewer') throw new BadRequestException('People can edit or only look');
    const row = this.planner.find('members', (item) => item.planId === id && item.userId === memberId);
    if (!row) throw new NotFoundException('That person is not on this trip');
    await this.planner.put('members', { ...row, role });
    if (role !== row.role) await this.notifications.tell(memberId, { kind: 'trip_people', topic: `trip:${id}`, actorId: user.id, title: role === 'editor' ? `You can now change ${plan.title}` : `You can now only look at ${plan.title}`, go: `/trips/plan/${id}` });
    return this.view(user, id);
  }

  /** The owner removes someone, or a partner leaves. */
  async removeMember(user: Actor, id: string, memberId: string) {
    const leaving = memberId === user.id;
    const plan = this.plan(user, id, leaving ? 'view' : 'owner');
    const row = this.planner.find('members', (item) => item.planId === id && item.userId === memberId);
    if (!row) throw new NotFoundException('That person is not on this trip');
    await this.planner.remove('packing', (item) => item.planId === id && item.ownerId === memberId);
    await this.planner.remove('members', (item) => item.id === row.id);
    await this.notifications.drop((item) => item.userId === memberId && item.topic === `trip:${id}`);
    if (leaving) await this.notifications.tell(plan.ownerId, { kind: 'trip_people', topic: `trip:${id}`, actorId: user.id, title: `${this.notifications.nameOf(user.id)} left ${plan.title}`, go: `/trips/plan/${id}` });
    else await this.notifications.tell(memberId, { kind: 'trip_people', topic: 'trips', actorId: user.id, title: `You are no longer on ${plan.title}`, go: '/trips' });
    return leaving ? { ok: true } : this.view(user, id);
  }

  /** The web page behind an invite link: the days, without flights, stays, codes or tickets. */
  publicPage(code: string, who: string) {
    this.limit.take(`plan-page:${who}`, 30, undefined, slowDown);
    let plan: TripPlan;
    try {
      plan = this.invited(code);
    } catch {
      return { found: false, html: missingTripPage() };
    }
    const { title, dateRange, places } = this.summary(plan);
    const items = this.itemsOf(plan.id).filter((row) => row.kind !== 'Flight' && row.kind !== 'Stay' && row.kind !== 'Note' && !isLeg(row));
    const owner = (this.profiles().get(plan.ownerId)?.displayName || 'A traveler').split(' ')[0];
    const days = this.daysOf(plan).map((day) => ({ label: day.label, place: day.home ? `On the way to ${day.overnight}` : [day.place, ...day.trips.map((row) => `day trip to ${row.place}`), ...(day.overnight ? [`overnight to ${day.overnight}`] : [])].join(', '), items: items.filter((row) => row.day === day.n).map(({ time, title: name }) => ({ time, title: name })) }));
    return { found: true, html: publicTripPage({ code: plan.inviteCode, title, dateRange, places, owner, days }) };
  }

  // ── Files and links ───────────────────────────────────────────────────────

  /** What a file or link goes on: a booking, or a line of the before-you-go list. */
  private holder(plan: TripPlan, on: Holder) {
    const item = 'itemId' in on ? this.item(plan.id, on.itemId) : null;
    const rule = 'checkKey' in on ? this.rule(plan, on.checkKey) : null;
    if (rule && !rule.rule.attach) throw new BadRequestException('There is nothing to attach here');
    const at = { itemId: item?.id ?? null, checkKey: rule?.key ?? '' };
    const same = (row: { planId: string; itemId: string | null; checkKey?: string }) => row.planId === plan.id && (item ? row.itemId === item.id : row.checkKey === at.checkKey);
    if (this.planner.filter('files', same).length + this.planner.filter('links', same).length >= maxFilesPerItem) {
      throw new ConflictException(`Up to ${maxFilesPerItem} files and links here`);
    }
    const settle = async () => {
      // Holding the ticket or the paper means it is done.
      if (item && (item.booking === 'none' || item.booking === 'to_book')) await this.planner.put('items', { ...item, booking: 'attached' });
      if (rule) {
        const keeps = rule.rule.choices?.find((row) => row.keeps)?.key;
        await this.saveCheck(plan, rule, { done: true, ...(keeps ? { choice: keeps } : {}) });
      }
    };
    return { at, settle };
  }

  async addFile(user: Actor, id: string, on: Holder, body: unknown) {
    const { at, settle } = this.holder(this.plan(user, id, 'edit'), on);
    const input = (body ?? {}) as { fileName?: unknown; dataUrl?: unknown };
    const { mimeType, ext, bytes } = decodeUpload(input.dataUrl);
    const fileId = randomUUID();
    const row: PlanFile = {
      id: fileId,
      planId: id,
      ...at,
      fileName: cleanFileName(typeof input.fileName === 'string' ? input.fileName : '', ext),
      mimeType,
      sizeBytes: bytes.length,
      storageName: `${fileId}.${ext}`,
      uploadedBy: user.id,
      createdAt: new Date().toISOString(),
    };
    await saveFile(this.filePath(row), bytes);
    try {
      await this.planner.put('files', row);
    } catch (error) {
      await this.deleteFile(row);
      throw error;
    }
    await settle();
    return this.view(user, id);
  }

  async removeFile(user: Actor, id: string, on: Holder, fileId: string) {
    this.plan(user, id, 'edit');
    const row = this.planner.find('files', (file) => file.id === fileId && file.planId === id && isOn(file, on));
    if (!row) throw new NotFoundException('That file was not found');
    await this.planner.remove('files', (file) => file.id === fileId);
    await this.deleteFile(row);
    return this.view(user, id);
  }

  async addLink(user: Actor, id: string, on: Holder, body: unknown) {
    const { at, settle } = this.holder(this.plan(user, id, 'edit'), on);
    const row: PlanLink = { id: randomUUID(), planId: id, ...at, ...parseSavedLink(body), addedBy: user.id, createdAt: new Date().toISOString() };
    await this.planner.put('links', row);
    await settle();
    return this.view(user, id);
  }

  async removeLink(user: Actor, id: string, on: Holder, linkId: string) {
    this.plan(user, id, 'edit');
    if (!this.planner.find('links', (row) => row.id === linkId && row.planId === id && isOn(row, on))) throw new NotFoundException('That link was not found');
    await this.planner.remove('links', (row) => row.id === linkId);
    return this.view(user, id);
  }

  /** A short-lived link, so the phone can open the file in a viewer without a token. */
  fileLink(user: Actor, id: string, fileId: string) {
    this.plan(user, id, 'edit');
    const row = this.planner.find('files', (file) => file.id === fileId && file.planId === id);
    if (!row) throw new NotFoundException('That file was not found');
    const expires = Math.floor(Date.now() / 1000) + fileLinkSeconds;
    return { url: `/plan-files/${row.id}?exp=${expires}&sig=${signFile(`plan:${row.id}`, expires)}`, expiresAt: new Date(expires * 1000).toISOString() };
  }

  async openFile(fileId: string, exp: string, sig: string) {
    const row = this.planner.find('files', (file) => file.id === fileId);
    if (!row || !fileSignatureOk(`plan:${fileId}`, exp, sig)) throw new NotFoundException('That link has expired');
    const path = this.filePath(row);
    if (!existsSync(path)) throw new NotFoundException('That file was not found');
    return { ...(await openFile(path)), mimeType: row.mimeType, fileName: row.fileName };
  }

  private filePath(row: PlanFile) {
    return join(filesDir(), 'plans', row.storageName);
  }

  private async deleteFile(row: PlanFile) {
    await removeFile(this.filePath(row));
  }
}

/** Where a day is spent: at the day trip, when there is one. They still sleep at the place itself. */
function focus(day: DayShape, kind = ''): { place: string; country: string } {
  return (kind !== 'Stay' && !transport.has(kind) && day.trips[0]) || day;
}

/** Where a file or link is kept. */
type Holder = { itemId: string } | { checkKey: string };
const isOn = (row: { itemId: string | null; checkKey?: string }, on: Holder) => ('itemId' in on ? row.itemId === on.itemId : !!on.checkKey && row.checkKey === on.checkKey);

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

/** An item in a line for the others. What a note says stays on the trip. */
function called(row: Pick<PlanItem, 'kind' | 'title'>) {
  return row.kind === 'Note' ? 'a note' : row.title;
}
