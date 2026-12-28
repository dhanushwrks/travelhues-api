import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { isHeld, isPrivateTrip } from '../controls/held.js';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.user.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { CommerceStore } from './commerce.store.js';
import { paymentsOpen } from './payments.js';
import { founding, keepPercent, saleKinds, shareAt, shareWindow, splitSale, type Split } from './shares.js';
import {
  bool,
  hhmm,
  int,
  iso,
  minutesOf,
  obj,
  oneOf,
  optionalInt,
  rupees,
  text,
  timezone,
  webUrl,
  zonedParts,
  zonedToUtc,
} from './commerce.parse.js';
import {
  acceptHours,
  inr,
  isWaiting,
  serviceKinds,
  weekdays,
  type CommerceSettings,
  type CreatorAvailability,
  type CreatorService,
  type CreatorSettings,
  type PriceBand,
  type SaleKind,
  type ServiceKind,
  type StorefrontShelf,
  type TimeWindow,
  type Weekday,
} from './commerce.types.js';

/** Defaults for a service a creator has not set up yet (from the onboarding mockup). */
const serviceDefaults: Record<ServiceKind, { pricePaise: number; durationMin: number | null; slaHours: number | null }> = {
  dm: { pricePaise: 49900, durationMin: null, slaHours: 24 },
  call: { pricePaise: 99900, durationMin: 30, slaHours: null },
  custom_plan: { pricePaise: 299900, durationMin: null, slaHours: 120 },
  plan_review: { pricePaise: 69900, durationMin: null, slaHours: 72 },
};

const defaultBands: Record<ServiceKind, [number, number]> = {
  dm: [29900, 69900],
  call: [79900, 149900],
  custom_plan: [199900, 399900],
  plan_review: [49900, 99900],
};

