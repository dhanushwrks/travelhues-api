import { BadRequestException } from '@nestjs/common';

export function obj(value: unknown, label = 'Details'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`${label} are required`);
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown, label: string, max: number, options: { required?: boolean } = {}) {
  if (value === undefined || value === null) {
    if (options.required) throw new BadRequestException(`${label} is required`);
    return '';
  }
  if (typeof value !== 'string') throw new BadRequestException(`${label} must be text`);
  const trimmed = value.trim();
  if (options.required && !trimmed) throw new BadRequestException(`${label} is required`);
  if (trimmed.length > max) throw new BadRequestException(`${label} is too long (${max} characters at most)`);
  return trimmed;
}

export function int(value: unknown, label: string, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new BadRequestException(`${label} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

export function optionalInt(value: unknown, label: string, min: number, max: number) {
  if (value === undefined || value === null) return null;
  return int(value, label, min, max);
}

/** Rupees in, paise out. Accepts up to two decimals. */
export function rupees(value: unknown, label: string, max = 10_00_000) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    throw new BadRequestException(`${label} must be between ₹0 and ₹${max.toLocaleString('en-IN')}`);
  }
  const paise = Math.round(value * 100);
  if (Math.abs(paise - value * 100) > 0.001) throw new BadRequestException(`${label} can have at most 2 decimals`);
  return paise;
}

export function bool(value: unknown, label: string) {
  if (typeof value !== 'boolean') throw new BadRequestException(`${label} must be true or false`);
  return value;
}

export function iso(value: unknown, label: string) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new BadRequestException(`${label} must be a date and time`);
  }
  return new Date(value).toISOString();
}

export function oneOf<T extends string>(value: unknown, options: readonly T[], label: string): T {
  if (typeof value !== 'string' || !options.includes(value as T)) {
    throw new BadRequestException(`${label} must be one of: ${options.join(', ')}`);
  }
  return value as T;
}

export function hhmm(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new BadRequestException(`${label} must look like 19:00`);
  }
  return value;
}

export function timezone(value: unknown) {
  const zone = text(value, 'Timezone', 64, { required: true });
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    throw new BadRequestException('Timezone is not recognised');
  }
  return zone;
}

export function webUrl(value: unknown, label: string) {
  const raw = text(value, label, 1000, { required: true });
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException(`${label} must be a full web address`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new BadRequestException(`${label} must be a full web address`);
  }
  return url;
}

/** Minutes since midnight for "HH:MM". */
export function minutesOf(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Wall-clock parts of an instant in a timezone. */
export function zonedParts(instant: Date, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    weekday: get('weekday').toLowerCase().slice(0, 3),
  };
}

/** The instant when the wall clock in `zone` reads the given date and minute of day. */
export function zonedToUtc(year: number, month: number, day: number, minuteOfDay: number, zone: string) {
  const guess = Date.UTC(year, month - 1, day, Math.floor(minuteOfDay / 60), minuteOfDay % 60);
  let instant = guess;
  for (let i = 0; i < 2; i++) {
    const seen = zonedParts(new Date(instant), zone);
    const seenAsUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    instant += guess - seenAsUtc;
  }
  return new Date(instant);
}
