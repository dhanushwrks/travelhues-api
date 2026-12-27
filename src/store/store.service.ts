import { Injectable, OnModuleInit } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Block, CommuteLeg, Itinerary, Spot, Story } from '../content/content.types.js';
import type { Glimpse, GlimpseComment, GlimpseLike } from '../glimpses/glimpses.types.js';
import type { ContentMark } from '../marks/marks.types.js';
import type { ContentPurchase } from '../purchases/purchases.types.js';
import type { FlightDeal, FlightDealEvent } from '../flight-deals/flight-deals.types.js';
import type { HueAd } from '../hue-ads/hue-ads.types.js';
import type { Listing, ListingEvent } from '../listings/listings.types.js';
import type { CreatorInvite, Profile, WaitlistRequest } from '../people/people.types.js';
import type { Settings } from './store.types.js';
import { seedSpotCatalog, type SpotCatalogItem } from '../content/spot-catalog.js';
import { mediaNames } from '../http/uploads.js';
import { seedGlimpses } from './seed-glimpses.js';

type StoreFile = {
  settings: Settings;
  stories: Story[];
  profiles: Profile[];
  waitlist: WaitlistRequest[];
  invites: CreatorInvite[];
  glimpses: Glimpse[];
  glimpseLikes: GlimpseLike[];
  glimpseComments: GlimpseComment[];
  contentMarks: ContentMark[];
  contentPurchases: ContentPurchase[];
  flightDeals: FlightDeal[];
  flightDealEvents: FlightDealEvent[];
  hueAds: HueAd[];
  listings: Listing[];
  /** File-store mode only; the database keeps events out of memory. */
  listingEvents: ListingEvent[];
};

export const brandLinkDefaults = {
  instagramUrl: 'https://www.instagram.com/travelhues',
  linkedinUrl: 'https://www.linkedin.com/company/travelhues',
  youtubeUrl: 'https://www.youtube.com/@travelhues',
  termsUrl: 'https://travelhues.com/terms',
  policiesUrl: 'https://travelhues.com/policies',
};

export function defaultSettings(): Settings {
  return {
    app: {
      name: 'Travelhues',
      tagline: 'Stories, spots, and the days between them.',
      publicUrl: 'http://localhost:3001',
      mapsEnabled: true,
      enabledCountries: ['TH'],
      ...brandLinkDefaults,
    },
    api: {
      corsOrigins: [
        'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:3002',
      ],
      contentPublished: true,
    },
  };
}

@Injectable()
export class StoreService implements OnModuleInit {
  private data: StoreFile = blankStore(defaultSettings(), []);
  private queue: Promise<void> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();
  private supabase: SupabaseClient | null = null;
  private databaseReady = false;
  private catalog: SpotCatalogItem[] = seedSpotCatalog;

  async onModuleInit() {
    this.ready = this.load();
    await this.ready;
  }

  getSettings(): Settings {
    return structuredClone(this.data.settings);
  }

  getStories(): Story[] {
    return structuredClone(this.data.stories);
  }

  getProfiles(): Profile[] {
    return structuredClone(this.data.profiles);
  }

  getWaitlist(): WaitlistRequest[] {
    return structuredClone(this.data.waitlist);
  }

  getInvites(): CreatorInvite[] {
    return structuredClone(this.data.invites);
  }

  getGlimpses(): Glimpse[] {
    return structuredClone(this.data.glimpses);
  }

  getGlimpseLikes(): GlimpseLike[] {
    return structuredClone(this.data.glimpseLikes);
  }

  getGlimpseComments(): GlimpseComment[] {
    return structuredClone(this.data.glimpseComments);
  }

  getMarks(): ContentMark[] {
    return structuredClone(this.data.contentMarks);
  }

  getPurchases(): ContentPurchase[] {
    return structuredClone(this.data.contentPurchases);
  }

  getFlightDeals(): FlightDeal[] {
    return structuredClone(this.data.flightDeals);
  }

  getFlightDealEvents(): FlightDealEvent[] {
    return structuredClone(this.data.flightDealEvents);
  }

  getHueAds(): HueAd[] {
    return structuredClone(this.data.hueAds);
  }

  getListings(): Listing[] {
    return structuredClone(this.data.listings);
  }

