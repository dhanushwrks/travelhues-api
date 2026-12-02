export type ListingKind = 'stay' | 'activity';

export type ListingStatus = 'draft' | 'published' | 'archived';

export type ListingEventType = 'impression' | 'click';

/**
 * A bookable stay or activity from the TravelHues affiliate account. Shown as
 * "similar / nearby" cards on creator spots; every booking tap goes through
 * `GET /r/listings/:id/book` so the click is counted and tagged with a sub id.
 */
export type Listing = {
  id: string;
  kind: ListingKind;
  title: string;
  /** Short line under the title, e.g. "Pool villa, 5 min from the old town". */
  summary: string;
  imageUrl: string;
  /** Booking site shown on the card, e.g. "Booking.com". */
  partnerName: string;
  city: string;
  /** ISO 3166-1 alpha-2, e.g. "TH". */
  country: string;
  lat: number;
  lng: number;
  /** Starting price in rupees; 0 when unknown. */
  priceInr: number;
  priceUnit: 'night' | 'person';
  /** 0 when unrated. */
  rating: number;
  reviewCount: number;
  tags: string[];
  affiliateUrl: string;
  /** Query parameter that carries our tracking id on the partner link. */
  subIdParam: string;
  status: ListingStatus;
  /** Higher is promoted within a close distance band. */
  priority: number;
  /** Stable key for seeded listings so restarts do not duplicate them. */
  externalId: string;
  createdAt: string;
  updatedAt: string;
};

export type ListingEvent = {
  id: string;
  listingId: string;
  profileId: string;
  eventType: ListingEventType;
  /** Spot the traveller was viewing, when known. */
  spotId: string;
  /** Where the card was shown, e.g. "spot_sheet" or "itinerary". */
  surface: string;
  createdAt: string;
};

/** Shape consumed by travelhues-app and travelhues-mapp. */
export type PublicListing = {
  id: string;
  kind: ListingKind;
  title: string;
  summary: string;
  imageUrl: string;
  partnerName: string;
  city: string;
  country: string;
  priceInr: number;
  priceUnit: 'night' | 'person';
  rating: number;
  reviewCount: number;
  tags: string[];
  /** Kilometres from the requested point, one decimal. */
  distanceKm: number;
  /** Relative path; prefix with the API base. */
  bookPath: string;
};

export type NearbyListings = {
  stays: PublicListing[];
  activities: PublicListing[];
};

export type ListingAnalyticsRow = {
  listingId: string;
  title: string;
  kind: ListingKind;
  impressions: number;
  clicks: number;
  /** Clicks divided by impressions, 0 to 1. */
  ctr: number;
};
