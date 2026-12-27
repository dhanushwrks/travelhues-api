import { Injectable, NotFoundException } from '@nestjs/common';
import { CreatorsService } from '../commerce/creators.service.js';
import { paymentsOpen } from '../commerce/payments.js';
import { TripReviews } from '../planner/trip-reviews.js';
import { StoreService } from '../store/store.service.js';
import { TripAccessService } from '../trips/trip-access.service.js';
import type { PublicSettings } from '../store/store.types.js';
import type { CreatorProfile, ItineraryDetail, Story } from './content.types.js';
import {
  entitlementSet,
  isPersonalTrip,
  personalAccounts,
  publicStory,
  quietAccounts,
  storyIsPublic,
} from './public-story.js';
import { searchCatalog, type SearchPage } from './search.js';
import { listCreatorsCatalog, type CreatorsPage } from './creators-list.js';
import { highlightForStory } from './story-highlight.js';

type Viewer = { id: string; username: string };

@Injectable()
export class ContentService {
  constructor(
    private readonly store: StoreService,
    private readonly trips: TripAccessService,
    private readonly reviews: TripReviews,
    private readonly commerce: CreatorsService,
  ) {}

  getPublicSettings(): PublicSettings {
    const settings = this.store.getSettings();
    return {
      app: settings.app,
      contentPublished: settings.api.contentPublished,
    };
  }

  getStories(viewerId?: string): Story[] {
    return this.publishedStories(viewerId);
  }

  getStory(slug: string, viewer?: Viewer): Story {
    const story =
      this.publishedStories(viewer?.id).find((item) => item.slug === slug) ??
      this.tripForMember(slug, viewer);
    if (!story) {
      throw new NotFoundException(`Story ${slug} was not found`);
    }
    const highlight = highlightForStory(this.store.getGlimpses(), slug);
    return { ...story, ...highlight };
  }

  getItinerary(storySlug: string, itinerarySlug: string, viewer?: Viewer): ItineraryDetail {
    const story = this.getStory(storySlug, viewer);
    const itinerary = story.itineraries.find((item) => item.slug === itinerarySlug);
    if (!itinerary) {
      throw new NotFoundException(`Itinerary ${itinerarySlug} was not found on ${storySlug}`);
    }
    return { story, itinerary };
  }

  /** A personal trip is private, but the owner and the friends on it can open it. */
  private tripForMember(slug: string, viewer?: Viewer): Story | undefined {
    if (!viewer) return undefined;
    const story = this.store.getStories().find((item) => item.slug === slug && !item.deletedAt);
    if (!story || !this.trips.roleFor(story, viewer)) return undefined;
    return publicStory(story, { viewerId: story.ownerId });
  }

  getCreator(username: string, viewerId?: string): CreatorProfile {
    const owned = this.publishedStories(viewerId).filter(
      (item) => item.creator.username === username,
    );
    const story = owned[0];
    if (!story) {
      throw new NotFoundException(`Creator ${username} was not found`);
    }
    return { creator: story.creator, stories: owned };
  }

  search(query: {
    q?: string;
    kind?: string;
    country?: string;
    spot?: string;
    sort?: string;
    page?: string;
    limit?: string;
  }): SearchPage {
    const settings = this.store.getSettings();
    return searchCatalog(
      query,
      this.publishedStories(),
      this.store.getProfiles(),
      settings.app.enabledCountries ?? [],
      this.likeCounts(),
    );
  }

  listCreators(query: {
    q?: string;
    country?: string;
    page?: string;
    limit?: string;
    ask?: string;
  }): CreatorsPage {
    return listCreatorsCatalog(
      query,
      this.publishedStories(),
      this.store.getProfiles(),
      this.likeCounts(),
      this.reviews.creators(),
      { paymentsOpen: paymentsOpen(), dmOf: (id) => this.commerce.bookable(id).find((row) => row.kind === 'dm') ?? null },
    );
  }