const shelves = ['itineraries', 'stories', 'hues', 'shorts', 'services', 'kits'] as const;
const LEAD_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class CreatorsService {
  constructor(
    private readonly commerce: CommerceStore,
    private readonly store: StoreService,
  ) {}

  // ---- platform settings -------------------------------------------------

  settings(): CommerceSettings {
    return {
      id: 'default',
      platformFeeBps: 1500,
      paymentFees: {},
      paymentsOpenedAt: null,
      paymentProvider: 'mock',
      updatedAt: new Date(0).toISOString(),
      // A row from before the fee columns has none of them.
      ...this.commerce.find('settings', (row) => row.id === 'default'),
    };
  }

  settingsView() {
    const settings = this.settings();
    return { platformFeePercent: settings.platformFeeBps / 100, platformFeeBps: settings.platformFeeBps, paymentProvider: settings.paymentProvider, paymentsOpen: paymentsOpen() };
  }

  // ---- what a creator keeps ------------------------------------------------

  /** Their own share while it runs, otherwise the standard one. */
  shareBps(creatorId: string, now = new Date()) {
    const { platformFeeBps, paymentsOpenedAt } = this.settings();
    const own = shareAt(this.commerce.filter('shares', (row) => row.creatorId === creatorId), paymentsOpenedAt, now);
    return own?.shareBps ?? 10_000 - platformFeeBps;
  }

  /** How a sale by this creator is divided today. Keep the answer with the sale. */
  split(creatorId: string, kind: SaleKind, pricePaise: number, now = new Date()): Split {
    return splitSale(pricePaise, this.settings().paymentFees[kind] ?? 0, this.shareBps(creatorId, now));
  }

  /** The other side of their share, as older versions of the app ask for it. */
  feePercent(creatorId: string) {
    return (10_000 - this.shareBps(creatorId)) / 100;
  }

  /** The share as the creator sees it. `startsAt` and `endsAt` are null for the standard share, and for a founding one until the day payments open is known. */
  shareView(creatorId: string, now = new Date()) {
    const { platformFeeBps, paymentsOpenedAt } = this.settings();
    const own = shareAt(this.commerce.filter('shares', (row) => row.creatorId === creatorId), paymentsOpenedAt, now);
    return {
      sharePercent: this.shareBps(creatorId, now) / 100,
      standardSharePercent: (10_000 - platformFeeBps) / 100,
      founding: own?.reason === founding.reason,
      ...(own ? shareWindow(own, paymentsOpenedAt) : { startsAt: null, endsAt: null }),
      /** Counted from the day payments open; null when it has its own dates. */
      months: own?.months ?? null,
    };
  }

  /** Percent of the full price they keep, for each kind of sale. */
  keepPercents(creatorId: string) {
    const { paymentFees } = this.settings();
    const share = this.shareBps(creatorId);
    return Object.fromEntries(saleKinds.map((kind) => [kind, keepPercent(paymentFees[kind] ?? 0, share)])) as Record<SaleKind, number>;
  }

  // ---- creator profile settings ------------------------------------------

  creatorSettings(creatorId: string): CreatorSettings {
    return (
      this.commerce.find('creators', (row) => row.creatorId === creatorId) ?? {
        creatorId,
        status: 'onboarding',
        livesIn: '',
        followerBand: 'default',
        timezone: 'Asia/Kolkata',
        onboardingStep: '',
        coverPreset: '',
        storefront: [],
        updatedAt: new Date(0).toISOString(),
      }
    );
  }

  myCreatorSettings(user: AuthUser) {
    return this.creatorSettingsView(this.creatorSettings(user.id));
  }

  async patchCreatorSettings(user: AuthUser, body: unknown) {
    const record = obj(body);
    const next = { ...this.creatorSettings(user.id) };
    if ('livesIn' in record) next.livesIn = text(record.livesIn, 'Lives in', 2).toUpperCase();
    if ('timezone' in record) next.timezone = timezone(record.timezone);
    if ('onboardingStep' in record) next.onboardingStep = text(record.onboardingStep, 'Onboarding step', 40);
    if ('coverPreset' in record) next.coverPreset = text(record.coverPreset, 'Cover', 40);
    if ('status' in record) {
      const status = oneOf(record.status, ['live', 'paused'] as const, 'Status');
      if (status === 'live' && !this.services(user.id).some((item) => item.enabled)) {
        throw new BadRequestException('Turn on at least one service before going live');
      }
      if (status === 'live' && this.service(user.id, 'call')?.enabled && !this.hasHours(user.id)) {
        throw new BadRequestException('Add the hours you take calls, or turn calls off');
      }
      next.status = status;
    }
    next.updatedAt = new Date().toISOString();
    await this.commerce.put('creators', next);
    return this.creatorSettingsView(next);
  }

  /** Admin: follower band drives the suggested price range. */
  async setFollowerBand(creatorId: string, body: unknown) {
    this.requireCreatorProfile(creatorId);
    const band = text(obj(body).followerBand, 'Follower band', 40, { required: true });
    const next = { ...this.creatorSettings(creatorId), followerBand: band, updatedAt: new Date().toISOString() };
    await this.commerce.put('creators', next);
    return this.creatorSettingsView(next);
  }

  private creatorSettingsView(row: CreatorSettings) {
    const { storefront: _storefront, ...rest } = row;
    return rest;
  }

  // ---- invite prefill -----------------------------------------------------

  prefill(token: string) {
    const row = this.commerce.find('prefills', (item) => item.token === token);
    if (!row) return null;
    return { displayName: row.displayName, handle: row.handle, social: { platform: row.platform, url: row.socialUrl } };
  }

  async setPrefill(token: string, body: unknown) {
    if (!this.store.getInvites().some((item) => item.token === token)) {
      throw new NotFoundException('That link was not found');
    }
    const record = obj(body);
    const url = record.socialUrl ? webUrl(record.socialUrl, 'Social link').toString() : '';
    await this.commerce.put('prefills', {
      token,
      displayName: text(record.displayName, 'Name', 80),
      handle: text(record.handle, 'Handle', 40).replace(/^@/, ''),
      platform: oneOf(record.platform ?? 'instagram', ['instagram', 'youtube', 'tiktok', 'x', 'website'] as const, 'Platform'),
      socialUrl: url,
      createdAt: new Date().toISOString(),
    });
    return this.prefill(token);
  }

  // ---- price bands ----------------------------------------------------------

  bands(): PriceBand[] {
    const rows = this.commerce.all('bands');
    const fallback = serviceKinds
      .filter((kind) => !rows.some((row) => row.kind === kind && row.followerBand === 'default'))
      .map((kind) => ({
        id: `${kind}:default`,
        kind,
        followerBand: 'default',
        lowPaise: defaultBands[kind][0],
        highPaise: defaultBands[kind][1],
        updatedAt: new Date(0).toISOString(),
      }));
    return [...rows, ...fallback].sort((a, b) => a.kind.localeCompare(b.kind) || a.followerBand.localeCompare(b.followerBand));
  }

  bandsView() {
    return this.bands().map((band) => ({
      kind: band.kind,
      followerBand: band.followerBand,
      lowInr: inr(band.lowPaise),
      highInr: inr(band.highPaise),
    }));
  }

  async replaceBands(body: unknown) {
    if (!Array.isArray(body)) throw new BadRequestException('Send a list of price bands');
    const now = new Date().toISOString();
    const rows: PriceBand[] = body.map((item, index) => {
      const record = obj(item, `Band ${index + 1}`);
      const kind = oneOf(record.kind, serviceKinds, 'Service');
      const followerBand = text(record.followerBand, 'Follower band', 40, { required: true });
      const lowPaise = rupees(record.lowInr, 'Low price');
      const highPaise = rupees(record.highInr, 'High price');
      if (highPaise < lowPaise) throw new BadRequestException('High price must be at least the low price');
      return { id: `${kind}:${followerBand}`, kind, followerBand, lowPaise, highPaise, updatedAt: now };
    });
    const ids = new Set(rows.map((row) => row.id));
    if (ids.size !== rows.length) throw new BadRequestException('Each service and follower band can appear once');
    await this.commerce.remove('bands', (row) => !ids.has(row.id));
    await this.commerce.put('bands', rows);
    return this.bandsView();
  }

  suggestion(creatorId: string, kind: ServiceKind) {
    const band = this.creatorSettings(creatorId).followerBand;
    const all = this.bands();
    const row =
      all.find((item) => item.kind === kind && item.followerBand === band) ??
      all.find((item) => item.kind === kind && item.followerBand === 'default');
    return row ? { lowInr: inr(row.lowPaise), highInr: inr(row.highPaise), followerBand: row.followerBand } : null;
  }

  // ---- services -----------------------------------------------------------

  services(creatorId: string): CreatorService[] {
    return this.commerce.filter('services', (row) => row.creatorId === creatorId);
  }

  service(creatorId: string, kind: ServiceKind) {
    return this.commerce.find('services', (row) => row.creatorId === creatorId && row.kind === kind);
  }

  myServices(user: AuthUser) {
    return serviceKinds.map((kind) => {
      const row = this.service(user.id, kind);
      const pricePaise = row?.pricePaise ?? serviceDefaults[kind].pricePaise;
      const split = this.split(user.id, kind, pricePaise);
      return {
        kind,
        configured: Boolean(row),
        enabled: row?.enabled ?? false,
        priceInr: inr(pricePaise),
        youGetInr: inr(pricePaise - split.feePaise),
        paymentFeeInr: inr(split.paymentFeePaise),
        sharePercent: split.shareBps / 100,
        durationMin: row?.durationMin ?? serviceDefaults[kind].durationMin,
        slaHours: row?.slaHours ?? serviceDefaults[kind].slaHours,
        maxPerDay: row?.maxPerDay ?? null,
        description: row?.description ?? '',
        suggestion: this.suggestion(user.id, kind),
      };
    });
  }

  async putService(user: AuthUser, kindParam: string, body: unknown) {
    const kind = oneOf(kindParam, serviceKinds, 'Service');
    const record = obj(body);
    const current = this.service(user.id, kind);
    const now = new Date().toISOString();
    const defaults = serviceDefaults[kind];
    const next: CreatorService = {
      id: current?.id ?? randomUUID(),
      creatorId: user.id,
      kind,
      enabled: 'enabled' in record ? bool(record.enabled, 'Enabled') : (current?.enabled ?? true),
      pricePaise: 'priceInr' in record ? rupees(record.priceInr, 'Price', 1_00_000) : (current?.pricePaise ?? defaults.pricePaise),
      durationMin:
        kind === 'call'
          ? 'durationMin' in record
            ? int(record.durationMin, 'Call length (minutes)', 10, 180)
            : (current?.durationMin ?? defaults.durationMin)
          : null,
      slaHours:
        kind === 'call'
          ? null
          : 'slaHours' in record
            ? int(record.slaHours, 'Delivery time (hours)', 1, 720)
            : (current?.slaHours ?? defaults.slaHours),
      maxPerDay: kind === 'call' && 'maxPerDay' in record ? optionalInt(record.maxPerDay, 'Calls per day', 1, 24) : (current?.maxPerDay ?? null),
      description: 'description' in record ? text(record.description, 'Description', 500) : (current?.description ?? ''),
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
    };
    if (next.pricePaise < 4900 && next.enabled) throw new BadRequestException('Set a price of at least ₹49');
    await this.commerce.put('services', next);
    return this.myServices(user).find((item) => item.kind === kind);
  }

  // ---- availability ---------------------------------------------------------

  availability(creatorId: string): CreatorAvailability | undefined {
    return this.commerce.find('availability', (row) => row.creatorId === creatorId);
  }

  hasHours(creatorId: string) {
    return Object.values(this.availability(creatorId)?.weekly ?? {}).some((windows) => windows && windows.length > 0);
  }

  myAvailability(user: AuthUser) {
    const row = this.availability(user.id);
    const blocks = this.commerce
      .filter('blocks', (item) => item.creatorId === user.id && Date.parse(item.endsAt) > Date.now())
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return {
      timezone: row?.timezone ?? this.creatorSettings(user.id).timezone,
      weekly: row?.weekly ?? {},
      slotMin: row?.slotMin ?? 30,
      gapMin: row?.gapMin ?? 10,
      horizonDays: row?.horizonDays ?? 21,
      maxPerDay: this.service(user.id, 'call')?.maxPerDay ?? null,
      blocks,
      weeklyCallEstimate: row ? this.weeklyEstimate(user.id, row) : 0,
    };
  }

  async putAvailability(user: AuthUser, body: unknown) {
    const record = obj(body);
    const weeklyRecord = obj(record.weekly ?? {}, 'Weekly hours');
    const weekly: Partial<Record<Weekday, TimeWindow[]>> = {};
    for (const key of Object.keys(weeklyRecord)) {
      const day = oneOf(key, weekdays, 'Day');
      const list = weeklyRecord[key];
      if (!Array.isArray(list) || list.length > 6) throw new BadRequestException(`Give up to 6 time windows for ${day}`);
      const windows = list.map((item) => {
        const window = obj(item, 'Time window');
        const start = hhmm(window.start, 'Start');
        const end = hhmm(window.end, 'End');
        if (minutesOf(end) <= minutesOf(start)) throw new BadRequestException(`On ${day}, end must be after start`);
        return { start, end };
      });
      windows.sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
      for (let i = 1; i < windows.length; i++) {
        if (minutesOf(windows[i].start) < minutesOf(windows[i - 1].end)) {
          throw new BadRequestException(`On ${day}, time windows overlap`);
        }
      }
      if (windows.length) weekly[day] = windows;
    }
    const current = this.availability(user.id);
    const next: CreatorAvailability = {
      creatorId: user.id,
      timezone: 'timezone' in record ? timezone(record.timezone) : (current?.timezone ?? this.creatorSettings(user.id).timezone),
      weekly,
      slotMin: 'slotMin' in record ? int(record.slotMin, 'Call length', 10, 180) : (current?.slotMin ?? 30),
      gapMin: 'gapMin' in record ? int(record.gapMin, 'Gap between calls', 0, 120) : (current?.gapMin ?? 10),
      horizonDays: 'horizonDays' in record ? int(record.horizonDays, 'Booking window (days)', 1, 90) : (current?.horizonDays ?? 21),
      updatedAt: new Date().toISOString(),
    };
    await this.commerce.put('availability', next);
    if ('maxPerDay' in record) {
      const call = this.service(user.id, 'call');
      const maxPerDay = optionalInt(record.maxPerDay, 'Calls per day', 1, 24);
      if (call) await this.commerce.put('services', { ...call, maxPerDay, updatedAt: next.updatedAt });
      else await this.putService(user, 'call', { enabled: false, maxPerDay });
    }
    return this.myAvailability(user);
  }

  async addBlock(user: AuthUser, body: unknown) {
    const record = obj(body);
    const startsAt = iso(record.startsAt, 'Start');
    const endsAt = iso(record.endsAt, 'End');
    if (Date.parse(endsAt) <= Date.parse(startsAt)) throw new BadRequestException('End must be after start');
    if (Date.parse(endsAt) - Date.parse(startsAt) > 60 * DAY_MS) throw new BadRequestException('Block at most 60 days at a time');
    const row = {
      id: randomUUID(),
      creatorId: user.id,
      startsAt,
      endsAt,
      reason: text(record.reason, 'Reason', 120),
      createdAt: new Date().toISOString(),
    };
    await this.commerce.put('blocks', row);
    const clashes = this.liveBookings(user.id).filter((booking) => overlaps(booking.startsAt, booking.endsAt, startsAt, endsAt));
    return { ...row, clashingBookings: clashes.map((booking) => booking.orderId) };
  }

  async removeBlock(user: AuthUser, id: string) {
    if (!this.commerce.find('blocks', (row) => row.id === id && row.creatorId === user.id)) {
      throw new NotFoundException('That block was not found');
    }
    await this.commerce.remove('blocks', (row) => row.id === id);
  }

  /** Call times that are taken: being paid for, waiting for the creator's yes, or booked. */
  liveBookings(creatorId: string) {
    const now = Date.now();
    return this.commerce.filter('bookings', (row) => {
      if (row.creatorId !== creatorId) return false;
      if (row.status === 'booked') return true;
      if (row.status !== 'held') return false;
      const order = this.commerce.find('orders', (item) => item.id === row.orderId);
      if (!order) return false;
      return isWaiting(order) || Boolean(order.status === 'pending_payment' && order.expiresAt && Date.parse(order.expiresAt) > now);
    });
  }

  /** Open call slots, computed from weekly hours minus blocks, bookings and the daily cap. */
  slots(creatorId: string, options: { days?: number; now?: Date } = {}) {
    const call = this.service(creatorId, 'call');
    const row = this.availability(creatorId);
    if (!call?.enabled || !row) return [];
    const now = options.now ?? new Date();
    const length = call.durationMin ?? row.slotMin;
    const step = length + row.gapMin;
    const days = Math.min(options.days ?? row.horizonDays, row.horizonDays);
    const blocks = this.commerce.filter('blocks', (item) => item.creatorId === creatorId);
    const bookings = this.liveBookings(creatorId);
    const today = zonedParts(now, row.timezone);
    const result: { startsAt: string; endsAt: string; localDate: string; localTime: string }[] = [];
    for (let offset = 0; offset < days; offset++) {
      const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
      const [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
      const weekday = weekdays[(date.getUTCDay() + 6) % 7];
      const localDate = `${y}-${pad(m)}-${pad(d)}`;
      const dayBookings = bookings.filter((booking) => zonedDate(booking.startsAt, row.timezone) === localDate).length;
      let room = call.maxPerDay ? call.maxPerDay - dayBookings : Infinity;
      for (const window of row.weekly[weekday] ?? []) {
        for (let minute = minutesOf(window.start); minute + length <= minutesOf(window.end); minute += step) {
          if (room <= 0) break;
          const start = zonedToUtc(y, m, d, minute, row.timezone);
          const end = new Date(start.getTime() + length * 60_000);
          if (start.getTime() < now.getTime() + LEAD_MS) continue;
          const startsAt = start.toISOString();
          const endsAt = end.toISOString();
          if (blocks.some((block) => overlaps(block.startsAt, block.endsAt, startsAt, endsAt))) continue;
          if (bookings.some((booking) => overlaps(booking.startsAt, booking.endsAt, startsAt, endsAt))) continue;
          result.push({ startsAt, endsAt, localDate, localTime: `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}` });
          room -= 1;
        }
      }
    }
    return result;
  }

  private weeklyEstimate(creatorId: string, row: CreatorAvailability) {
    const call = this.service(creatorId, 'call');
    const length = call?.durationMin ?? row.slotMin;
    const step = length + row.gapMin;
    let total = 0;
    for (const day of weekdays) {
      let count = 0;
      for (const window of row.weekly[day] ?? []) {
        const span = minutesOf(window.end) - minutesOf(window.start);
        if (span >= length) count += Math.floor((span - length) / step) + 1;
      }
      total += call?.maxPerDay ? Math.min(call.maxPerDay, count) : count;
    }
    return total;
  }

  // ---- storefront -----------------------------------------------------------

  async putStorefront(user: AuthUser, body: unknown) {
    const record = obj(body);
    if (!Array.isArray(record.shelves)) throw new BadRequestException('Send the shelves in order');
    const seen = new Set<string>();
    const storefront: StorefrontShelf[] = record.shelves.map((item) => {
      const shelf = obj(item, 'Shelf');
      const name = oneOf(shelf.shelf, shelves, 'Shelf');
      if (seen.has(name)) throw new BadRequestException(`${name} appears twice`);
      seen.add(name);
      const items = Array.isArray(shelf.items) ? shelf.items : [];
      if (items.length > 50) throw new BadRequestException('A shelf holds at most 50 items');
      return {
        shelf: name,
        hidden: shelf.hidden === true,
        items: items.map((entry) => {
          const value = obj(entry, 'Shelf item');
          return { ref: text(value.ref, 'Item', 200, { required: true }), pinned: value.pinned === true };
        }),
      };
    });
    const next = { ...this.creatorSettings(user.id), storefront, updatedAt: new Date().toISOString() };
    if ('coverPreset' in record) next.coverPreset = text(record.coverPreset, 'Cover', 40);
    await this.commerce.put('creators', next);
    return this.storefrontFor(user.username, user.id);
  }

  /** The public storefront, or the creator's own view when `viewerId` is the creator. */
  storefrontFor(username: string, viewerId?: string) {
    const profile = this.store.getProfiles().find((item) => item.username === username && !item.deletedAt);
    if (!profile || profile.role !== 'tcc' || ((profile.hidden || isHeld(profile.id)) && profile.id !== viewerId)) {
      throw new NotFoundException('That creator was not found');
    }
    const settings = this.creatorSettings(profile.id);
    const own = profile.id === viewerId;
    const stories = this.store
      .getStories()
      .filter((story) => (story.ownerId === profile.id || story.creator.username === profile.username) && !story.deletedAt && !story.archived && !isPrivateTrip(story.slug))
      .map((story) => ({
        slug: story.slug,
        title: story.title,
        coverUrl: story.coverUrl,
        destination: story.destination,
        itineraries: story.itineraries
          .filter((item) => !item.archived && !item.deletedAt)
          .map((item) => ({
            slug: item.slug,
            title: item.title,
            coverUrl: item.coverUrl,
            dayCount: item.days.length,
            priceInr: item.purchaseOnly ? (item.priceInr ?? 99) : 0,
          })),
      }));
    const services = own || settings.status === 'live' ? this.serviceCards(profile.id) : [];
    const kits = this.commerce
      .filter('kits', (kit) => kit.creatorId === profile.id && (kit.status === 'published' || (own && kit.status === 'draft')))
      .map((kit) => {
        const items = this.commerce.filter('kitItems', (item) => item.kitId === kit.id);
        return {
          id: kit.id,
          title: kit.title,
          destination: kit.destination,
          coverUrl: kit.coverUrl || items[0]?.imageUrl || '',
          status: kit.status,
          itemCount: items.length,
          totalInr: inr(items.reduce((sum, item) => sum + (item.pricePaise ?? 0), 0)),
        };
      });
    return {
      creator: {
        id: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        headline: profile.headline,
        bio: profile.bio,
        avatarUrl: profile.avatarUrl,
        coverUrl: profile.coverUrl,
        coverPreset: settings.coverPreset,
        livesIn: settings.livesIn || profile.country,
        countriesTraveled: profile.countriesTraveled,
        socials: profile.socials,
        status: settings.status,
      },
      shelves: settings.storefront.filter((shelf) => own || !shelf.hidden),
      stories,
      services,
      kits,
      stats: this.storefrontStats(profile.id),
      isOwner: own,
    };
  }

  /** What a traveler can book now: nothing while the creator is not live. */
  bookable(creatorId: string) {
    return this.creatorSettings(creatorId).status === 'live' ? this.serviceCards(creatorId) : [];
  }

  /** Enabled services as a traveler sees them. */
  serviceCards(creatorId: string) {
    return this.services(creatorId)
      .filter((item) => item.enabled)
      .sort((a, b) => serviceKinds.indexOf(a.kind) - serviceKinds.indexOf(b.kind))
      .map((item) => ({
        kind: item.kind,
        priceInr: inr(item.pricePaise),
        durationMin: item.durationMin,
        slaHours: item.slaHours,
        acceptHours: item.kind === 'dm' ? 0 : acceptHours,
        description: item.description,
      }));
  }

  /**
   * Public trust signals: finished service orders and the median hours from
   * payment to the creator's first message (last 90 days, null under 3 samples).
   */
  storefrontStats(creatorId: string) {
    const mine = this.commerce.filter('orders', (order) => order.creatorId === creatorId && order.kind !== 'content');
    const completedOrders = mine.filter((order) => order.status === 'completed' || order.status === 'delivered').length;
    const since = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const waits: number[] = [];
    for (const order of mine) {
      if (!order.paidAt || Date.parse(order.paidAt) < since) continue;
      const first = this.commerce
        .filter('messages', (message) => message.orderId === order.id && message.senderId === creatorId)
        .map((message) => Date.parse(message.createdAt))
        .sort((a, b) => a - b)[0];
      if (first !== undefined) waits.push(Math.max(0, first - Date.parse(order.paidAt)) / 3_600_000);
    }
    waits.sort((a, b) => a - b);
    const replyHours = waits.length < 3 ? null : Math.max(1, Math.round(waits[Math.floor(waits.length / 2)]));
    return { completedOrders, replyHours };
  }

  requireCreatorProfile(id: string): Profile {
    const profile = this.store.getProfiles().find((item) => item.id === id);
    if (!profile || profile.role !== 'tcc') throw new NotFoundException('That creator was not found');
    return profile;
  }

  creatorByUsername(username: string): Profile {
    const profile = this.store.getProfiles().find((item) => item.username === username && !item.deletedAt);
    if (!profile || profile.role !== 'tcc' || profile.disabled) throw new NotFoundException('That creator was not found');
    if (profile.hidden || isHeld(profile.id) || this.creatorSettings(profile.id).status !== 'live') {
      throw new ForbiddenException('This creator is not taking bookings right now');
    }
    return profile;
  }
}

export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return Date.parse(aStart) < Date.parse(bEnd) && Date.parse(bStart) < Date.parse(aEnd);
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function zonedDate(instant: string, zone: string) {
  const parts = zonedParts(new Date(instant), zone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}
