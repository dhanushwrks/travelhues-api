import { BadRequestException } from '@nestjs/common';
import type { CommuteMode } from '../content/content.types.js';

export type LatLng = { lat: number; lng: number };

/** Origin, destination and the 25 stops Google allows between them. */
export const MAX_ROUTE_POINTS = 27;

const travelModes: Record<Exclude<CommuteMode, 'flight'>, string> = {
  walk: 'WALK',
  cycle: 'BICYCLE',
  cab: 'DRIVE',
  self_drive: 'DRIVE',
  public: 'TRANSIT',
};

export function parseSearch(input: unknown, countries: unknown) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (text.length < 2 || text.length > 120) {
    throw new BadRequestException('Type between 2 and 120 characters');
  }
  const codes = (typeof countries === 'string' ? countries.split(',') : [])
    .map((code) => code.trim().toUpperCase())
    .filter((code) => /^[A-Z]{2}$/.test(code))
    .slice(0, 15);
  return { text, codes };
}

export function parsePlaceId(value: string) {
  if (!/^[A-Za-z0-9_-]{5,300}$/.test(value)) {
    throw new BadRequestException('That place id is not valid');
  }
  return value;
}

export function parseRoute(body: unknown) {
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const mode = record.mode ?? 'self_drive';
  if (typeof mode !== 'string' || !Object.hasOwn(travelModes, mode)) {
    throw new BadRequestException('Choose walk, cycle, cab, public or self_drive');
  }
  const points = Array.isArray(record.points) ? record.points : [];
  if (points.length < 2 || points.length > MAX_ROUTE_POINTS) {
    throw new BadRequestException(`A route needs 2 to ${MAX_ROUTE_POINTS} points`);
  }
  const travelMode = travelModes[mode as keyof typeof travelModes];
  if (travelMode === 'TRANSIT' && points.length > 2) {
    throw new BadRequestException('Public transport routes go between two points');
  }
  return { travelMode, points: points.map(parsePoint) };
}

function parsePoint(value: unknown): LatLng {
  const { lat, lng } = (value ?? {}) as Record<string, unknown>;
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !(Math.abs(lat) <= 90) ||
    !(Math.abs(lng) <= 180)
  ) {
    throw new BadRequestException('Each point needs a lat and lng');
  }
  return { lat, lng };
}
