import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { isHeld } from '../controls/held.js';
import { CommerceStore } from '../commerce/commerce.store.js';
import { isWaiting, type Order } from '../commerce/commerce.types.js';
import { CreatorsService } from '../commerce/creators.service.js';
import { tripNetPaise } from '../commerce/shares.js';
import { storeName } from '../commerce/kits.service.js';
import { paymentsOpen, requireMockPayments } from '../commerce/payments.js';
import { publicHttpUrl, readOpenGraph } from '../trips/link-preview.js';
import { ControlsService } from '../controls/controls.service.js';
import { StoreService } from '../store/store.service.js';
import { isDeepStrictEqual } from 'node:util';
import { describe, outline } from './creator-builds.js';
import { creatorLinkOk } from './creator-links.js';
import { openFile } from '../http/sealed-files.js';
import { photoPath } from './trip-photos.js';
import { addDays, daysFromStops, monthOf } from './plan-builder.js';
import { activityFor, destinationFor, destinations } from './planner.catalog.js';
import { parseCreatePlan, parseGroupTrip, parseLayout, parseProduct, parseProductGroup, parseProductPatch, parsePublish, parseTemplate, parseTemplatePatch, parseTripNote } from './planner.parse.js';
import { PlannerService } from './planner.service.js';
import { PlannerStore } from './planner.store.js';
import { PromoPhotos } from './promo-photos.js';
import { coverFor } from './trip-art.js';
import {
  rupeesOf,
  storefrontSections,
  type BrandOffer,
  type CreatorProduct,
  type GroupTrip,
  type StorefrontLayout,
  type TemplateDay,
  type TripNote,
  type TripPlan,
  type TripTemplate,
} from './planner.types.js';

type Actor = { id: string; username: string; displayName: string };

/** Commission shares shown to creators when they pick a partner stay. */
const stayShare = { a: 5, b: 6 } as const;
const boostDays = 7;
const groupFeeBps = 800;
const maxNotes = 30;

const picturesIn = (row: Pick<TripTemplate, 'dayPlan' | 'stops' | 'notes'>) => [...new Set([...row.dayPlan.flatMap((day) => day.items.flatMap((item) => item.photos ?? [])), ...row.stops.flatMap((stop) => stop.photos ?? []), ...(row.notes ?? []).flatMap((note) => note.photos)])];

function slugify(value: string) {
  return (
    value
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'trip'
  );
}

/**
 * Groups stay together, first added first. Boosted ones and the newest group
 * come before the others; an item on its own counts as a group of one.
 */