  /** Creator itineraries for a destination: owned first, then an exact match, then nearby. */
  itinerariesByDestination(
    viewerId: string,
    query: { name?: string; country?: string; lat?: string; lng?: string },
  ) {
    const name = (query.name ?? '').trim().toLowerCase();
    if (!name) return [];
    const country = (query.country ?? '').trim().toUpperCase();
    const lat = Number(query.lat);
    const lng = Number(query.lng);
    const hasPoint = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) + Math.abs(lng) > 0;
    const owned = new Set(
      this.store
        .getPurchases()
        .filter((item) => item.buyerId === viewerId && item.kind === 'itinerary')
        .map((item) => `${item.storySlug}:${item.itemId}`),
    );
    const popularity = new Map<string, number>();
    for (const item of this.store.getPurchases()) {
      if (item.kind !== 'itinerary') continue;
      const key = `${item.storySlug}:${item.itemId}`;
      popularity.set(key, (popularity.get(key) ?? 0) + 1);
    }
    const rows: DestinationItinerary[] = [];
    for (const story of this.publishedStories(viewerId)) {
      if (country && story.destination.country.toUpperCase() !== country) continue;
      const sameName = story.destination.name.trim().toLowerCase() === name;
      const km = hasPoint
        ? distanceKm(lat, lng, story.destination.lat, story.destination.lng)
        : Number.POSITIVE_INFINITY;
      const match = sameName ? 'exact' : km <= 50 ? 'nearby' : '';
      if (!match) continue;
      for (const plan of story.itineraries) {
        if (plan.archived || plan.deletedAt) continue;
        const key = `${story.slug}:${plan.slug}`;
        rows.push({
          storySlug: story.slug,
          itinerarySlug: plan.slug,
          title: plan.title,
          summary: plan.summary,
          coverUrl: plan.coverUrl || story.coverUrl,
          dayCount: plan.days.length,
          priceInr: plan.priceInr ?? 99,
          purchaseOnly: Boolean(plan.purchaseOnly),
          free: !plan.purchaseOnly,
          owned: owned.has(key),
          creatorName: story.creator.displayName,
          creatorUsername: story.creator.username,
          destinationName: story.destination.name,
          distanceKm: Number.isFinite(km) ? Math.round(km) : null,
          match,
          uses: popularity.get(key) ?? 0,
        });
      }
    }
    rows.sort((a, b) => {
      if (a.owned !== b.owned) return a.owned ? -1 : 1;
      if (a.match !== b.match) return a.match === 'exact' ? -1 : 1;
      if (a.uses !== b.uses) return b.uses - a.uses;
      return a.title.localeCompare(b.title);
    });
    return rows.slice(0, 30);
  }

  listDestinations(query: { country?: string; limit?: string }): Story[] {
    const country = (query.country ?? '').trim();
    const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit ?? '10', 10) || 10));
    const likes = this.storyLikeTotals();
    return this.publishedStories()
      .filter((story) => story.itineraries.some((plan) => !plan.archived))
      .filter((story) => matchesDestinationCountry(story.destination.country, country))
      .sort((left, right) => {
        const likeDelta = (likes.get(right.slug) ?? 0) - (likes.get(left.slug) ?? 0);
        if (likeDelta !== 0) return likeDelta;
        return left.title.localeCompare(right.title);
      })
      .slice(0, limit);
  }

  private storyLikeTotals() {
    const totals = new Map<string, number>();
    for (const mark of this.store.getMarks()) {
      if (mark.action !== 'like') continue;
      if (!mark.storySlug) continue;
      totals.set(mark.storySlug, (totals.get(mark.storySlug) ?? 0) + 1);
    }
    return totals;
  }

  private likeCounts() {
    const totals = new Map<string, number>();
    for (const mark of this.store.getMarks()) {
      if (mark.action !== 'like') continue;
      const key =
        mark.kind === 'spot'
          ? `spot:${mark.storySlug}:${mark.spotId}`
          : `itinerary:${mark.storySlug}:${mark.itinerarySlug}`;
      totals.set(key, (totals.get(key) ?? 0) + 1);
    }
    return [...totals.entries()].map(([key, likes]) => ({ key, likes }));
  }

  private publishedStories(viewerId?: string) {
    if (!this.store.getSettings().api.contentPublished) return [];
    const profiles = this.store.getProfiles();
    const quiet = quietAccounts(profiles);
    const personal = personalAccounts(profiles);
    const byUsername = new Map(
      profiles
        .filter((profile) => profile.username)
        .map((profile) => [profile.username, profile] as const),
    );
    const byOwner = new Map(
      profiles.filter((profile) => profile.id).map((profile) => [profile.id, profile] as const),
    );
    const entitlements = viewerId
      ? entitlementSet(
          this.store
            .getPurchases()
            .filter((item) => item.buyerId === viewerId)
            .map((item) => ({
              storySlug: item.storySlug,
              kind: item.kind,
              itemId: item.itemId,
            })),
        )
      : new Set<string>();
    return this.store
      .getStories()
      .filter((story) => storyIsPublic(story, quiet) && !isPersonalTrip(story, personal))
      .map((story) =>
        publicStory(
          withLiveCreator(
            story,
            byOwner.get(story.ownerId ?? '') ?? byUsername.get(story.creator.username),
          ),
          { viewerId, entitlements },
        ),
      );
  }
}

function withLiveCreator(
  story: Story,
  profile: { username: string; displayName: string; bio: string; avatarUrl: string } | undefined,
): Story {
  if (!profile) return story;
  return {
    ...story,
    creator: {
      username: profile.username || story.creator.username,
      displayName: profile.displayName || story.creator.displayName,
      bio: profile.bio || story.creator.bio,
      avatarUrl: profile.avatarUrl,
    },
  };
}

type DestinationItinerary = {
  storySlug: string;
  itinerarySlug: string;
  title: string;
  summary: string;
  coverUrl: string;
  dayCount: number;
  priceInr: number;
  purchaseOnly: boolean;
  free: boolean;
  owned: boolean;
  creatorName: string;
  creatorUsername: string;
  destinationName: string;
  distanceKm: number | null;
  match: 'exact' | 'nearby';
  uses: number;
};

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const radius = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

function matchesDestinationCountry(stored: string, selected: string) {
  if (!selected) return true;
  const code = selected.toUpperCase();
  const value = stored.trim();
  return value.toUpperCase() === code || value.toLowerCase() === selected.toLowerCase();
}
