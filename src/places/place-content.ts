import { Injectable } from '@nestjs/common';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Climate, Ease, GuideSource, TransportMode } from '../month-guides/month-guides.types.js';

/**
 * Guides researched by hand and kept in `content/`, one file a place or
 * country. `scripts/check-place-guides.mjs` holds the rules they follow.
 * `source` is an address that is also in `sources`, with its name.
 */
export type Line = { title: string; text: string; source: string };
export type Way = Line & { mode: TransportMode; when: string };
export type Area = { name: string; text: string; goodFor: string; source: string };
export type Dish = { name: string; text: string; veg: boolean; source: string };
type Days = { from: number; to: number; text: string; source: string };

export type CountryFile = {
  id: string;
  land: string;
  checkedOn: string;
  tagline: string;
  intro: string;
  days: Days;
  /** Countries only. Months 1 to 12. */
  best?: { months: number[]; text: string; source: string };
  areas: Area[];
  food: Dish[];
  around: Way[];
  know: Line[];
  tips: Line[];
  sources: GuideSource[];
};

export type PlaceFile = CountryFile & {
  place: string;
  /** `lat` and `lng` come from `scripts/pin-place-guides.mjs`. */
  sights: { name: string; text: string; area: string; wiki: string; ahead: boolean; source: string; lat?: number; lng?: number; pin?: boolean }[];
  eatAt: { name: string; text: string; source: string; lat?: number; lng?: number; pin?: boolean }[];
  activities: { name: string; text: string; takes: string; ahead: boolean; links: { partner: 'GetYourGuide' | 'Viator'; url: string }[]; source: string }[];
  arriving: Way[];
  ease: { level: Ease; text: string; source: string };
  scams: Line[];
  safety: Line[];
  /** By month, 1 to 12. */
  months: Record<string, { why: Line[]; festivals: (Line & { when: string })[] }>;
};

/** A picture from Wikimedia Commons that may be shown with the name of who made it. */
export type FreePhoto = { url: string; by: string; licence: string; page: string };

/**
 * A state or union territory of India. Every line names the Wikipedia article
 * it was checked against; the words are ours.
 */
type Fact = { title: string; text: string; wiki: string; photo?: FreePhoto };
export type StateFile = {
  id: string;
  name: string;
  region: 'North' | 'West' | 'Central' | 'South' | 'East' | 'Northeast' | 'Islands';
  capital: string;
  languages: string;
  /** "Kathakali, houseboats and Onam". */
  culture: string;
  tagline: string;
  intro: string;
  checkedOn: string;
  wiki: string;
  /** Of its base town, for the weather and the distance. */
  lat: number;
  lng: number;
  /** Months 1 to 12 when people go. */
  best: number[];
  climate: Climate;
  photo?: FreePhoto;
  /** Only from the state's own site. */
  permit?: { title: string; text: string; source: GuideSource };
  sights: { type: 'Heritage' | 'Nature' | 'Town'; name: string; area: string; text: string; wiki: string; lat?: number; lng?: number; photo?: FreePhoto }[];
  food: { name: string; veg: boolean; text: string; wiki: string; photo?: FreePhoto }[];
  /** `months` is empty when the date moves through the year. */
  festivals: (Fact & { when: string; months: number[] })[];
  history: (Fact & { when: string })[];
  arts: Fact[];
};

export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** From `src` and from `dist` alike. */
const root = join(import.meta.dirname, '../../content');

function files<T extends { id: string }>(folder: string): Map<string, T> {
  const dir = join(root, folder);
  if (!existsSync(dir)) return new Map();
  const rows = readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as T);
  return new Map(rows.map((row) => [row.id, row]));
}

const one = <T>(name: string): Record<string, T> => {
  const path = join(root, name);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, T>) : {};
};

@Injectable()
export class PlaceContent {
  readonly places = files<PlaceFile>('places');
  readonly countries = files<CountryFile>('countries');
  readonly states = files<StateFile>('states');
  /** The places chosen for a month ("2027-01"), best first. */
  readonly months = one<string[]>('months.json');
  /** Usual weather of every place we know, by the slug of its name. */
  readonly climate = one<Climate>('climate.json');
  /** A free photo of a dish, by its name as the pages write it. */
  readonly dishes = one<FreePhoto>('dishes.json');
}

/** Puts the name of the page back next to its address. */
export function named(file: { sources: GuideSource[] }) {
  const byUrl = new Map(file.sources.map((row) => [row.url, row]));
  return <T extends { source: string }>(row: T): Omit<T, 'source'> & { source: GuideSource } => ({ ...row, source: byUrl.get(row.source) ?? { label: new URL(row.source).host, url: row.source } });
}