  async upsertListing(listing: Listing): Promise<Listing> {
    await this.ready;
    const run = this.queue.then(async () => {
      const index = this.data.listings.findIndex((item) => item.id === listing.id);
      if (index >= 0) this.data.listings[index] = listing;
      else this.data.listings.push(listing);
      if (this.supabase) {
        const result = await this.supabase.from('listings').upsert(mapListingRow(listing));
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      if (!this.usesDatabase()) await this.persistFile();
      return listing;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async recordListingEvents(events: ListingEvent[]): Promise<void> {
    if (!events.length) return;
    await this.ready;
    if (this.usesDatabase() && this.supabase) {
      const result = await this.supabase.from('listing_events').insert(
        events.map((event) => ({
          id: event.id,
          listing_id: event.listingId,
          profile_id: event.profileId || null,
          event_type: event.eventType,
          spot_id: event.spotId,
          surface: event.surface,
          created_at: event.createdAt,
        })),
      );
      if (result.error && !isMissingSchema(result.error.message)) {
        throw new Error(result.error.message);
      }
      return;
    }
    const run = this.queue.then(async () => {
      this.data.listingEvents.push(...events);
      if (!this.usesDatabase()) await this.persistFile();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  /** Impression and click totals per listing id. */
  async getListingEventCounts(): Promise<Map<string, { impressions: number; clicks: number }>> {
    await this.ready;
    const counts = new Map<string, { impressions: number; clicks: number }>();
    const add = (id: string, type: string, n: number) => {
      const row = counts.get(id) ?? { impressions: 0, clicks: 0 };
      if (type === 'impression') row.impressions += n;
      if (type === 'click') row.clicks += n;
      counts.set(id, row);
    };
    if (this.usesDatabase() && this.supabase) {
      const result = await this.supabase.from('listing_event_counts').select('*');
      if (result.error) {
        if (isMissingSchema(result.error.message)) return counts;
        throw new Error(result.error.message);
      }
      for (const row of result.data ?? []) {
        add(String(row.listing_id), String(row.event_type), Number(row.total));
      }
      return counts;
    }
    for (const event of this.data.listingEvents) add(event.listingId, event.eventType, 1);
    return counts;
  }

  async upsertHueAd(ad: HueAd): Promise<HueAd> {
    await this.ready;
    const run = this.queue.then(async () => {
      const index = this.data.hueAds.findIndex((item) => item.id === ad.id);
      if (index >= 0) this.data.hueAds[index] = ad;
      else this.data.hueAds.push(ad);
      if (this.supabase) {
        const result = await this.supabase.from('hue_ads').upsert(mapHueAdRow(ad));
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      if (!this.usesDatabase()) await this.persistFile();
      return ad;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async upsertFlightDeal(deal: FlightDeal): Promise<FlightDeal> {
    await this.ready;
    const run = this.queue.then(async () => {
      const index = this.data.flightDeals.findIndex((item) => item.id === deal.id);
      if (index >= 0) this.data.flightDeals[index] = deal;
      else this.data.flightDeals.push(deal);
      if (this.supabase) {
        const result = await this.supabase.from('flight_deals').upsert(mapDealRow(deal));
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      if (!this.usesDatabase()) await this.persistFile();
      return deal;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async recordFlightDealEvent(event: FlightDealEvent): Promise<void> {
    await this.ready;
    const run = this.queue.then(async () => {
      this.data.flightDealEvents.push(event);
      if (this.supabase) {
        const result = await this.supabase.from('flight_deal_events').insert({
          id: event.id,
          deal_id: event.dealId,
          profile_id: event.profileId || null,
          event_type: event.eventType,
          metadata: event.metadata,
          created_at: event.createdAt,
        });
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      if (!this.usesDatabase()) await this.persistFile();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  async recordPurchase(purchase: ContentPurchase): Promise<ContentPurchase> {
    await this.ready;
    const run = this.queue.then(async () => {
      const existing = this.data.contentPurchases.find(
        (item) =>
          item.buyerId === purchase.buyerId &&
          item.storySlug === purchase.storySlug &&
          item.kind === purchase.kind &&
          item.itemId === purchase.itemId,
      );
      if (existing) return existing;
      if (this.supabase) {
        const result = await this.supabase.from('content_purchases').upsert(
          {
            id: purchase.id,
            buyer_id: purchase.buyerId,
            story_slug: purchase.storySlug,
            kind: purchase.kind,
            item_id: purchase.itemId,
            price_inr: purchase.priceInr,
            source_deal_id: purchase.sourceDealId ?? null,
            created_at: purchase.createdAt,
          },
          { onConflict: 'buyer_id,story_slug,kind,item_id' },
        );
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      this.data.contentPurchases.push(purchase);
      if (!this.usesDatabase()) await this.persistFile();
      return purchase;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async toggleContentMark(mark: ContentMark): Promise<void> {
    await this.ready;
    const run = this.queue.then(async () => {
      const index = this.data.contentMarks.findIndex((item) => sameStoredMark(item, mark));
      const removing = index >= 0;
      if (removing) this.data.contentMarks.splice(index, 1);
      else this.data.contentMarks.push(mark);
      if (this.supabase) {
        const table = this.supabase.from('content_marks');
        const result = removing
          ? await table
              .delete()
              .eq('user_id', mark.userId)
              .eq('action', mark.action)
              .eq('kind', mark.kind)
              .eq('story_slug', mark.storySlug)
              .eq('itinerary_slug', mark.itinerarySlug)
              .eq('spot_id', mark.spotId)
          : await table.insert({
              user_id: mark.userId,
              action: mark.action,
              kind: mark.kind,
              story_slug: mark.storySlug,
              itinerary_slug: mark.itinerarySlug,
              spot_id: mark.spotId,
            });
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      if (!this.usesDatabase()) await this.persistFile();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  async toggleGlimpseLike(glimpseId: string, userId: string): Promise<boolean> {
    await this.ready;
    const run = this.queue.then(async () => {
      const existing = this.data.glimpseLikes.some(
        (like) => like.glimpseId === glimpseId && like.userId === userId,
      );
      this.data.glimpseLikes = existing
        ? this.data.glimpseLikes.filter(
            (like) => !(like.glimpseId === glimpseId && like.userId === userId),
          )
        : [...this.data.glimpseLikes, { glimpseId, userId }];
      if (this.supabase) {
        const table = this.supabase.from('glimpse_likes');
        const result = existing
          ? await table.delete().eq('glimpse_id', glimpseId).eq('user_id', userId)
          : await table.insert({ glimpse_id: glimpseId, user_id: userId });
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      if (!this.usesDatabase()) await this.persistFile();
      return !existing;
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async addGlimpseComment(comment: GlimpseComment): Promise<void> {
    await this.ready;
    const run = this.queue.then(async () => {
      this.data.glimpseComments.push(comment);
      if (this.supabase) {
        const result = await this.supabase.from('glimpse_comments').insert({
          id: comment.id,
          glimpse_id: comment.glimpseId,
          user_id: comment.userId,
          username: comment.username,
          display_name: comment.displayName,
          body: comment.body,
          created_at: comment.createdAt,
        });
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      if (!this.usesDatabase()) await this.persistFile();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  getCatalog(): SpotCatalogItem[] {
    return structuredClone(this.catalog);
  }

  async replaceCatalog(next: SpotCatalogItem[]): Promise<SpotCatalogItem[]> {
    await this.ready;
    const used = new Set(
      this.data.stories.flatMap((story) => story.spots.map((spot) => spot.type)),
    );
    for (const slug of used) {
      if (!next.some((item) => item.slug === slug)) {
        throw new Error(`Remove the spots that use ${slug} before deleting that category`);
      }
    }
    if (this.databaseReady) await this.writeCatalog(next);
    this.catalog = structuredClone(next);
    return this.getCatalog();
  }

  async update(mutator: (draft: StoreFile) => void): Promise<void> {
    await this.ready;
    const run = this.queue.then(async () => {
      mutator(this.data);
      await this.persist();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  /**
   * Removes a person's stories, short videos, likes, comments, saves, purchases
   * and creator application. Returns the uploaded files nothing uses any more.
   */
  async eraseContent(person: Profile, stories: Story[]): Promise<string[]> {
    const { id, username } = person;
    const slugs = new Set(stories.map((story) => story.slug));
    const glimpses = this.data.glimpses.filter((item) => item.creatorId === id || item.username === username);
    const glimpseIds = new Set(glimpses.map((item) => item.id));
    const waitlist = new Set(this.data.waitlist.filter((item) => person.role === 'tcc' && item.handle === username).map((item) => item.id));
    const removed = mediaNames([person, stories, glimpses]);

    if (this.usesDatabase() && this.supabase) {
      // Not part of the saved content, so these are cleared one by one.
      const results = await Promise.all([
        this.supabase.from('content_purchases').delete().eq('buyer_id', id),
        this.supabase.from('listing_events').update({ profile_id: null }).eq('profile_id', id),
        this.supabase.from('flight_deal_events').update({ profile_id: null }).eq('profile_id', id),
      ]);
      for (const { error } of results) {
        if (error && !isMissingSchema(error.message)) throw new Error(error.message);
      }
    }
    await this.update((draft) => {
      draft.stories = draft.stories.filter((item) => !slugs.has(item.slug));
      draft.glimpses = draft.glimpses.filter((item) => !glimpseIds.has(item.id));
      draft.glimpseLikes = draft.glimpseLikes.filter((item) => item.userId !== id && !glimpseIds.has(item.glimpseId));
      draft.glimpseComments = draft.glimpseComments.filter((item) => item.userId !== id && !glimpseIds.has(item.glimpseId));
      draft.contentMarks = draft.contentMarks.filter((item) => item.userId !== id && !slugs.has(item.storySlug));
      draft.contentPurchases = draft.contentPurchases.filter((item) => item.buyerId !== id);
      draft.waitlist = draft.waitlist.filter((item) => !waitlist.has(item.id));
      draft.invites = draft.invites.filter((item) => !item.waitlistId || !waitlist.has(item.waitlistId));
      for (const event of [...draft.listingEvents, ...draft.flightDealEvents]) {
        if (event.profileId === id) event.profileId = '';
      }
    });
    const others = this.data.profiles.filter((item) => item.id !== id);
    const used = mediaNames([others, this.data.stories, this.data.glimpses]);
    return [...removed].filter((name) => !used.has(name));
  }

  /**
   * Profile, waitlist, and invite edits. Writes only the rows that changed, not
   * stories, finds, or plans. Fails when they could not be kept, and then
   * nothing changed here either, so nobody sees what a restart would lose.
   */
  async updateCommunity(mutator: (draft: StoreFile) => void): Promise<void> {
    await this.ready;
    const run = this.queue.then(async () => {
      const { profiles, waitlist, invites } = this.data;
      const before = structuredClone({ profiles, waitlist, invites });
      try {
        mutator(this.data);
        if (this.usesDatabase()) await this.persistCommunity(before);
        else await this.persistFile();
      } catch (error) {
        Object.assign(this.data, before);
        throw error;
      }
      await this.persistPeopleFile();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  /**
   * Stories and short videos carry a copy of their creator's name and picture.
   * Puts what the profile says now on them, in the database too: a restart
   * would bring the old picture back. Returns the uploads they showed before.
   * Fails when it could not be kept, and then nothing changed here either.
   */
  async refreshCreator(profileId: string): Promise<string[]> {
    await this.ready;
    let before: string[] = [];
    const run = this.queue.then(async () => {
      const profile = this.data.profiles.find((item) => item.id === profileId);
      if (!profile) return;
      const { username, displayName, bio, avatarUrl } = profile;
      const creator = { username, displayName, bio, avatarUrl };
      const stories = this.data.stories.filter(
        (item) => (item.ownerId === profileId || item.creator.username === username) && JSON.stringify(item.creator) !== JSON.stringify(creator),
      );
      const glimpses = this.data.glimpses.filter((item) => (item.creatorId === profileId || item.username === username) && item.avatarUrl !== avatarUrl);
      if (!stories.length && !glimpses.length) return;
      if (this.usesDatabase() && this.supabase) {
        if (stories.length) {
          const row = { creator_username: username, creator_display_name: displayName, creator_bio: bio, creator_avatar_url: avatarUrl };
          kept(await this.supabase.from('stories').update(row).in('slug', stories.map((item) => item.slug)));
        }
        if (glimpses.length) kept(await this.supabase.from('glimpses').update({ avatar_url: avatarUrl }).in('id', glimpses.map((item) => item.id)));
      }
      before = [...mediaNames([stories.map((item) => item.creator), glimpses.map((item) => item.avatarUrl)])];
      for (const story of stories) story.creator = { ...creator };
      for (const glimpse of glimpses) glimpse.avatarUrl = avatarUrl;
      if (!this.usesDatabase()) await this.persistFile();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
    return before;
  }

  /** Whether anything here mentions this upload. */
  mentions(name: string) {
    return JSON.stringify(this.data).includes(name);
  }

  /** Requests go before the invites that name them, and are removed after them. */
  private async persistCommunity(before: Pick<StoreFile, 'profiles' | 'waitlist' | 'invites'>) {
    if (!this.supabase) return;
    const { profiles, waitlist, invites } = this.data;
    for (const profile of changed(before.profiles, profiles, (row) => row.id)) await this.upsertProfile(profile);
    const requests = changed(before.waitlist, waitlist, (row) => row.id);
    if (requests.length) kept(await this.supabase.from('waitlist').upsert(requests.map(waitlistRow)));
    const links = changed(before.invites, invites, (row) => row.token);
    if (links.length) kept(await this.supabase.from('creator_invites').upsert(links.map(inviteRow)));
    const goneLinks = gone(before.invites, invites, (row) => row.token);
    if (goneLinks.length) kept(await this.supabase.from('creator_invites').delete().in('token', goneLinks));
    const goneRequests = gone(before.waitlist, waitlist, (row) => row.id);
    if (goneRequests.length) kept(await this.supabase.from('waitlist').delete().in('id', goneRequests));
  }

  async patchProfileHome(profileId: string, homeAirport: string, homeCity: string): Promise<void> {
    await this.ready;
    const run = this.queue.then(async () => {
      const profile = this.data.profiles.find((item) => item.id === profileId);
      if (!profile) return;
      profile.homeAirport = homeAirport.trim().toUpperCase();
      profile.homeCity = homeCity.trim();
      await this.persistHome(profile);
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  /** save_content does not know these two columns, so they are written here. */
  private async persistHome(profile: Profile) {
    if (!this.supabase) return;
    const home_airport = profile.homeAirport?.trim().toUpperCase() || null;
    const write = (row: { home_airport: string | null; home_city?: string }) =>
      this.supabase!.from('profiles').update(row).eq('id', profile.id);
    let result = await write({ home_airport, home_city: profile.homeCity?.trim() ?? '' });
    // Before the migration there is no city; the airport is still kept.
    if (result.error && isMissingSchema(result.error.message)) result = await write({ home_airport });
    if (result.error && !isMissingSchema(result.error.message)) {
      throw new Error(result.error.message);
    }
  }

  private async ensureDefaultGlimpses() {
    const desired = seedGlimpses(this.data.stories, this.data.profiles);
    if (!desired.length) return;
    const known = new Set(this.data.glimpses.map((item) => item.id));
    const toAdd: Glimpse[] = [];
    const toRefresh: Glimpse[] = [];
    for (const seed of desired) {
      const existing = this.data.glimpses.find((item) => item.id === seed.id);
      if (!existing) {
        toAdd.push(seed);
        continue;
      }
      existing.caption = seed.caption;
      existing.videoUrl = seed.videoUrl;
      existing.posterUrl = seed.posterUrl;
      existing.link = seed.link;
      existing.country = seed.country;
      toRefresh.push(existing);
    }
    if (toAdd.length) this.data.glimpses.unshift(...toAdd);
    const persist = [...toAdd, ...toRefresh];
    if (!persist.length) return;
    await this.persistSeededGlimpses(persist);
  }

  private async persistSeededGlimpses(glimpses: Glimpse[]) {
    if (this.supabase) {
      for (const glimpse of glimpses) {
        const row = mapGlimpseRow(glimpse);
        const result = await this.supabase.from('glimpses').upsert(row);
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }
      return;
    }
    if (!this.usesDatabase()) {
      await this.persistFile();
    }
  }

  private storePath() {
    return process.env.STORE_PATH ?? 'data/store.json';
  }

  private usesDatabase() {
    return this.databaseReady;
  }

  private async load() {
    if (
      !process.env.STORE_PATH &&
      process.env.SUPABASE_URL &&
      process.env.SUPABASE_SECRET_KEY
    ) {
      await this.loadDatabase();
    } else {
      await this.loadFile();
    }
    await this.ensureDefaultGlimpses();
  }

  private async loadFile() {
    try {
      const raw = await readFile(this.storePath(), 'utf8');
      const parsed = JSON.parse(raw) as StoreFile;
      if (!parsed.settings?.app || !parsed.settings.api || !Array.isArray(parsed.stories)) {
        throw new Error('Store file is missing settings or stories');
      }
      this.data = {
        ...blankStore(normalizeSettings(parsed.settings), parsed.stories),
        profiles: parsed.profiles ?? [],
        waitlist: parsed.waitlist ?? [],
        invites: parsed.invites ?? [],
        glimpses: parsed.glimpses ?? [],
        glimpseLikes: parsed.glimpseLikes ?? [],
        glimpseComments: parsed.glimpseComments ?? [],
        contentMarks: parsed.contentMarks ?? [],
        contentPurchases: parsed.contentPurchases ?? [],
        flightDeals: parsed.flightDeals ?? [],
        flightDealEvents: parsed.flightDealEvents ?? [],
        hueAds: parsed.hueAds ?? [],
        listings: parsed.listings ?? [],
        listingEvents: parsed.listingEvents ?? [],
      };
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error
          ? error.code
          : undefined;
      if (code !== 'ENOENT') throw error;
      this.data = blankStore(defaultSettings(), []);
      await this.persist();
    }
  }

  private async loadDatabase() {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) throw new Error('Supabase is not configured');
    this.supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const settingsResult = await this.supabase
      .from('app_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (settingsResult.error) {
      if (isMissingSchema(settingsResult.error.message)) {
        this.supabase = null;
        console.error(
          'Supabase is connected, but public.app_settings does not exist yet. Apply supabase/migrations/20260928124017_content_schema.sql, then restart the API. Using the local JSON store until then.',
        );
        await this.loadFile();
        return;
      }
      throw new Error(settingsResult.error.message);
    }
    this.databaseReady = true;
    if (!settingsResult.data) {
      this.data = blankStore(defaultSettings(), []);
      await this.persistDatabase();
      await this.loadPeopleFile();
      await this.loadCommunity();
      await this.loadCatalog();
      return;
    }
    this.data = blankStore(
      mapSettings(settingsResult.data as SettingsRow),
      await this.fetchStories(),
    );
    await this.loadPeopleFile();
    await this.loadCommunity();
    await this.loadCatalog();
  }

  private async loadCatalog() {
    if (!this.supabase) return;
    const categories = await this.supabase
      .from('spot_categories')
      .select('slug, label, position')
      .order('position');
    if (categories.error) {
      if (isMissingSchema(categories.error.message)) return;
      throw new Error(categories.error.message);
    }
    const kinds = await this.supabase
      .from('spot_kinds')
      .select('category_slug, label, position')
      .order('position');
    if (kinds.error) throw new Error(kinds.error.message);
    const rows = categories.data ?? [];
    if (rows.length === 0) {
      this.catalog = structuredClone(seedSpotCatalog);
      await this.writeCatalog(this.catalog);
      return;
    }
    const kindRows = kinds.data ?? [];
    this.catalog = rows.map((row) => ({
      slug: row.slug,
      label: row.label,
      kinds: kindRows
        .filter((kind) => kind.category_slug === row.slug)
        .map((kind) => kind.label),
    }));
  }

  private async writeCatalog(next: SpotCatalogItem[]) {
    if (!this.supabase) return;
    for (const [position, item] of next.entries()) {
      const saved = await this.supabase.from('spot_categories').upsert({
        slug: item.slug,
        label: item.label,
        position,
      });
      if (saved.error) throw new Error(saved.error.message);
    }
    const slugs = next.map((item) => item.slug);
    const cleared = await this.supabase
      .from('spot_kinds')
      .delete()
      .in('category_slug', slugs);
    if (cleared.error) throw new Error(cleared.error.message);
    const kindRows = next.flatMap((item) =>
      item.kinds.map((label, position) => ({
        category_slug: item.slug,
        label,
        position,
      })),
    );
    if (kindRows.length > 0) {
      const inserted = await this.supabase.from('spot_kinds').insert(kindRows);
      if (inserted.error) throw new Error(inserted.error.message);
    }
    const leftoverKinds = await this.supabase
      .from('spot_kinds')
      .delete()
      .not('category_slug', 'in', `(${slugs.join(',')})`);
    if (leftoverKinds.error) throw new Error(leftoverKinds.error.message);
    const removed = await this.supabase
      .from('spot_categories')
      .delete()
      .not('slug', 'in', `(${slugs.join(',')})`);
    if (removed.error) throw new Error(removed.error.message);
  }

  private async fetchStories(): Promise<Story[]> {
    if (!this.supabase) throw new Error('Supabase is not configured');
    const result = await this.supabase.from('stories').select(`
      slug, owner_id, title, summary, cover_url,
      destination_name, destination_country, destination_lat, destination_lng,
      creator_username, creator_display_name, creator_bio, creator_avatar_url, archived, deleted_at,
      spots (id, type, title, description, images, lat, lng, address, avg_minutes, avg_cost_thb, tags, archived, deleted_at, purchase_only, price_inr, position),
      story_blogs (slug, title, body, cover_url, archived, deleted_at, purchase_only, price_inr, position),
      itineraries (
        slug, title, summary, cover_url, archived, deleted_at, reservations, purchase_only, price_inr, position,
        itinerary_days (
          position, title, brief,
          itinerary_blocks (position, kind, body, spot_id, commute)
        )
      )
    `);
    if (result.error) throw new Error(result.error.message);
    return (result.data ?? []).map((row) => mapStory(row as StoryRow));
  }

  private async loadCommunity() {
    if (!this.supabase) return;
    const profiles = await this.supabase.from('profiles').select('*');
    if (profiles.error) {
      if (isMissingSchema(profiles.error.message)) return;
      throw new Error(profiles.error.message);
    }
    if ((profiles.data ?? []).length > 0) {
      this.data.profiles = (profiles.data ?? []).map((row) => mapProfile(row as ProfileRow));
    }
    const [waitlist, invites, glimpses, likes, comments, marks, purchases, flightDeals, flightDealEvents, hueAds, listings] =
      await Promise.all([
      this.supabase.from('waitlist').select('*'),
      this.supabase.from('creator_invites').select('*'),
      this.supabase.from('glimpses').select('*'),
      this.supabase.from('glimpse_likes').select('*'),
      this.supabase.from('glimpse_comments').select('*'),
      this.supabase.from('content_marks').select('*'),
      this.supabase.from('content_purchases').select('*'),
      this.supabase.from('flight_deals').select('*'),
      this.supabase.from('flight_deal_events').select('*'),
      this.supabase.from('hue_ads').select('*'),
      this.supabase.from('listings').select('*'),
    ]);
    const requireTable = (result: { error: { message: string } | null }, label: string) => {
      if (!result.error) return;
      if (isMissingSchema(result.error.message)) return;
      throw new Error(`${label}: ${result.error.message}`);
    };
    requireTable(waitlist, 'waitlist');
    requireTable(invites, 'creator_invites');
    requireTable(glimpses, 'glimpses');
    requireTable(likes, 'glimpse_likes');
    requireTable(comments, 'glimpse_comments');
    requireTable(marks, 'content_marks');
    if (purchases.error && !isMissingSchema(purchases.error.message)) {
      throw new Error(purchases.error.message);
    }
    if (!waitlist.error) {
      this.data.waitlist = (waitlist.data ?? []).map((row) => mapWaitlist(row as WaitlistRow));
    }
    if (!invites.error) {
      this.data.invites = (invites.data ?? []).map((row) => mapInvite(row as InviteRow));
    }
    if (!glimpses.error) {
      this.data.glimpses = (glimpses.data ?? []).map((row) => mapGlimpse(row as GlimpseRow));
    }
    if (!likes.error) {
      this.data.glimpseLikes = (likes.data ?? []).map((row) => ({
        glimpseId: (row as LikeRow).glimpse_id,
        userId: (row as LikeRow).user_id,
      }));
    }
    if (!comments.error) {
      this.data.glimpseComments = (comments.data ?? []).map((row) => mapComment(row as CommentRow));
    }
    if (!marks.error) {
      this.data.contentMarks = (marks.data ?? []).map((row) => mapMark(row as MarkRow));
    }
    if (!purchases.error) {
      this.data.contentPurchases = (purchases.data ?? []).map((row) =>
        mapPurchase(row as PurchaseRow),
      );
    }
    if (!flightDeals.error) {
      this.data.flightDeals = (flightDeals.data ?? []).map((row) => mapDeal(row as DealRow));
    }
    if (hueAds.error && !isMissingSchema(hueAds.error.message)) {
      throw new Error(`hue_ads: ${hueAds.error.message}`);
    }
    if (!hueAds.error) {
      this.data.hueAds = (hueAds.data ?? []).map((row) => mapHueAd(row as HueAdRow));
    }
    if (listings.error && !isMissingSchema(listings.error.message)) {
      throw new Error(`listings: ${listings.error.message}`);
    }
    if (!listings.error) {
      this.data.listings = (listings.data ?? []).map((row) => mapListing(row as ListingRow));
    }
    if (!flightDealEvents.error) {
      this.data.flightDealEvents = (flightDealEvents.data ?? []).map((row) =>
        mapDealEvent(row as DealEventRow),
      );
    }
  }

  private async persist() {
    if (this.usesDatabase()) {
      await this.persistDatabase();
      await this.persistPeopleFile();
      return;
    }
    await this.persistFile();
  }

  /** Next to `STORE_PATH` when that is set, so tests running together do not share it. */
  private peoplePath() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'people.json');
  }

  private async loadPeopleFile() {
    try {
      const raw = await readFile(this.peoplePath(), 'utf8');
      const parsed = JSON.parse(raw) as Partial<
        Pick<StoreFile, 'profiles' | 'waitlist' | 'invites'>
      >;
      if (!this.databaseReady) {
        this.data.profiles = parsed.profiles ?? [];
      }
      this.data.waitlist = parsed.waitlist ?? [];
      this.data.invites = parsed.invites ?? [];
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code !== 'ENOENT') throw error;
    }
  }

  private async upsertProfile(profile: Profile) {
    if (!this.supabase) return;
    const result = await this.supabase.from('profiles').upsert({
      id: profile.id,
      role: profile.role,
      email: profile.email,
      username: profile.username,
      display_name: profile.displayName,
      headline: profile.headline,
      bio: profile.bio,
      date_of_birth: profile.dateOfBirth,
      country: profile.country,
      home_airport: profile.homeAirport.trim() ? profile.homeAirport.trim().toUpperCase() : null,
      hobbies: profile.hobbies,
      countries_traveled: profile.countriesTraveled,
      socials: profile.socials,
      avatar_url: profile.avatarUrl,
      cover_url: profile.coverUrl,
      intro_video_url: profile.introVideoUrl,
      hidden: profile.hidden,
      disabled: profile.disabled,
      deleted_at: profile.deletedAt,
      has_password: profile.hasPassword,
      username_changed_at: profile.usernameChangedAt,
    });
    // A missing column too: passing over it lost every profile edit at the next restart.
    kept(result);
  }

  private async persistPeopleFile() {
    const path = this.peoplePath();
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    await writeFile(
      tmp,
      `${JSON.stringify(
        {
          profiles: this.data.profiles,
          waitlist: this.data.waitlist,
          invites: this.data.invites,
        },
        null,
        2,
      )}\n`,
    );
    await rename(tmp, path);
  }

  private async persistDatabase() {
    if (!this.supabase) throw new Error('Supabase is not configured');
    await this.syncGlimpsesBeforeCommunitySave();
    let result = await this.supabase.rpc('save_content', { payload: this.data });
    if (result.error?.message.includes('profiles_id_fkey')) {
      await this.dropOrphanProfiles();
      result = await this.supabase.rpc('save_content', { payload: this.data });
    }
    if (result.error) throw new Error(result.error.message);
    await this.persistBrandLinks();
    await this.persistIntroVideos();
    await this.persistStoryArchived();
    await this.persistItineraryReservations();
    await this.persistItineraryBlockCommutes();
    await this.persistPurchaseFields();
    await this.persistHomes();
  }

  private async runPool(tasks: Array<() => Promise<void>>, limit = 20) {
    if (tasks.length === 0) return;
    let cursor = 0;
    const worker = async () => {
      while (cursor < tasks.length) {
        const task = tasks[cursor];
        cursor += 1;
        await task();
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  }

  /** Profiles whose auth user was deleted cannot be written, and one of them
   * rolls back the whole content save. Keep only ids that still exist. */
  private async dropOrphanProfiles() {
    if (!this.supabase || this.data.profiles.length === 0) return;
    const ids = new Set<string>();
    for (let page = 1; page <= 20; page += 1) {
      const listed = await this.supabase.auth.admin.listUsers({ page, perPage: 200 });
      if (listed.error) return;
      for (const user of listed.data.users) ids.add(user.id);
      if (listed.data.users.length < 200) break;
    }
    const kept = this.data.profiles.filter((profile) => ids.has(profile.id));
    if (kept.length !== this.data.profiles.length) this.data.profiles = kept;
  }

  private async syncGlimpsesBeforeCommunitySave() {
    if (!this.supabase || this.data.glimpses.length > 0) return;
    const loaded = await this.supabase.from('glimpses').select('*');
    if (loaded.error || !(loaded.data ?? []).length) return;
    this.data.glimpses = (loaded.data ?? []).map((row) => mapGlimpse(row as GlimpseRow));
  }

  private async persistHomes() {
    if (!this.supabase) return;
    await this.runPool(this.data.profiles.map((profile) => () => this.persistHome(profile)));
  }

  private async persistPurchaseFields() {
    if (!this.supabase) return;
    const supabase = this.supabase;
    const tasks: Array<() => Promise<void>> = [];
    for (const story of this.data.stories) {
      for (const spot of story.spots) {
        tasks.push(async () => {
          const result = await supabase
            .from('spots')
            .update({
              purchase_only: spot.purchaseOnly ?? false,
              price_inr: spot.priceInr ?? 99,
            })
            .eq('story_slug', story.slug)
            .eq('id', spot.id);
          if (result.error && !isMissingSchema(result.error.message)) {
            throw new Error(result.error.message);
          }
        });
      }
      for (const blog of story.blogs ?? []) {
        tasks.push(async () => {
          const result = await supabase
            .from('story_blogs')
            .update({
              purchase_only: blog.purchaseOnly ?? false,
              price_inr: blog.priceInr ?? 99,
            })
            .eq('story_slug', story.slug)
            .eq('slug', blog.slug);
          if (result.error && !isMissingSchema(result.error.message)) {
            throw new Error(result.error.message);
          }
        });
      }
      for (const itinerary of story.itineraries) {
        tasks.push(async () => {
          const result = await supabase
            .from('itineraries')
            .update({
              purchase_only: itinerary.purchaseOnly ?? false,
              price_inr: itinerary.priceInr ?? 99,
            })
            .eq('story_slug', story.slug)
            .eq('slug', itinerary.slug);
          if (result.error && !isMissingSchema(result.error.message)) {
            throw new Error(result.error.message);
          }
        });
      }
    }
    await this.runPool(tasks);
  }

  private async persistStoryArchived() {
    if (!this.supabase) return;
    const supabase = this.supabase;
    await this.runPool(
      this.data.stories.map((story) => async () => {
        const result = await supabase
          .from('stories')
          .update({ archived: story.archived ?? false })
          .eq('slug', story.slug);
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }),
    );
  }

  private async persistItineraryReservations() {
    if (!this.supabase) return;
    const supabase = this.supabase;
    const tasks: Array<() => Promise<void>> = [];
    for (const story of this.data.stories) {
      for (const itinerary of story.itineraries) {
        tasks.push(async () => {
          const result = await supabase
            .from('itineraries')
            .update({ reservations: itinerary.reservations ?? [] })
            .eq('story_slug', story.slug)
            .eq('slug', itinerary.slug);
          if (result.error && !isMissingSchema(result.error.message)) {
            throw new Error(result.error.message);
          }
        });
      }
    }
    await this.runPool(tasks);
  }

  private async persistItineraryBlockCommutes() {
    if (!this.supabase) return;
    const supabase = this.supabase;
    const tasks: Array<() => Promise<void>> = [];
    for (const story of this.data.stories) {
      for (const itinerary of story.itineraries) {
        for (let dayIndex = 0; dayIndex < itinerary.days.length; dayIndex += 1) {
          const day = itinerary.days[dayIndex];
          tasks.push(async () => {
            const dayLookup = await supabase
              .from('itinerary_days')
              .select('id')
              .eq('story_slug', story.slug)
              .eq('itinerary_slug', itinerary.slug)
              .eq('position', dayIndex)
              .maybeSingle();
            if (dayLookup.error && !isMissingSchema(dayLookup.error.message)) {
              throw new Error(dayLookup.error.message);
            }
            const dayId = dayLookup.data?.id;
            if (!dayId) return;
            await Promise.all(
              day.blocks.map(async (block, blockIndex) => {
                if (block.kind !== 'spot') return;
                const result = await supabase
                  .from('itinerary_blocks')
                  .update({ commute: block.commute ?? null })
                  .eq('day_id', dayId)
                  .eq('position', blockIndex);
                if (result.error && !isMissingSchema(result.error.message)) {
                  throw new Error(result.error.message);
                }
              }),
            );
          });
        }
      }
    }
    await this.runPool(tasks);
  }

  private async persistIntroVideos() {
    if (!this.supabase) return;
    const supabase = this.supabase;
    await this.runPool(
      this.data.profiles.map((profile) => async () => {
        const result = await supabase
          .from('profiles')
          .update({ intro_video_url: profile.introVideoUrl ?? '' })
          .eq('id', profile.id);
        if (result.error && !isMissingSchema(result.error.message)) {
          throw new Error(result.error.message);
        }
      }),
    );
  }

  private async persistBrandLinks() {
    if (!this.supabase) return;
    const app = this.data.settings.app;
    const result = await this.supabase
      .from('app_settings')
      .update({
        instagram_url: app.instagramUrl,
        linkedin_url: app.linkedinUrl,
        youtube_url: app.youtubeUrl,
        terms_url: app.termsUrl,
        policies_url: app.policiesUrl,
      })
      .eq('id', 1);
    if (result.error && !isMissingSchema(result.error.message)) {
      throw new Error(result.error.message);
    }
  }

  private async persistFile() {
    const path = this.storePath();
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    await writeFile(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
    await rename(tmp, path);
  }
}

type SettingsRow = {
  name: string;
  tagline: string;
  public_url: string;
  maps_enabled: boolean;
  enabled_countries: string[] | null;
  cors_origins: string[] | null;
  content_published: boolean;
  instagram_url?: string | null;
  linkedin_url?: string | null;
  youtube_url?: string | null;
  terms_url?: string | null;
  policies_url?: string | null;
};

type BlockRow = {
  position: number;
  kind: string;
  body: string;
  spot_id: string | null;
  commute?: unknown;
};

type DayRow = {
  position: number;
  title: string;
  brief?: string | null;
  itinerary_blocks: BlockRow[] | null;
};

type ItineraryRow = {
  slug: string;
  title: string;
  summary: string;
  cover_url: string;
  archived?: boolean | null;
  deleted_at?: string | null;
  reservations?: unknown;
  purchase_only?: boolean | null;
  price_inr?: number | null;
  position: number;
  itinerary_days: DayRow[] | null;
};

type SpotRow = {
  id: string;
  type: Spot['type'];
  title: string;
  description: string;
  images: string[] | null;
  lat: number;
  lng: number;
  address: string;
  avg_minutes: number;
  avg_cost_thb: number;
  tags: string[] | null;
  archived?: boolean | null;
  deleted_at?: string | null;
  purchase_only?: boolean | null;
  price_inr?: number | null;
  position: number;
};

type StoryRow = {
  slug: string;
  owner_id: string | null;
  title: string;
  summary: string;
  cover_url: string;
  destination_name: string;
  destination_country: string;
  destination_lat: number;
  destination_lng: number;
  creator_username: string;
  creator_display_name: string;
  creator_bio: string;
  creator_avatar_url: string;
  archived?: boolean | null;
  deleted_at?: string | null;
  spots: SpotRow[] | null;
  itineraries: ItineraryRow[] | null;
  story_blogs: BlogRow[] | null;
};

type BlogRow = {
  slug: string;
  title: string;
  body: string;
  cover_url?: string | null;
  archived?: boolean | null;
  deleted_at?: string | null;
  purchase_only?: boolean | null;
  price_inr?: number | null;
  position: number;
};

function blankStore(settings: Settings, stories: Story[]): StoreFile {
  return {
    settings: normalizeSettings(settings),
    stories,
    profiles: [],
    waitlist: [],
    invites: [],
    glimpses: [],
    glimpseLikes: [],
    glimpseComments: [],
    contentMarks: [],
    contentPurchases: [],
    flightDeals: [],
    flightDealEvents: [],
    hueAds: [],
    listings: [],
    listingEvents: [],
  };
}

function normalizeSettings(settings: Settings): Settings {
  return {
    ...settings,
    app: {
      ...settings.app,
      enabledCountries: settings.app.enabledCountries ?? ['TH'],
      instagramUrl: brandUrl(settings.app.instagramUrl, brandLinkDefaults.instagramUrl),
      linkedinUrl: brandUrl(settings.app.linkedinUrl, brandLinkDefaults.linkedinUrl),
      youtubeUrl: brandUrl(settings.app.youtubeUrl, brandLinkDefaults.youtubeUrl),
      termsUrl: brandUrl(settings.app.termsUrl, brandLinkDefaults.termsUrl),
      policiesUrl: brandUrl(settings.app.policiesUrl, brandLinkDefaults.policiesUrl),
    },
  };
}

function brandUrl(value: string | null | undefined, fallback: string) {
  if (value == null) return fallback;
  return value.trim();
}

function mapSettings(row: SettingsRow): Settings {
  return {
    app: {
      name: row.name,
      tagline: row.tagline,
      publicUrl: row.public_url,
      mapsEnabled: row.maps_enabled,
      enabledCountries: row.enabled_countries ?? ['TH'],
      instagramUrl: brandUrl(row.instagram_url, brandLinkDefaults.instagramUrl),
      linkedinUrl: brandUrl(row.linkedin_url, brandLinkDefaults.linkedinUrl),
      youtubeUrl: brandUrl(row.youtube_url, brandLinkDefaults.youtubeUrl),
      termsUrl: brandUrl(row.terms_url, brandLinkDefaults.termsUrl),
      policiesUrl: brandUrl(row.policies_url, brandLinkDefaults.policiesUrl),
    },
    api: {
      corsOrigins: row.cors_origins ?? [],
      contentPublished: row.content_published,
    },
  };
}

function mapStory(row: StoryRow): Story {
  return {
    slug: row.slug,
    ownerId: row.owner_id ?? undefined,
    title: row.title,
    summary: row.summary,
    coverUrl: row.cover_url,
    destination: {
      name: row.destination_name,
      country: row.destination_country,
      lat: row.destination_lat,
      lng: row.destination_lng,
    },
    creator: {
      username: row.creator_username,
      displayName: row.creator_display_name,
      bio: row.creator_bio,
      avatarUrl: row.creator_avatar_url,
    },
    spots: byPosition(row.spots ?? []).map(mapSpot),
    itineraries: byPosition(row.itineraries ?? []).map(mapItinerary),
    blogs: byPosition(row.story_blogs ?? []).map((blog) => ({
      slug: blog.slug,
      title: blog.title,
      body: blog.body,
      coverUrl: blog.cover_url ?? '',
      archived: blog.archived ?? false,
      deletedAt: rowTime(blog.deleted_at),
      purchaseOnly: blog.purchase_only ?? false,
      priceInr: blog.price_inr ?? 99,
    })),
    archived: row.archived ?? false,
    deletedAt: rowTime(row.deleted_at),
  };
}

function mapSpot(row: SpotRow): Spot {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description,
    images: row.images ?? [],
    lat: row.lat,
    lng: row.lng,
    address: row.address,
    avgMinutes: row.avg_minutes,
    avgCostThb: row.avg_cost_thb,
    tags: row.tags ?? [],
    archived: row.archived ?? false,
    deletedAt: rowTime(row.deleted_at),
    purchaseOnly: row.purchase_only ?? false,
    priceInr: row.price_inr ?? 99,
  };
}

function mapItinerary(row: ItineraryRow): Itinerary {
  return {
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    coverUrl: row.cover_url,
    archived: row.archived ?? false,
    deletedAt: rowTime(row.deleted_at),
    purchaseOnly: row.purchase_only ?? false,
    priceInr: row.price_inr ?? 99,
    reservations: mapReservations(row.reservations),
    days: byPosition(row.itinerary_days ?? []).map((day) => ({
      title: day.title,
      ...(day.brief?.trim() ? { brief: day.brief.trim() } : {}),
      blocks: byPosition(day.itinerary_blocks ?? []).map(mapBlock),
    })),
  };
}

function mapReservations(value: unknown): Itinerary['reservations'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const type = row.type;
    if (type !== 'stay' && type !== 'rental' && type !== 'flight' && type !== 'experience') {
      return [];
    }
    if (typeof row.id !== 'string' || !row.id.trim()) return [];
    if (typeof row.title !== 'string' || !row.title.trim()) return [];
    const fromDay = typeof row.fromDay === 'number' && row.fromDay >= 0 ? Math.floor(row.fromDay) : 0;
    const toDayRaw = typeof row.toDay === 'number' && row.toDay >= 0 ? Math.floor(row.toDay) : fromDay;
    return [
      {
        id: row.id.trim(),
        type,
        title: row.title.trim(),
        spotId: typeof row.spotId === 'string' && row.spotId.trim() ? row.spotId.trim() : undefined,
        fromDay,
        toDay: Math.max(fromDay, toDayRaw),
        fromPlace: typeof row.fromPlace === 'string' ? row.fromPlace : undefined,
        toPlace: typeof row.toPlace === 'string' ? row.toPlace : undefined,
        rentalKind:
          row.rentalKind === 'car' || row.rentalKind === 'bike' || row.rentalKind === 'scooter'
            ? row.rentalKind
            : undefined,
        estCostThb: typeof row.estCostThb === 'number' ? row.estCostThb : undefined,
        link: typeof row.link === 'string' ? row.link : undefined,
        notes: typeof row.notes === 'string' ? row.notes : undefined,
        airline: typeof row.airline === 'string' ? row.airline : undefined,
        flightNumber: typeof row.flightNumber === 'string' ? row.flightNumber : undefined,
        timeOfDay: typeof row.timeOfDay === 'string' ? row.timeOfDay : undefined,
      },
    ];
  });
}

function mapBlock(row: BlockRow): Block {
  if (row.kind === 'spot') {
    const commute = mapCommute(row.commute);
    return {
      kind: 'spot',
      spotId: row.spot_id ?? '',
      body: row.body,
      ...(commute ? { commute } : {}),
    };
  }
  return { kind: 'note', body: row.body };
}

function mapCommute(value: unknown): CommuteLeg | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const mode = row.mode;
  if (
    mode !== 'walk' &&
    mode !== 'cycle' &&
    mode !== 'cab' &&
    mode !== 'public' &&
    mode !== 'self_drive' &&
    mode !== 'flight'
  ) {
    return undefined;
  }
  return {
    mode,
    notes: typeof row.notes === 'string' ? row.notes : undefined,
    minutes: typeof row.minutes === 'number' ? row.minutes : undefined,
    costThb: typeof row.costThb === 'number' ? row.costThb : undefined,
    mapsMinutes: typeof row.mapsMinutes === 'number' ? row.mapsMinutes : undefined,
    mapsDistanceM: typeof row.mapsDistanceM === 'number' ? row.mapsDistanceM : undefined,
    minutesSource:
      row.minutesSource === 'manual' ||
      row.minutesSource === 'maps' ||
      row.minutesSource === 'maps_overridden'
        ? row.minutesSource
        : undefined,
  };
}

function kept({ error }: { error: { message: string } | null }) {
  if (error) throw new Error(`Not saved: ${error.message}`);
}

/** Rows that are new or differ from what they were. */
function changed<T>(before: T[], now: T[], key: (row: T) => string): T[] {
  const old = new Map(before.map((row) => [key(row), JSON.stringify(row)]));
  return now.filter((row) => old.get(key(row)) !== JSON.stringify(row));
}

function gone<T>(before: T[], now: T[], key: (row: T) => string): string[] {
  const left = new Set(now.map(key));
  return before.map(key).filter((id) => !left.has(id));
}

function isMissingSchema(message: string) {
  return (
    message.includes('app_settings') ||
    message.includes('schema cache') ||
    message.includes('does not exist')
  );
}

type ProfileRow = {
  id: string;
  role: Profile['role'];
  email: string | null;
  username: string;
  display_name: string;
  headline: string | null;
  bio: string | null;
  date_of_birth: string | null;
  country: string | null;
  home_airport?: string | null;
  home_city?: string | null;
  hobbies: string[] | null;
  countries_traveled: string[] | null;
  socials: Profile['socials'] | null;
  avatar_url: string | null;
  cover_url: string | null;
  intro_video_url?: string | null;
  hidden: boolean | null;
  disabled?: boolean | null;
  deleted_at?: string | null;
  has_password?: boolean | null;
  username_changed_at?: string | null;
};

type WaitlistRow = {
  id: string;
  status: WaitlistRequest['status'];
  created_at: string;
  name: string;
  country: string;
  date_of_birth: string | null;
  socials: WaitlistRequest['socials'] | null;
  handle: string;
  bio: string | null;
  hobbies: string[] | null;
  countries_traveled: string[] | null;
};

type InviteRow = {
  token: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  waitlist_id: string | null;
};

type GlimpseRow = {
  id: string;
  creator_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  caption: string;
  video_url: string;
  poster_url: string | null;
  country: string;
  created_at: string;
  link_kind: 'story' | 'itinerary' | 'spot' | null;
  link_story_slug: string | null;
  link_itinerary_slug: string | null;
  link_spot_id: string | null;
  link_label: string | null;
  deleted_at?: string | null;
};

type LikeRow = { glimpse_id: string; user_id: string };
type CommentRow = {
  id: string;
  glimpse_id: string;
  user_id: string;
  username: string;
  display_name: string;
  body: string;
  created_at: string;
};
type MarkRow = {
  user_id: string;
  action: ContentMark['action'];
  kind: ContentMark['kind'];
  story_slug: string;
  itinerary_slug: string;
  spot_id: string;
};

type PurchaseRow = {
  id: string;
  buyer_id: string;
  story_slug: string;
  kind: ContentPurchase['kind'];
  item_id: string;
  price_inr: number;
  source_deal_id?: string | null;
  created_at: string;
};

type DealRow = {
  id: string;
  origin_iata: string;
  destination_iata: string;
  destination_city: string;
  destination_country: string;
  departure_date: string;
  return_date: string | null;
  price_inr: number;
  currency: string;
  affiliate_url: string;
  affiliate_partner: string | null;
  headline: string | null;
  subtitle: string | null;
  badge: string | null;
  story_creator_username: string | null;
  story_slug: string | null;
  featured_itinerary_slug: string | null;
  featured_spot_ids: string[] | null;
  status: FlightDeal['status'];
  valid_from: string;
  valid_until: string;
  priority: number | null;
  external_id: string | null;
  created_at: string;
  updated_at: string;
};

type HueAdRow = {
  id: string;
  partner_name: string;
  partner_avatar_url: string | null;
  category: string | null;
  headline: string;
  body: string | null;
  image_url: string | null;
  video_url: string | null;
  cta_label: string | null;
  cta_url: string;
  status: HueAd['status'];
  priority: number | null;
  external_id: string | null;
  created_at: string;
  updated_at: string;
};

type ListingRow = {
  id: string;
  kind: Listing['kind'];
  title: string;
  summary: string | null;
  image_url: string | null;
  partner_name: string | null;
  city: string | null;
  country: string | null;
  lat: number;
  lng: number;
  price_inr: number | null;
  price_unit: Listing['priceUnit'] | null;
  rating: number | null;
  review_count: number | null;
  tags: string[] | null;
  affiliate_url: string;
  sub_id_param: string | null;
  status: Listing['status'];
  priority: number | null;
  external_id: string | null;
  created_at: string;
  updated_at: string;
};

function mapListing(row: ListingRow): Listing {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    summary: row.summary ?? '',
    imageUrl: row.image_url ?? '',
    partnerName: row.partner_name ?? 'Partner',
    city: row.city ?? '',
    country: row.country ?? '',
    lat: Number(row.lat),
    lng: Number(row.lng),
    priceInr: row.price_inr ?? 0,
    priceUnit: row.price_unit ?? 'night',
    rating: Number(row.rating ?? 0),
    reviewCount: row.review_count ?? 0,
    tags: row.tags ?? [],
    affiliateUrl: row.affiliate_url,
    subIdParam: row.sub_id_param ?? 'sub_id',
    status: row.status,
    priority: row.priority ?? 0,
    externalId: row.external_id ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapListingRow(listing: Listing) {
  return {
    id: listing.id,
    kind: listing.kind,
    title: listing.title,
    summary: listing.summary,
    image_url: listing.imageUrl,
    partner_name: listing.partnerName,
    city: listing.city,
    country: listing.country,
    lat: listing.lat,
    lng: listing.lng,
    price_inr: listing.priceInr,
    price_unit: listing.priceUnit,
    rating: listing.rating,
    review_count: listing.reviewCount,
    tags: listing.tags,
    affiliate_url: listing.affiliateUrl,
    sub_id_param: listing.subIdParam,
    status: listing.status,
    priority: listing.priority,
    external_id: listing.externalId || null,
    created_at: listing.createdAt,
    updated_at: listing.updatedAt,
  };
}

type DealEventRow = {
  id: string;
  deal_id: string;
  profile_id: string | null;
  event_type: FlightDealEvent['eventType'];
  metadata: Record<string, unknown> | null;
  created_at: string;
};

function mapProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    role: row.role,
    email: row.email ?? '',
    username: row.username,
    displayName: row.display_name,
    headline: row.headline ?? '',
    bio: row.bio ?? '',
    dateOfBirth: row.date_of_birth ?? '',
    country: row.country ?? '',
    homeAirport: row.home_airport ?? '',
    homeCity: row.home_city ?? '',
    hobbies: row.hobbies ?? [],
    countriesTraveled: row.countries_traveled ?? [],
    socials: row.socials ?? [],
    avatarUrl: row.avatar_url ?? '',
    coverUrl: row.cover_url ?? '',
    introVideoUrl: row.intro_video_url ?? '',
    hidden: row.hidden ?? false,
    disabled: row.disabled ?? false,
    deletedAt: rowTime(row.deleted_at),
    hasPassword: typeof row.has_password === 'boolean' ? row.has_password : false,
    usernameChangedAt:
      row.username_changed_at === undefined
        ? undefined
        : row.username_changed_at
          ? row.username_changed_at
          : null,
  } as Profile;
}

function mapWaitlist(row: WaitlistRow): WaitlistRequest {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    name: row.name,
    country: row.country,
    dateOfBirth: row.date_of_birth ?? '',
    socials: row.socials ?? [],
    handle: row.handle,
    bio: row.bio ?? '',
    hobbies: row.hobbies ?? [],
    countriesTraveled: row.countries_traveled ?? [],
  };
}

function waitlistRow(request: WaitlistRequest): WaitlistRow {
  return {
    id: request.id,
    status: request.status,
    created_at: request.createdAt,
    name: request.name,
    country: request.country,
    date_of_birth: request.dateOfBirth,
    socials: request.socials,
    handle: request.handle,
    bio: request.bio,
    hobbies: request.hobbies,
    countries_traveled: request.countriesTraveled,
  };
}

function inviteRow(invite: CreatorInvite): InviteRow {
  return {
    token: invite.token,
    created_at: invite.createdAt,
    expires_at: invite.expiresAt,
    used_at: invite.usedAt,
    waitlist_id: invite.waitlistId,
  };
}

function mapInvite(row: InviteRow): CreatorInvite {
  return {
    token: row.token,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    waitlistId: row.waitlist_id,
  };
}

function mapGlimpse(row: GlimpseRow): Glimpse {
  return {
    id: row.id,
    creatorId: row.creator_id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url ?? '',
    caption: row.caption,
    videoUrl: row.video_url,
    posterUrl: row.poster_url ?? '',
    country: row.country,
    createdAt: row.created_at,
    link: row.link_kind
      ? {
          kind: row.link_kind,
          storySlug: row.link_story_slug ?? '',
          itinerarySlug: row.link_itinerary_slug ?? undefined,
          spotId: row.link_spot_id ?? undefined,
          label: row.link_label ?? '',
        }
      : null,
    deletedAt: rowTime(row.deleted_at),
  };
}

function rowTime(value: string | null | undefined) {
  return value ? value : null;
}

function mapComment(row: CommentRow): GlimpseComment {
  return {
    id: row.id,
    glimpseId: row.glimpse_id,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    body: row.body,
    createdAt: row.created_at,
  };
}

function sameStoredMark(left: ContentMark, right: ContentMark) {
  return (
    left.userId === right.userId &&
    left.action === right.action &&
    left.kind === right.kind &&
    left.storySlug === right.storySlug &&
    left.itinerarySlug === right.itinerarySlug &&
    left.spotId === right.spotId
  );
}

function mapMark(row: MarkRow): ContentMark {
  return {
    userId: row.user_id,
    action: row.action,
    kind: row.kind,
    storySlug: row.story_slug,
    itinerarySlug: row.itinerary_slug,
    spotId: row.spot_id,
  };
}

function mapPurchase(row: PurchaseRow): ContentPurchase {
  return {
    id: row.id,
    buyerId: row.buyer_id,
    storySlug: row.story_slug,
    kind: row.kind,
    itemId: row.item_id,
    priceInr: row.price_inr,
    sourceDealId: row.source_deal_id ?? undefined,
    createdAt: row.created_at,
  };
}

function mapDeal(row: DealRow): FlightDeal {
  return {
    id: row.id,
    originIata: row.origin_iata,
    destinationIata: row.destination_iata,
    destinationCity: row.destination_city,
    destinationCountry: row.destination_country,
    departureDate: row.departure_date,
    returnDate: row.return_date ?? '',
    priceInr: row.price_inr,
    currency: row.currency ?? 'INR',
    affiliateUrl: row.affiliate_url,
    affiliatePartner: row.affiliate_partner ?? '',
    headline: row.headline ?? '',
    subtitle: row.subtitle ?? '',
    badge: row.badge ?? '',
    storyCreatorUsername: row.story_creator_username ?? '',
    storySlug: row.story_slug ?? '',
    featuredItinerarySlug: row.featured_itinerary_slug ?? '',
    featuredSpotIds: Array.isArray(row.featured_spot_ids) ? row.featured_spot_ids : [],
    status: row.status,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    priority: row.priority ?? 0,
    externalId: row.external_id ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHueAd(row: HueAdRow): HueAd {
  return {
    id: row.id,
    partnerName: row.partner_name,
    partnerAvatarUrl: row.partner_avatar_url ?? '',
    category: row.category ?? 'Partner',
    headline: row.headline,
    body: row.body ?? '',
    imageUrl: row.image_url ?? '',
    videoUrl: row.video_url ?? '',
    ctaLabel: row.cta_label ?? 'Learn more',
    ctaUrl: row.cta_url,
    status: row.status,
    priority: row.priority ?? 0,
    externalId: row.external_id ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHueAdRow(ad: HueAd) {
  return {
    id: ad.id,
    partner_name: ad.partnerName,
    partner_avatar_url: ad.partnerAvatarUrl,
    category: ad.category,
    headline: ad.headline,
    body: ad.body,
    image_url: ad.imageUrl,
    video_url: ad.videoUrl,
    cta_label: ad.ctaLabel,
    cta_url: ad.ctaUrl,
    status: ad.status,
    priority: ad.priority,
    external_id: ad.externalId || null,
    created_at: ad.createdAt,
    updated_at: ad.updatedAt,
  };
}

function mapDealEvent(row: DealEventRow): FlightDealEvent {
  return {
    id: row.id,
    dealId: row.deal_id,
    profileId: row.profile_id ?? '',
    eventType: row.event_type,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  };
}

function mapGlimpseRow(glimpse: Glimpse) {
  return {
    id: glimpse.id,
    creator_id: glimpse.creatorId,
    username: glimpse.username,
    display_name: glimpse.displayName,
    avatar_url: glimpse.avatarUrl,
    caption: glimpse.caption,
    video_url: glimpse.videoUrl,
    poster_url: glimpse.posterUrl,
    country: glimpse.country,
    created_at: glimpse.createdAt,
    link_kind: glimpse.link?.kind ?? null,
    link_story_slug: glimpse.link?.storySlug ?? null,
    link_itinerary_slug: glimpse.link?.itinerarySlug ?? null,
    link_spot_id: glimpse.link?.spotId ?? null,
    link_label: glimpse.link?.label ?? null,
    deleted_at: glimpse.deletedAt ?? null,
  };
}

function mapDealRow(deal: FlightDeal) {
  return {
    id: deal.id,
    origin_iata: deal.originIata,
    destination_iata: deal.destinationIata,
    destination_city: deal.destinationCity,
    destination_country: deal.destinationCountry,
    departure_date: deal.departureDate,
    return_date: deal.returnDate || null,
    price_inr: deal.priceInr,
    currency: deal.currency,
    affiliate_url: deal.affiliateUrl,
    affiliate_partner: deal.affiliatePartner,
    headline: deal.headline,
    subtitle: deal.subtitle,
    badge: deal.badge,
    story_creator_username: deal.storyCreatorUsername,
    story_slug: deal.storySlug,
    featured_itinerary_slug: deal.featuredItinerarySlug,
    featured_spot_ids: deal.featuredSpotIds,
    status: deal.status,
    valid_from: deal.validFrom,
    valid_until: deal.validUntil,
    priority: deal.priority,
    external_id: deal.externalId || null,
    created_at: deal.createdAt,
    updated_at: deal.updatedAt,
  };
}

function byPosition<T extends { position: number }>(items: T[]) {
  return [...items].sort((left, right) => left.position - right.position);
}
