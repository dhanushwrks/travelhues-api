import { BadRequestException } from '@nestjs/common';
import type { Listing, ListingEventType, ListingKind, ListingStatus } from './listings.types.js';

const statuses: ListingStatus[] = ['draft', 'published', 'archived'];
const kinds: ListingKind[] = ['stay', 'activity'];

export function parseListingBody(body: unknown, partial: boolean): Partial<Listing> {
  const record = asRecord(body, 'Listing details are required');
  const patch: Partial<Listing> = {};

  if (!partial || 'kind' in record) {
    if (typeof record.kind !== 'string' || !kinds.includes(record.kind as ListingKind)) {
      throw new BadRequestException('Kind must be stay or activity');
    }
    patch.kind = record.kind as ListingKind;
  }
  if (!partial || 'title' in record) patch.title = requiredText(record.title, 'Title', 120);
  if (!partial || 'summary' in record) patch.summary = optionalText(record.summary, 'Summary', 200);
  if (!partial || 'imageUrl' in record) patch.imageUrl = optionalUrl(record.imageUrl, 'Image');
  if (!partial || 'partnerName' in record) {
    patch.partnerName = optionalText(record.partnerName, 'Partner', 60) || 'Partner';
  }
  if (!partial || 'city' in record) patch.city = optionalText(record.city, 'City', 80);
  if (!partial || 'country' in record) {
    const country = optionalText(record.country, 'Country', 2).toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country)) {
      throw new BadRequestException('Country must be a 2-letter code');
    }
    patch.country = country;
  }
  if (!partial || 'lat' in record) patch.lat = coordinate(record.lat, 'Latitude', 90);
  if (!partial || 'lng' in record) patch.lng = coordinate(record.lng, 'Longitude', 180);
  if (!partial || 'priceInr' in record) {
    patch.priceInr = wholeNumber(record.priceInr ?? 0, 'Price', 0, 10_000_000);
  }
  if (!partial || 'priceUnit' in record) {
    const unit = record.priceUnit ?? 'night';
    if (unit !== 'night' && unit !== 'person') {
      throw new BadRequestException('Price unit must be night or person');
    }
    patch.priceUnit = unit;
  }
  if (!partial || 'rating' in record) {
    const rating = record.rating ?? 0;
    if (typeof rating !== 'number' || !(rating >= 0 && rating <= 5)) {
      throw new BadRequestException('Rating must be between 0 and 5');
    }
    patch.rating = Math.round(rating * 10) / 10;
  }
  if (!partial || 'reviewCount' in record) {
    patch.reviewCount = wholeNumber(record.reviewCount ?? 0, 'Review count', 0, 10_000_000);
  }
  if (!partial || 'tags' in record) patch.tags = tagList(record.tags);
  if (!partial || 'affiliateUrl' in record) {
    patch.affiliateUrl = webUrl(requiredText(record.affiliateUrl, 'Affiliate link', 2000), 'Affiliate link');
  }
  if (!partial || 'subIdParam' in record) {
    const param = optionalText(record.subIdParam, 'Tracking parameter', 30) || 'sub_id';
    if (!/^[A-Za-z0-9_]+$/.test(param)) {
      throw new BadRequestException('Tracking parameter may only use letters, numbers and _');
    }
    patch.subIdParam = param;
  }
  if (!partial || 'status' in record) {
    const status = record.status ?? 'draft';
    if (typeof status !== 'string' || !statuses.includes(status as ListingStatus)) {
      throw new BadRequestException('Status must be draft, published, or archived');
    }
    patch.status = status as ListingStatus;
  }
  if (!partial || 'priority' in record) {
    patch.priority = wholeNumber(record.priority ?? 0, 'Priority', -1000, 1000);
  }
  return patch;
}

export type NearbyQuery = {
  lat: number;
  lng: number;
  tags: string[];
  radiusKm: number;
  limit: number;
};

export function parseNearbyQuery(query: Record<string, string | undefined>): NearbyQuery {
  const lat = Number(query.lat);
  const lng = Number(query.lng);
  if (!query.lat || !query.lng || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new BadRequestException('lat and lng are required');
  }
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new BadRequestException('lat or lng is out of range');
  }
  const radius = Number(query.radiusKm);
  const limit = Number(query.limit);
  return {
    lat,
    lng,
    tags: (query.tags ?? '')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 12),
    radiusKm: Number.isFinite(radius) && radius > 0 ? Math.min(radius, 100) : 40,
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(Math.round(limit), 12) : 6,
  };
}

export function parseEventBody(body: unknown) {
  const record = asRecord(body, 'Event details are required');
  const type = record.type;
  if (type !== 'impression' && type !== 'click') {
    throw new BadRequestException('Event type must be impression or click');
  }
  const ids = Array.isArray(record.listingIds) ? record.listingIds : [];
  const listingIds = ids.filter((id): id is string => typeof id === 'string').slice(0, 24);
  if (!listingIds.length) throw new BadRequestException('listingIds are required');
  return {
    type: type as ListingEventType,
    listingIds,
    spotId: shortText(record.spotId, 80),
    surface: shortText(record.surface, 40),
  };
}

export function shortText(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function asRecord(body: unknown, message: string) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(message);
  }
  return body as Record<string, unknown>;
}

function requiredText(value: unknown, label: string, max: number) {
  const text = optionalText(value, label, max);
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function optionalText(value: unknown, label: string, max: number) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw new BadRequestException(`${label} must be text`);
  const text = value.trim();
  if (text.length > max) throw new BadRequestException(`${label} must be ${max} characters or fewer`);
  return text;
}

function optionalUrl(value: unknown, label: string) {
  const text = optionalText(value, label, 2000);
  if (!text) return '';
  return text.startsWith('/') ? text : webUrl(text, label);
}

function webUrl(text: string, label: string) {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new BadRequestException(`${label} must be a full web address`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new BadRequestException(`${label} must be http or https`);
  }
  return url.toString();
}

function coordinate(value: unknown, label: string, max: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > max) {
    throw new BadRequestException(`${label} must be a number between -${max} and ${max}`);
  }
  return value;
}

function wholeNumber(value: unknown, label: string, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new BadRequestException(`${label} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function tagList(value: unknown) {
  if (value == null || value === '') return [];
  if (!Array.isArray(value)) throw new BadRequestException('Tags must be a list');
  const tags = value.map((tag) => (typeof tag === 'string' ? tag.trim() : ''));
  return [...new Set(tags.filter(Boolean))].slice(0, 12).map((tag) => tag.slice(0, 30));
}