function shelf(rows: CreatorProduct[]) {
  const groups = new Map<string, CreatorProduct[]>();
  for (const row of [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const key = row.groupName ? `group ${row.groupName.toLowerCase()}` : row.id;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const boost = (group: CreatorProduct[]) => group.map((row) => row.boostedUntil ?? '').sort().at(-1)!;
  return [...groups.values()].sort((a, b) => boost(b).localeCompare(boost(a)) || b[0].createdAt.localeCompare(a[0].createdAt)).flat();
}

/** Creator side: build trips, group trips, marketplace, storefront, earnings. */
@Injectable()
export class StudioService {
  constructor(
    private readonly planner: PlannerStore,
    private readonly commerce: CommerceStore,
    private readonly store: StoreService,
    private readonly traveler: PlannerService,
    private readonly creators: CreatorsService,
    private readonly controls: ControlsService,
    private readonly photos: PromoPhotos,
  ) {}

  // ── Creators to ask, while someone plans ──────────────────────────────────

  /** Best reviewed first. Only creators who offer something, so a card never leads nowhere. */
  experts(country: string) {
    if (!country.trim()) return [];
    const trips = new Map<string, ReturnType<PlannerService['cardView']>[]>();
    for (const row of this.traveler.liveTemplates()) {
      if (!row.creatorId || !this.traveler.goesTo(row, country)) continue;
      trips.set(row.creatorId, [...(trips.get(row.creatorId) ?? []), this.traveler.cardView(row)]);
    }
    return [...trips]
      .map(([id, cards]) => ({
        creator: cards[0].creator,
        trips: cards.length,
        places: [...new Set(cards.flatMap((card) => card.places))].slice(0, 6),
        ...this.traveler.scoreOf(cards.map((card) => card.id)),
        replyHours: this.creators.storefrontStats(id).replyHours,
        services: this.creators.serviceCards(id).map(({ kind, priceInr, durationMin, slaHours, acceptHours }) => ({ kind, priceInr, durationMin, slaHours, acceptHours })),
      }))
      .filter((row) => row.creator && row.services.length > 0)
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.trips - a.trips)
      .slice(0, 10);
  }

  // ── Builder presets ───────────────────────────────────────────────────────

  /** Stops with two partner stays each, for "Build it yourself". */
  builderPresets() {
    return destinations
      .filter((item) => item.name !== 'Korea' && !item.within)
      .map((item) => ({
        name: item.name,
        cover: item.cover,
        sub: item.stops.map((st) => st.place).join(', '),
        stops: item.stops.map((st) => this.stopOptions(st.place, st.nights, st.stay, st.nightly)),
      }));
  }

  builderPreset(name: string) {
    const known = this.builderPresets().find((item) => item.name.toLowerCase() === name.trim().toLowerCase());
    if (known) return known;
    const fallback = destinationFor(name);
    return {
      name: fallback.name,
      cover: fallback.cover,
      sub: 'Your stops',
      stops: fallback.stops.map((st) => this.stopOptions(st.place, st.nights, st.stay, st.nightly)),
    };
  }

  private stopOptions(place: string, nights: number, stay: string, nightly: number) {
    const budget = Math.max(900, Math.round((nightly * 0.45) / 100) * 100);
    return {
      place,
      nights,
      options: [
        { pick: 'a', name: stay, partner: 'Stay partner A', nightly, share: stayShare.a },
        { pick: 'b', name: `${place} homestay`, partner: 'Stay partner B', nightly: budget, share: stayShare.b },
        { pick: 'own', name: 'My own affiliate link', partner: '', nightly: 0, share: null },
      ],
    };
  }

  /** What a creator can add to a day, by tab. Sample partner rates. */
  builderCatalog(place: string) {
    const p = place.trim() || 'this place';
    const row = (name: string, sub: string, kind: string) => ({ name, sub, kind });
    return {
      Places: [row(`${p} old town walk`, 'Free · about 2 hours', 'Place'), row(`${p} viewpoint at sunset`, 'Free · near your stay', 'Place'), row(`${p} morning market`, 'Free · go before 9 AM', 'Place'), row(`${p} museum`, '₹400 entry', 'Place')],
      Food: [row(`Street food lane in ${p}`, 'Your pick · about ₹600 for two', 'Food'), row(`Best breakfast cafe in ${p}`, 'Your pick · about ₹500 for two', 'Food'), row(`${p} food tour`, 'Activity partner A · ₹2,400 · you earn 8%', 'Food')],
      Activities: [row(`${p} cooking class`, 'Activity partner A · ₹1,800 · you earn 8%', 'Activity'), row(activityFor(p), 'Activity partner B · ₹3,200 · you earn 7%', 'Activity'), row(`Bike or kayak hire in ${p}`, 'Activity partner A · ₹900 · you earn 8%', 'Activity')],
      'Things to buy': [
        row('Universal travel adapter', 'Gear partner A · ₹899 · you earn 6%', 'Buy'),
        row('Reef-safe sunscreen SPF 50', 'Brand partner A · ₹549 · you earn 10%', 'Buy'),
        row('eSIM, 10 GB for 15 days', 'Data partner A · ₹1,299 · you earn 12%', 'Buy'),
        row('Light rain jacket', 'Gear partner B · ₹2,499 · you earn 5%', 'Buy'),
        row('Electrolyte sachets, pack of 10', 'Brand partner B · ₹299 · you earn 10%', 'Buy'),
      ],
      sample: true,
    };
  }

  // ── Trip templates ────────────────────────────────────────────────────────

  private own(user: Actor, id: string) {
    const row = this.planner.find('templates', (item) => item.id === id);
    if (!row || row.status === 'archived') throw new NotFoundException('That trip was not found');
    if (row.creatorId !== user.id) throw new ForbiddenException('That trip belongs to someone else');
    return row;
  }

  private uniqueSlug(base: string, table: 'templates' | 'groups') {
    let slug = slugify(base);
    let n = 2;
    const taken = (value: string) => (table === 'templates' ? this.planner.find('templates', (row) => row.slug === value) : this.planner.find('groups', (row) => row.slug === value));
    while (taken(slug)) slug = `${slugify(base)}-${n++}`;
    return slug;
  }

  private planOf(row: TripTemplate) {
    return this.planner.find('plans', (item) => item.buildsTemplateId === row.id);
  }

  /** The trip with the days as they are in the planner now. */
  private worked(row: TripTemplate, links = new Map(row.stops.filter((st) => st.affiliateUrl).map((st) => [st.place, st.affiliateUrl]))): TripTemplate {
    const plan = this.planOf(row);
    if (!plan) return row;
    const stops = this.traveler.stopsOf(plan.id);
    return { ...row, country: plan.destination, ...outline(stops, this.traveler.itemsOf(plan.id), this.traveler.daysOf(plan, stops), links, plan.dayTitles) };
  }

  /** Starts a trip in the planner: the same questions, days and tools travellers have. */
  async build(user: Actor, body: unknown) {
    const { answers, mode } = parseCreatePlan(body);
    if (answers.dateMode !== 'flexible') throw new BadRequestException('A trip to publish has a number of days, not dates');
    if (mode === 'creator') throw new BadRequestException('Start with Niya or with empty days');
    const now = new Date().toISOString();
    const title = `${answers.days} days in ${answers.destination}`.slice(0, 120);
    const row: TripTemplate = {
      id: randomUUID(), creatorId: user.id, slug: this.uniqueSlug(title, 'templates'), title, country: answers.destination, places: [], cover: 'dunes',
      ...describe(answers),
      pricePaise: 0, freeDays: 2, stops: [], dayPlan: [], reels: [], addOns: [], status: 'draft', views: 0, buyers: 0, rating: null, saves: 0, createdAt: now, updatedAt: now,
    };
    // The plan points to the trip, so the trip is there first.
    await this.planner.put('templates', row);
    try {
      const plan = await this.traveler.create(user, body, row.id);
      await this.planner.put('templates', { ...this.worked(row), cover: plan.cover });
      await this.planner.put('plans', { ...this.planOf(row)!, title });
      return { ...plan, title };
    } catch (error) {
      await this.planner.remove('plans', (item) => item.buildsTemplateId === row.id);
      await this.planner.remove('templates', (item) => item.id === row.id);
      throw error;
    }
  }

  /**
   * A trip they came back from, as a draft to sell: its days, stays and notes,
   * the story of their journal, and the photos they picked. Nobody sees it
   * until they publish it. Never in it: codes, prices, tickets, the way from
   * their home, or anything somebody else on the trip wrote or photographed.
   */
  async fromPlan(user: Actor, body: unknown) {
    const input = (body ?? {}) as { planId?: unknown; story?: unknown; photos?: unknown };
    const plan = this.traveler.viewable(user, typeof input.planId === 'string' ? input.planId : '');
    if (plan.ownerId !== user.id) throw new ForbiddenException('Only the person who made this trip can sell it');
    if (!this.traveler.over(plan)) throw new BadRequestException('You can sell a trip once you are back from it');
    const source = plan.templateId ? this.planner.find('templates', (item) => item.id === plan.templateId) : undefined;
    if (source && source.creatorId !== user.id) throw new ForbiddenException("This trip was made from another creator's itinerary, so it cannot be sold");
    const picked = Array.isArray(input.photos) ? [...new Set(input.photos)] : [];
    if (picked.length > 5) throw new BadRequestException('Pick up to 5 photos');
    const chosen = picked.map((id) => {
      const photo = this.planner.find('photos', (item) => item.id === id && item.planId === plan.id && item.uploadedBy === user.id);
      if (!photo) throw new BadRequestException('Pick photos you added to this trip');
      return photo;
    });
    const now = new Date().toISOString();
    const row: TripTemplate = {
      id: randomUUID(), creatorId: user.id, slug: this.uniqueSlug(plan.title, 'templates'), title: plan.title.slice(0, 120), country: plan.destination, places: [], cover: plan.cover.startsWith('/media/') ? 'dunes' : plan.cover,
      ...describe(this.traveler.answersOf(plan)),
      pricePaise: 0, freeDays: 2, stops: [], dayPlan: [], reels: [], addOns: [], status: 'draft', views: 0, buyers: 0, rating: null, saves: 0, createdAt: now, updatedAt: now,
    };
    const photos: string[] = [];
    for (const photo of chosen) {
      const { stream } = await openFile(photoPath(photo));
      const parts: Buffer[] = [];
      for await (const part of stream) parts.push(part as Buffer);
      photos.push((await this.photos.keep(user.id, { ext: photo.storageName.split('.').at(-1)!, mimeType: photo.mimeType, bytes: Buffer.concat(parts) })).url);
    }
    const story = this.storyOf(plan, user.id, input.story !== false);
    if (story || photos.length) row.notes = [{ id: randomUUID(), kind: 'Story', title: `How it went, ${plan.month || monthOf(plan.startDate)}`, text: story || 'Photos from the trip.', photos, createdAt: now, updatedAt: now }];
    if (photos.length) row.cover = photos[0];
    await this.planner.put('templates', row);
    try {
      const copy = await this.traveler.copyOf(user, plan, { dateMode: 'flexible', startDate: plan.startDate, month: '' }, row.id);
      await this.planner.put('templates', this.worked(row));
      return this.traveler.open(user, copy.id);
    } catch (error) {
      await this.planner.remove('plans', (item) => item.buildsTemplateId === row.id);
      await this.planner.remove('templates', (item) => item.id === row.id);
      throw error;
    }
  }

  /** The lines they wrote themselves, day by day. */
  private storyOf(plan: TripPlan, who: string, on: boolean) {
    if (!on) return '';
    const lines = new Map(this.planner.filter('dayLogs', (row) => row.planId === plan.id && row.closedBy === who).map((row) => [row.onDate, row.line]));
    return this.traveler.daysOf(plan).flatMap((day) => (lines.get(day.date) ? [`Day ${day.n}${day.home ? '' : `, ${day.place}`}\n${lines.get(day.date)}`] : [])).join('\n\n').slice(0, 10_000);
  }

  async workOn(user: Actor, id: string) {
    const row = this.own(user, id);
    const plan = this.planOf(row);
    if (plan) return { planId: plan.id };
    const days = Math.max(2, row.stops.reduce((sum, st) => sum + st.nights, 0) + 1);
    const answers = { destination: row.country, dateMode: 'flexible', month: '', days, who: ({ Couples: 'Couple', Families: 'Family' } as Record<string, string>)[row.who] ?? (row.who === 'Solo' || row.who === 'Friends' ? row.who : 'Couple') };
    return { planId: (await this.traveler.create(user, { answers, mode: 'creator', templateId: row.id }, row.id)).id };
  }

  /** Travellers see the days as they are in the planner now. Later changes stay there until this is called again. */
  async publish(user: Actor, id: string, body: unknown) {
    const row = this.own(user, id);
    const input = parsePublish(body);
    this.mayGoLive(id, input.status);
    const next: TripTemplate = {
      ...this.worked(row, input.links),
      title: input.title ?? row.title,
      pricePaise: input.pricePaise ?? row.pricePaise,
      freeDays: input.freeDays ?? row.freeDays,
      who: input.who ?? row.who,
      mood: input.mood ?? row.mood,
      status: input.status,
      updatedAt: new Date().toISOString(),
    };
    if (input.cover && input.cover !== row.cover) {
      if (!picturesIn(next).includes(input.cover)) throw new BadRequestException('Pick one of the pictures on this trip');
      next.cover = input.cover;
    } else if (row.cover.startsWith('/media/') && !picturesIn(next).includes(row.cover)) next.cover = coverFor(next.stops, destinationFor(next.country).cover);
    if (input.status === 'live' && !next.dayPlan.some((day) => day.items.length)) throw new BadRequestException('Add something to the days before you publish');
    await this.planner.put('templates', next);
    void this.photos.tidy(user.id);
    // The planner shows the name of the trip too.
    const plan = this.planOf(row);
    if (plan && plan.title !== next.title) await this.planner.put('plans', { ...plan, title: next.title });
    return this.templateView(next);
  }

  /** Shows at once where the trip is live. Notes are not part of the days, so they do not wait for them. */
  async saveNote(user: Actor, id: string, body: unknown) {
    const row = this.own(user, id);
    const input = parseTripNote(body);
    const notes = row.notes ?? [];
    const old = input.id ? notes.find((note) => note.id === input.id) : undefined;
    if (input.id && !old) throw new NotFoundException('That note was not found');
    if (!old && notes.length >= maxNotes) throw new BadRequestException(`A trip can have ${maxNotes} notes`);
    this.photos.check(user.id, input.photos, old?.photos);
    const now = new Date().toISOString();
    const note: TripNote = { ...input, id: old?.id ?? randomUUID(), createdAt: old?.createdAt ?? now, updatedAt: now };
    return this.putNotes(row, old ? notes.map((item) => (item === old ? note : item)) : [...notes, note]);
  }

  async removeNote(user: Actor, id: string, noteId: string) {
    const row = this.own(user, id);
    const notes = (row.notes ?? []).filter((note) => note.id !== noteId);
    if (notes.length === (row.notes ?? []).length) throw new NotFoundException('That note was not found');
    return this.putNotes(row, notes);
  }

  private async putNotes(row: TripTemplate, notes: TripNote[]) {
    await this.planner.put('templates', { ...row, notes });
    void this.photos.tidy(row.creatorId!);
    return this.templateView({ ...row, notes });
  }

  /** A traveller taps the creator's own booking link. */
  async linkClick(templateId: string, to: unknown, sig: unknown) {
    const row = creatorLinkOk(templateId, to, sig) ? this.planner.find('templates', (item) => item.id === templateId) : undefined;
    if (!row || isHeld(row.creatorId) || this.controls.takenDown('trips', row.id)) throw new NotFoundException('That link was not found');
    await this.planner.put('templates', { ...row, linkClicks: (row.linkClicks ?? 0) + 1 });
    return to as string;
  }

  private mayGoLive(id: string, status?: string) {
    const held = this.controls.takenDown('trips', id);
    if (held && status === 'live') throw new ForbiddenException(`Travelhues took this trip down: ${held.reason}`);
  }

  templateView(saved: TripTemplate) {
    const now = this.worked(saved);
    const row = saved.status === 'draft' ? now : saved;
    const unlocks = this.planner.filter('unlocks', (item) => item.templateId === row.id);
    const items = row.dayPlan.flatMap((day) => day.items);
    const reels = this.layoutOf(row.creatorId ?? '').reelLinks;
    return {
      ...this.traveler.cardView(row),
      freeDays: row.freeDays,
      who: row.who,
      /** Live, and changed in the planner since. */
      unpublished: row !== now && !(isDeepStrictEqual(row.dayPlan, now.dayPlan) && isDeepStrictEqual(row.stops, now.stops)),
      views: row.views,
      unlocks: unlocks.length,
      planSales: rupeesOf(unlocks.reduce((a, u) => a + tripNetPaise(u), 0)),
      link: `travelhues.app/${this.store.getProfiles().find((p) => p.id === row.creatorId)?.username ?? 'creator'}/${row.slug}`,
      stops: row.stops,
      days: row.dayPlan,
      reels: row.reels,
      notes: row.notes ?? [],
      /** What they can pick a cover from. */
      pictures: picturesIn(now),
      linkClicks: saved.linkClicks ?? 0,
      reelsOpening: Object.values(reels).filter((id) => id === row.id).length,
      tally: {
        staysLinked: row.stops.length,
        ownLinks: row.stops.filter((st) => st.stayPick === 'own').length,
        bookLinks: [...items.map((it) => it.bookUrl), ...row.stops.map((st) => st.affiliateUrl)].filter(Boolean).length,
        bookable: items.filter((it) => it.kind === 'Activity' || (it.kind === 'Food' && it.sub.includes('partner'))).length,
        toBuy: items.filter((it) => it.kind === 'Buy').length,
      },
    };
  }

  myTemplates(user: Actor) {
    return this.planner
      .filter('templates', (row) => row.creatorId === user.id && row.status !== 'archived')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((row) => this.templateView(row));
  }

  myTemplate(user: Actor, id: string) {
    return this.templateView(this.own(user, id));
  }

  async createTemplate(user: Actor, body: unknown) {
    const input = parseTemplate(body);
    const now = new Date().toISOString();
    const days: TemplateDay[] =
      input.dayPlan.length > 0
        ? input.dayPlan
        : daysFromStops(input.stops, '2027-01-01')
            .filter((d) => !d.last)
            .map((d) => ({ title: d.place, sub: '', place: d.place, stay: d.stay, items: [] }));
    const nights = input.stops.reduce((a, b) => a + b.nights, 0);
    if (days.length > nights + 1) throw new BadRequestException('There are more days than nights allow');
    const preset = destinations.find((d) => d.name.toLowerCase() === input.country.toLowerCase());
    const row: TripTemplate = {
      id: randomUUID(),
      creatorId: user.id,
      slug: this.uniqueSlug(input.title, 'templates'),
      title: input.title,
      country: input.country,
      places: [...new Set(input.stops.map((st) => st.place))],
      cover: input.cover || preset?.cover || 'dunes',
      mood: input.mood,
      who: input.who,
      styles: input.styles,
      pricePaise: input.pricePaise,
      freeDays: input.freeDays,
      stops: input.stops,
      dayPlan: days,
      reels: input.reels,
      addOns: input.addOns,
      status: input.status,
      views: 0,
      buyers: 0,
      rating: null,
      saves: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.planner.put('templates', row);
    return this.templateView(row);
  }

  async patchTemplate(user: Actor, id: string, body: unknown) {
    const row = this.own(user, id);
    const patch = parseTemplatePatch(body);
    this.mayGoLive(id, patch.status);
    const next: TripTemplate = {
      ...(row.status === 'draft' ? this.worked(row) : row),
      title: patch.title ?? row.title,
      pricePaise: patch.pricePaise ?? row.pricePaise,
      freeDays: patch.freeDays ?? row.freeDays,
      status: patch.status ?? row.status,
      reels: patch.reels ?? row.reels,
      updatedAt: new Date().toISOString(),
    };
    await this.planner.put('templates', next);
    return this.templateView(next);
  }

  // ── Group trips ───────────────────────────────────────────────────────────

  private groupView(row: GroupTrip, withPeople: boolean) {
    const signups = this.planner.filter('signups', (s) => s.groupTripId === row.id && s.status !== 'cancelled');
    const filled = signups.reduce((a, s) => a + s.seats, 0);
    const owner = this.store.getProfiles().find((p) => p.id === row.creatorId);
    const balanceDue = addDays(row.startsOn, -30);
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      cover: row.cover,
      templateId: row.templateId,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      seats: row.seats,
      filled,
      price: rupeesOf(row.pricePaise),
      depositPct: row.depositPct,
      deposit: rupeesOf(Math.round((row.pricePaise * row.depositPct) / 100)),
      balanceDueOn: balanceDue,
      included: row.included,
      excluded: row.excluded,
      needs: row.needs,
      cancellation: row.cancellation,
      status: filled >= row.seats && row.status === 'open' ? 'full' : row.status,
      host: owner ? { username: owner.username, displayName: owner.displayName, avatarUrl: owner.avatarUrl ?? '' } : null,
      link: `travelhues.app/${owner?.username ?? 'creator'}/${row.slug}`,
      ...(withPeople
        ? {
            collected: rupeesOf(signups.reduce((a, s) => a + s.paidPaise, 0)),
            balancesDue: signups.filter((s) => s.status === 'deposit').length,
            people: signups.map((s) => ({ id: s.id, name: s.name, seats: s.seats, status: s.status, paid: rupeesOf(s.paidPaise) })),
          }
        : {}),
    };
  }

  myGroups(user: Actor) {
    return this.planner
      .filter('groups', (row) => row.creatorId === user.id && row.status !== 'cancelled')
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn))
      .map((row) => this.groupView(row, true));
  }

  private ownGroup(user: Actor, id: string) {
    const row = this.planner.find('groups', (item) => item.id === id);
    if (!row) throw new NotFoundException('That group trip was not found');
    if (row.creatorId !== user.id) throw new ForbiddenException('That group trip belongs to someone else');
    return row;
  }

  myGroup(user: Actor, id: string) {
    return this.groupView(this.ownGroup(user, id), true);
  }

  async createGroup(user: Actor, body: unknown) {
    const input = parseGroupTrip(body);
    let cover = 'dunes';
    if (input.templateId) {
      const template = this.own(user, input.templateId);
      if (template.status !== 'live') throw new BadRequestException('Publish the trip before hosting it as a group trip');
      cover = template.cover;
    }
    const now = new Date().toISOString();
    const row: GroupTrip = {
      id: randomUUID(),
      creatorId: user.id,
      templateId: input.templateId ?? null,
      slug: this.uniqueSlug(input.title!, 'groups'),
      title: input.title!,
      cover,
      startsOn: input.startsOn!,
      endsOn: input.endsOn!,
      seats: input.seats!,
      pricePaise: input.pricePaise!,
      depositPct: input.depositPct ?? 30,
      included: input.included ?? [],
      excluded: input.excluded ?? [],
      needs: input.needs ?? [],
      cancellation: input.cancellation ?? 'Moderate',
      status: 'open',
      createdAt: now,
      updatedAt: now,
    };
    if (row.pricePaise <= 0) throw new BadRequestException('Set a price a person');
    await this.planner.put('groups', row);
    return this.groupView(row, true);
  }

  async patchGroup(user: Actor, id: string, body: unknown) {
    const row = this.ownGroup(user, id);
    const patch = parseGroupTrip(body, true);
    const filled = this.planner.filter('signups', (s) => s.groupTripId === id && s.status !== 'cancelled').reduce((a, s) => a + s.seats, 0);
    if (patch.seats !== undefined && patch.seats < filled) throw new BadRequestException(`${filled} seats are already taken`);
    const next: GroupTrip = {
      ...row,
      title: patch.title ?? row.title,
      startsOn: patch.startsOn ?? row.startsOn,
      endsOn: patch.endsOn ?? row.endsOn,
      seats: patch.seats ?? row.seats,
      pricePaise: patch.pricePaise ?? row.pricePaise,
      depositPct: patch.depositPct ?? row.depositPct,
      included: patch.included ?? row.included,
      excluded: patch.excluded ?? row.excluded,
      needs: patch.needs ?? row.needs,
      cancellation: patch.cancellation ?? row.cancellation,
      status: patch.status ?? row.status,
      updatedAt: new Date().toISOString(),
    };
    if (next.endsOn < next.startsOn) throw new BadRequestException('The trip has to end after it starts');
    await this.planner.put('groups', next);
    return this.groupView(next, true);
  }

  publicGroup(slug: string) {
    const row = this.planner.find('groups', (item) => item.slug === slug && item.status !== 'cancelled' && !isHeld(item.creatorId) && !this.controls.takenDown('groups', item.id));
    if (!row) throw new NotFoundException('That group trip was not found');
    return this.groupView(row, false);
  }

  /** Mock deposit: holds seats on a group trip. */
  async join(user: Actor, slug: string, body: unknown) {
    const row = this.planner.find('groups', (item) => item.slug === slug && item.status === 'open' && !isHeld(item.creatorId) && !this.controls.takenDown('groups', item.id));
    if (!row) throw new NotFoundException('That group trip is not taking sign-ups');
    if (row.creatorId === user.id) throw new BadRequestException('You are hosting this trip');
    const record = (body ?? {}) as { seats?: unknown; payInFull?: unknown };
    const seats = record.seats === undefined ? 1 : Number(record.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 10) throw new BadRequestException('Seats must be from 1 to 10');
    const payInFull = record.payInFull === true;
    const existing = this.planner.find('signups', (s) => s.groupTripId === row.id && s.userId === user.id && s.status !== 'cancelled');
    if (existing) throw new BadRequestException('You already have a seat on this trip');
    requireMockPayments();
    const now = new Date().toISOString();
    const amount = payInFull ? row.pricePaise * seats : Math.round((row.pricePaise * row.depositPct) / 100) * seats;
    await this.planner.put(
      'signups',
      {
        id: randomUUID(),
        groupTripId: row.id,
        userId: user.id,
        name: user.displayName || user.username,
        seats,
        status: payInFull ? 'paid' : 'deposit',
        paidPaise: amount,
        createdAt: now,
      },
      () => {
        const filled = this.planner.filter('signups', (s) => s.groupTripId === row.id && s.status !== 'cancelled').reduce((a, s) => a + s.seats, 0);
        if (filled + seats > row.seats) throw new BadRequestException(`Only ${row.seats - filled} seats are left`);
      },
    );
    return this.groupView(row, false);
  }

  // ── Marketplace ───────────────────────────────────────────────────────────

  myProducts(user: Actor) {
    const now = Date.now();
    return shelf(this.planner.filter('products', (row) => row.creatorId === user.id))
      .map((row) => ({
        id: row.id,
        title: row.title,
        group: row.groupName ?? '',
        description: row.description ?? '',
        photos: row.photos ?? [],
        category: row.category,
        partner: row.partner,
        url: row.url,
        commissionPct: row.commissionBps / 100,
        listed: row.listed,
        boosted: !!row.boostedUntil && Date.parse(row.boostedUntil) > now,
        boostedUntil: row.boostedUntil,
        clicks: row.clicks,
        sales: row.sales,
        templateIds: row.templateIds,
      }));
  }

  async addProduct(user: Actor, body: unknown) {
    const input = parseProduct(body);
    for (const id of input.templateIds) this.own(user, id);
    const link = publicHttpUrl(input.url);
    const store = storeName(link);
    // The name comes from the shop page when the creator leaves it out.
    const title = input.title || (await readOpenGraph(link.toString())).title.slice(0, 120).trim();
    await this.planner.put('products', {
      id: randomUUID(),
      creatorId: user.id,
      title: title || `${input.category} from ${store}`,
      category: input.category,
      partner: input.partner || store,
      url: input.url,
      commissionBps: input.commissionBps,
      listed: true,
      boostedUntil: null,
      clicks: 0,
      sales: 0,
      templateIds: input.templateIds,
      groupName: '',
      description: '',
      photos: [],
      createdAt: new Date().toISOString(),
    });
    return this.myProducts(user);
  }

  addProductPhoto(user: Actor, dataUrl: unknown) {
    return this.photos.save(user.id, dataUrl);
  }

  /**
   * Makes a group what the form says: products come, change and go in one
   * request. Those that stay keep their clicks and whether they are hidden.
   */
  async saveProductGroup(user: Actor, body: unknown) {
    const input = parseProductGroup(body);
    const mine = this.planner.filter('products', (row) => row.creatorId === user.id);
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const inside = input.was ? mine.filter((row) => same(row.groupName ?? '', input.was)) : [];
    if (input.was && !inside.length) throw new NotFoundException('That group was not found');
    if (!input.was && !input.items.length) throw new BadRequestException('Add at least one product');
    if (!same(input.name, input.was) && mine.some((row) => same(row.groupName ?? '', input.name))) throw new BadRequestException(`You already have a group called ${input.name}`);
    const ids = input.items.map((item) => item.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A product is in the group twice');

    const known = new Map(mine.map((row) => [row.id, row]));
    const shown = new Set(mine.flatMap((row) => row.photos ?? []));
    const links = input.items.map((item) => {
      if (item.id && !known.has(item.id)) throw new NotFoundException('That product was not found');
      this.photos.check(user.id, item.photos, [...shown]);
      return publicHttpUrl(item.url);
    });
    // The name comes from the shop page when the creator leaves it out.
    const titles = await Promise.all(input.items.map(async (item, i) => item.title || (await readOpenGraph(links[i].toString())).title.slice(0, 120).trim()));
    const now = Date.now();
    const rows = input.items.map((item, i): CreatorProduct => {
      const old = known.get(item.id);
      const store = storeName(links[i]);
      return {
        ...(old ?? { id: randomUUID(), creatorId: user.id, category: 'Gear', commissionBps: 0, listed: true, boostedUntil: null, clicks: 0, sales: 0, templateIds: [], createdAt: new Date(now + i).toISOString() }),
        title: titles[i] || `From ${store}`,
        partner: old && old.url === item.url ? old.partner : store,
        url: item.url,
        groupName: input.name,
        description: item.description,
        photos: item.photos,
      };
    });
    if (rows.length) await this.planner.put('products', rows);
    const kept = new Set(rows.map((row) => row.id));
    const gone = new Set(inside.filter((row) => !kept.has(row.id)).map((row) => row.id));
    if (gone.size) await this.planner.remove('products', (row) => gone.has(row.id));
    await this.dropPhotos(user, [...shown]);
    return this.myProducts(user);
  }

  /** Deletes those that no product of theirs shows any more. */
  private dropPhotos(user: Actor, paths: string[]) {
    const used = new Set(this.planner.filter('products', (row) => row.creatorId === user.id).flatMap((row) => row.photos ?? []));
    return this.photos.forget(user.id, paths.filter((path) => !used.has(path)));
  }

  async patchProduct(user: Actor, id: string, body: unknown) {
    const row = this.planner.find('products', (item) => item.id === id);
    if (!row || row.creatorId !== user.id) throw new NotFoundException('That product was not found');
    const patch = parseProductPatch(body);
    if (patch.boost) requireMockPayments();
    const until = new Date(Date.now() + boostDays * 86_400_000).toISOString();
    await this.planner.put('products', {
      ...row,
      title: patch.title ?? row.title,
      category: patch.category ?? row.category,
      listed: patch.listed ?? row.listed,
      boostedUntil: patch.boost === undefined ? row.boostedUntil : patch.boost ? until : null,
    });
    return this.myProducts(user);
  }

  /** A traveler tapped a promo item: count it and send them to the creator's link. */
  async productClick(id: string) {
    const row = this.planner.find('products', (item) => item.id === id && item.listed && !this.controls.takenDown('products', item.id));
    if (!row) throw new NotFoundException('That product was not found');
    await this.planner.put('products', { ...row, clicks: row.clicks + 1 });
    return row.url;
  }

  async removeProduct(user: Actor, id: string) {
    const row = this.planner.find('products', (item) => item.id === id);
    if (!row || row.creatorId !== user.id) throw new NotFoundException('That product was not found');
    await this.planner.remove('products', (item) => item.id === id);
    await this.dropPhotos(user, row.photos ?? []);
    return this.myProducts(user);
  }

  /**
   * Brand offers. There is no brand portal yet, so a creator's first visit
   * seeds two sample offers (marked sample) to try the accept flow.
   */
  async myOffers(user: Actor) {
    let rows = this.planner.filter('offers', (row) => row.creatorId === user.id);
    if (rows.length === 0) {
      const now = new Date().toISOString();
      const seed: BrandOffer[] = [
        { id: randomUUID(), creatorId: user.id, brand: 'Brand partner A · sunscreen', title: '₹8,000 for one reel and the sunscreen on 2 trips', terms: 'Post by 15 Jan · they see the reel before it goes up', status: 'pending', createdAt: now, decidedAt: null },
        { id: randomUUID(), creatorId: user.id, brand: 'Data partner A · eSIM', title: '14% on every eSIM for 60 days, up from 12%', terms: 'No posting needed', status: 'pending', createdAt: now, decidedAt: null },
      ];
      await this.planner.put('offers', seed);
      rows = seed;
    }
    return rows.map((row) => ({ id: row.id, brand: row.brand, title: row.title, terms: row.terms, status: row.status, sample: true }));
  }

  async decideOffer(user: Actor, id: string, accept: boolean) {
    const row = this.planner.find('offers', (item) => item.id === id);
    if (!row || row.creatorId !== user.id) throw new NotFoundException('That offer was not found');
    if (row.status !== 'pending') throw new BadRequestException('You already answered this offer');
    await this.planner.put('offers', { ...row, status: accept ? 'accepted' : 'declined', decidedAt: new Date().toISOString() });
    return this.myOffers(user);
  }

  // ── Storefront ────────────────────────────────────────────────────────────

  layoutOf(creatorId: string): StorefrontLayout {
    return (
      this.planner.find('layouts', (row) => row.creatorId === creatorId) ?? {
        creatorId,
        sections: [...storefrontSections],
        hidden: [],
        featuredTemplateId: null,
        reelLinks: {},
        updatedAt: new Date(0).toISOString(),
      }
    );
  }

  async saveLayout(user: Actor, body: unknown) {
    const input = parseLayout(body);
    if (input.featuredTemplateId) this.own(user, input.featuredTemplateId);
    for (const id of Object.values(input.reelLinks)) this.own(user, id);
    const row: StorefrontLayout = { creatorId: user.id, ...input, updatedAt: new Date().toISOString() };
    await this.planner.put('layouts', row);
    return row;
  }

  /** The creator page as travelers see it, in the creator's order. */
  publicStorefront(username: string) {
    const owner = this.store.getProfiles().find((p) => p.username === username && !p.deletedAt && !p.disabled && !p.hidden && !isHeld(p.id));
    if (!owner || owner.role !== 'tcc') throw new NotFoundException('That creator was not found');
    const layout = this.layoutOf(owner.id);
    const trips = this.planner.filter('templates', (row) => row.creatorId === owner.id && row.status === 'live' && !this.controls.takenDown('trips', row.id)).map((row) => this.traveler.cardView(row));
    const featured = trips.find((t) => t.id === layout.featuredTemplateId) ?? trips[0] ?? null;
    const groups = this.planner
      .filter('groups', (row) => row.creatorId === owner.id && row.status === 'open' && !this.controls.takenDown('groups', row.id) && row.startsOn >= new Date().toISOString().slice(0, 10))
      .map((row) => this.groupView(row, false));
    const gear = shelf(this.planner.filter('products', (row) => row.creatorId === owner.id && row.listed && !this.controls.takenDown('products', row.id)))
      .map((row) => ({ id: row.id, title: row.title, group: row.groupName ?? '', description: row.description ?? '', photos: row.photos ?? [], category: row.category, partner: row.partner, openPath: `/r/products/${row.id}` }));
    const services = this.creators.bookable(owner.id);
    const calls = services.some((row) => row.kind === 'call');
    return {
      creator: { username: owner.username, displayName: owner.displayName, avatarUrl: owner.avatarUrl ?? '' },
      sections: layout.sections.filter((key) => !layout.hidden.includes(key)),
      featured,
      trips,
      groups,
      gear,
      services,
      nextCall: calls ? (this.creators.slots(owner.id)[0]?.startsAt ?? null) : null,
      stats: this.creators.storefrontStats(owner.id),
      paymentsOpen: paymentsOpen(),
      reelLinks: layout.reelLinks,
    };
  }

  // ── Setup ─────────────────────────────────────────────────────────────────

  /**
   * What a new creator still has to set up, in order. Every step except
   * `live` can be skipped; `hours` only counts when calls are on.
   */
  setup(user: Actor) {
    const profile = this.store.getProfiles().find((p) => p.id === user.id);
    const settings = this.creators.creatorSettings(user.id);
    const services = this.creators.services(user.id).filter((row) => row.enabled);
    const calls = services.some((row) => row.kind === 'call');
    const steps = [
      { key: 'page', done: !!profile?.avatarUrl && (profile?.bio ?? '').trim().length >= 20 },
      { key: 'services', done: services.length > 0 },
      ...(calls ? [{ key: 'hours', done: this.creators.hasHours(user.id) }] : []),
      { key: 'promo', done: !!this.planner.find('products', (row) => row.creatorId === user.id) },
      { key: 'trip', done: !!this.planner.find('templates', (row) => row.creatorId === user.id && row.status === 'live') },
      { key: 'live', done: settings.status === 'live' },
    ];
    return {
      status: settings.status,
      /** `pending` or `declined`: their page is not public, whatever `status` says. */
      approval: this.controls.all.applications[user.id]?.status ?? 'approved',
      seen: settings.onboardingStep,
      steps,
      done: steps.filter((step) => step.done).length,
      total: steps.length,
      /** Of what is left after the store or payment fee. `keepPercent` is of the full price. */
      platformFeePercent: this.creators.feePercent(user.id),
      share: this.creators.shareView(user.id),
      keepPercent: this.creators.keepPercents(user.id),
      paymentsOpen: paymentsOpen(),
    };
  }

  // ── Home and earnings ─────────────────────────────────────────────────────

  summary(user: Actor) {
    const orders = this.commerce.filter('orders', (row) => row.creatorId === user.id);
    const open = (kind: string) => orders.filter((row) => row.kind === kind && !isWaiting(row) && (row.status === 'paid' || row.status === 'in_progress')).length;
    const waiting = orders.filter(isWaiting);
    const templates = this.planner.filter('templates', (row) => row.creatorId === user.id && row.status !== 'archived');
    const groups = this.myGroups(user).filter((g) => g.status === 'open' || g.status === 'full');
    const todos: { mark: string; title: string; sub: string; go: string; ref?: string }[] = [];
    // What waits for a yes comes first: it has the shortest time.
    const asks = (rows: Order[], mark: string, one: string, many: string, go: string) => {
      if (rows.length) todos.push({ mark, title: rows.length === 1 ? `1 ${one} to accept` : `${rows.length} ${many} to accept`, sub: 'Accept in time or the buyer is refunded', go });
    };
    asks(waiting.filter((row) => row.kind === 'call'), 'CALL', 'call', 'calls', 'inbox:Calls');
    asks(waiting.filter((row) => row.kind !== 'call'), 'PLAN', 'plan request', 'plan requests', 'inbox:Requests');
    if (open('dm')) todos.push({ mark: 'DM', title: open('dm') === 1 ? '1 Priority DM' : `${open('dm')} Priority DMs`, sub: 'Reply before the deadline or the buyer is refunded', go: 'inbox:DMs' });
    if (open('call')) todos.push({ mark: 'CALL', title: open('call') === 1 ? '1 call booked' : `${open('call')} calls booked`, sub: 'Add a meeting link before it starts', go: 'inbox:Calls' });
    const plans = open('custom_plan') + open('plan_review');
    if (plans) todos.push({ mark: 'PLAN', title: plans === 1 ? '1 plan to deliver' : `${plans} plans to deliver`, sub: 'Deliver before the deadline or the buyer is refunded', go: 'inbox:Requests' });
    for (const g of groups) {
      const left = g.seats - g.filled;
      todos.push({ mark: 'GROUP', title: `${g.title}: ${left > 0 ? `${left} seats left` : 'full'}`, sub: g.balancesDue ? `${g.balancesDue} ${g.balancesDue === 1 ? 'balance' : 'balances'} due ${dayOf(g.balanceDueOn)}` : g.link, go: 'group', ref: g.id });
    }
    for (const t of templates.filter((row) => row.status === 'draft')) {
      todos.push({ mark: 'DRAFT', title: `${t.title} is a draft`, sub: 'Price it and publish', go: 'trip', ref: t.id });
    }
    return {
      stats: {
        views: templates.reduce((a, t) => a + t.views, 0),
        unlocks: this.planner.filter('unlocks', (u) => templates.some((t) => t.id === u.templateId)).length,
        trips: templates.length,
      },
      earnings: this.earnings(user),
      todos,
    };
  }

  /** Sums of what was kept with each sale, so a new share never changes them. */
  earnings(user: Actor) {
    const templates = new Set(this.planner.filter('templates', (row) => row.creatorId === user.id).map((row) => row.id));
    const unlocks = this.planner.filter('unlocks', (u) => templates.has(u.templateId));
    const orders = this.commerce.filter('orders', (row) => row.creatorId === user.id && !isWaiting(row) && ['paid', 'in_progress', 'delivered', 'completed'].includes(row.status));
    const net = (kind: string) => orders.filter((row) => row.kind === kind).reduce((a, row) => a + row.amountPaise - row.feePaise, 0);
    const count = (kind: string) => orders.filter((row) => row.kind === kind).length;
    const groups = new Set(this.planner.filter('groups', (row) => row.creatorId === user.id).map((row) => row.id));
    const groupPaid = this.planner.filter('signups', (s) => groups.has(s.groupTripId) && s.status !== 'cancelled').reduce((a, s) => a + s.paidPaise, 0);
    const products = this.planner.filter('products', (row) => row.creatorId === user.id);
    const rows = [
      { key: 'unlocks', label: 'Trip unlocks', sub: `${many(unlocks.filter((u) => u.pricePaise > 0).length, 'trip')} sold`, amount: rupeesOf(unlocks.reduce((a, u) => a + tripNetPaise(u), 0)) },
      { key: 'bookings', label: 'Booking commissions', sub: 'Stays, ferries, activities', amount: 0 },
      { key: 'calls', label: '1:1 calls', sub: many(count('call'), 'call'), amount: rupeesOf(net('call')) },
      { key: 'dms', label: 'Priority DMs', sub: many(count('dm'), 'DM'), amount: rupeesOf(net('dm')) },
      { key: 'custom', label: 'Custom itineraries', sub: many(count('custom_plan') + count('plan_review'), 'plan'), amount: rupeesOf(net('custom_plan') + net('plan_review')) },
      { key: 'products', label: 'Product sales', sub: `${products.reduce((a, p) => a + p.sales, 0)} products sold`, amount: 0 },
      { key: 'groups', label: 'Group trips', sub: `Collected ${rupeesOf(groupPaid).toLocaleString('en-IN')}`, amount: rupeesOf(Math.round(groupPaid * (1 - groupFeeBps / 10_000))) },
    ];
    return { total: rows.reduce((a, r) => a + r.amount, 0), rows, note: 'Booking commissions and product sales arrive when partner reports are connected.' };
  }
}

const many = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const dayOf = (date: string) => new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
