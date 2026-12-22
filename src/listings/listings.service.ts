import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.user.js';
import { isSampleLink } from '../partners/partner-links.js';
import { StoreService } from '../store/store.service.js';
import { rankNearby } from './listings.geo.js';
import { parseEventBody, parseListingBody, shortText, type NearbyQuery } from './listings.parse.js';
import type {
  Listing,
  ListingAnalyticsRow,
  NearbyListings,
  PublicListing,
} from './listings.types.js';

@Injectable()
export class ListingsService {
  constructor(private readonly store: StoreService) {}

  nearby(query: NearbyQuery): NearbyListings {
    const published = this.store.getListings().filter((item) => item.status === 'published' && !isSampleLink(item.affiliateUrl));
    const origin = { lat: query.lat, lng: query.lng, tags: query.tags };
    const pick = (kind: Listing['kind']) =>
      rankNearby(
        published.filter((item) => item.kind === kind),
        origin,
        query.radiusKm,
        query.limit,
      ).map(({ listing, distanceKm }) => present(listing, distanceKm));
    return { stays: pick('stay'), activities: pick('activity') };
  }

  async recordEvents(user: AuthUser | undefined, body: unknown) {
    const input = parseEventBody(body);
    const known = new Set(this.store.getListings().map((item) => item.id));
    const now = new Date().toISOString();
    await this.store.recordListingEvents(
      input.listingIds
        .filter((id) => known.has(id))
        .map((listingId) => ({
          id: randomUUID(),
          listingId,
          profileId: user?.id ?? '',
          eventType: input.type,
          spotId: input.spotId,
          surface: input.surface,
          createdAt: now,
        })),
    );
    return { ok: true };
  }

  /** Logs the click and returns the partner link tagged with the click's own number, never the traveler's id. */
  bookRedirect(id: string, user: AuthUser | undefined, spotId?: string, surface?: string) {
    const listing = this.store.getListings().find((item) => item.id === id);
    if (!listing || listing.status === 'archived' || isSampleLink(listing.affiliateUrl)) {
      throw new NotFoundException('That listing was not found');
    }
    const clickId = randomUUID();
    void this.store
      .recordListingEvents([
        {
          id: clickId,
          listingId: id,
          profileId: user?.id ?? '',
          eventType: 'click',
          spotId: shortText(spotId, 80),
          surface: shortText(surface, 40) || 'unknown',
          createdAt: new Date().toISOString(),
        },
      ])
      .catch(() => undefined);
    return withSubId(listing, clickId);
  }

  adminList(query: { kind?: string; status?: string }) {
    return this.store
      .getListings()
      .filter((item) => !query.kind || item.kind === query.kind)
      .filter((item) => !query.status || item.status === query.status)
      .sort(
        (left, right) =>
          right.priority - left.priority || right.updatedAt.localeCompare(left.updatedAt),
      );
  }

  async adminCreate(body: unknown): Promise<Listing> {
    const input = parseListingBody(body, false);
    const now = new Date().toISOString();
    const listing: Listing = {
      id: randomUUID(),
      kind: input.kind!,
      title: input.title!,
      summary: input.summary ?? '',
      imageUrl: input.imageUrl ?? '',
      partnerName: input.partnerName ?? 'Partner',
      city: input.city ?? '',
      country: input.country ?? '',
      lat: input.lat!,
      lng: input.lng!,
      priceInr: input.priceInr ?? 0,
      priceUnit: input.priceUnit ?? 'night',
      rating: input.rating ?? 0,
      reviewCount: input.reviewCount ?? 0,
      tags: input.tags ?? [],
      affiliateUrl: input.affiliateUrl!,
      subIdParam: input.subIdParam ?? 'sub_id',
      status: input.status ?? 'draft',
      priority: input.priority ?? 0,
      externalId: '',
      createdAt: now,
      updatedAt: now,
    };
    return this.store.upsertListing(listing);
  }

  async adminUpdate(id: string, body: unknown): Promise<Listing> {
    const next: Listing = {
      ...this.require(id),
      ...parseListingBody(body, true),
      updatedAt: new Date().toISOString(),
    };
    return this.store.upsertListing(next);
  }

  async adminArchive(id: string): Promise<Listing> {
    return this.store.upsertListing({
      ...this.require(id),
      status: 'archived',
      updatedAt: new Date().toISOString(),
    });
  }

  async analytics(): Promise<{
    impressions: number;
    clicks: number;
    ctr: number;
    listings: ListingAnalyticsRow[];
  }> {
    const counts = await this.store.getListingEventCounts();
    const listings = this.store
      .getListings()
      .map((item) => {
        const row = counts.get(item.id) ?? { impressions: 0, clicks: 0 };
        return {
          listingId: item.id,
          title: item.title,
          kind: item.kind,
          impressions: row.impressions,
          clicks: row.clicks,
          ctr: row.impressions ? row.clicks / row.impressions : 0,
        };
      })
      .sort((left, right) => right.clicks - left.clicks || right.impressions - left.impressions);
    const impressions = listings.reduce((sum, row) => sum + row.impressions, 0);
    const clicks = listings.reduce((sum, row) => sum + row.clicks, 0);
    return { impressions, clicks, ctr: impressions ? clicks / impressions : 0, listings };
  }

  private require(id: string) {
    const listing = this.store.getListings().find((item) => item.id === id);
    if (!listing) throw new NotFoundException('That listing was not found');
    return listing;
  }
}

export function withSubId(listing: Pick<Listing, 'affiliateUrl' | 'subIdParam'>, clickId: string) {
  const url = new URL(listing.affiliateUrl);
  url.searchParams.set(listing.subIdParam || 'sub_id', `th_l_${clickId.replaceAll('-', '')}`);
  return url.toString();
}

function present(listing: Listing, distanceKm: number): PublicListing {
  return {
    id: listing.id,
    kind: listing.kind,
    title: listing.title,
    summary: listing.summary,
    imageUrl: listing.imageUrl,
    partnerName: listing.partnerName,
    city: listing.city,
    country: listing.country,
    priceInr: listing.priceInr,
    priceUnit: listing.priceUnit,
    rating: listing.rating,
    reviewCount: listing.reviewCount,
    tags: listing.tags,
    distanceKm: Math.round(distanceKm * 10) / 10,
    bookPath: `/r/listings/${listing.id}/book`,
  };
}
