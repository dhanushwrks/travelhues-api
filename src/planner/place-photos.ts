import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PlacesSearch, confidentMatch, officialName, plainLetters } from '../reels/places-search.js';
import type { PlaceMatch } from '../reels/reels.types.js';
import { codeOf } from './entry-rules.js';
import { toGooglePlace, type GooglePlace, type PlaceAsk } from './place-details.js';

export type PlacePhoto = GooglePlace['photos'][number];

/** Words that name no place: a picture for "Lunch" or "Free morning" would be of anywhere. */
const anywhere = new Set(
  'a an at in on of the to and or for from by with our your my free time day days half full morning afternoon evening night sunrise sunset early late lunch dinner breakfast brunch coffee snack meal drinks food rest relax pool hotel stay check checkin out arrive arrival depart leave return home back walk stroll wander explore visit see shopping shop trip tour tours class show ticket tickets local old town city centre center beach near nearby'.split(' '),
);

/** The name as it is, then without how one goes there: "Hong islands by speedboat" is "Hong islands". */
export function photoNames(said: string): string[] {
  const names = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.length > 2 && !anywhere.has(word));
  const plain = said
    .replace(/\s*\(.*?\)/g, '')
    .replace(/^(visit|see|explore|walk (?:around|through|in)|stroll (?:around|through)|(?:lunch|dinner|breakfast|coffee|drinks|sunset|sunrise) (?:at|in|from|over))\s+/i, '')
    .split(/\s+(?:by|with|and|then|from)\s+|\s*[,&+:]\s*/i)[0]
    .replace(/(?:\s+(?:early|late|half|full|day|morning|afternoon|evening|night|sunset|sunrise|trip|tour|visit|walk|cruise|class|show|tickets?))+$/i, '')
    .trim();
  return [...new Set([officialName(said.trim()), officialName(plain)])].filter(names);
}

/**
 * A confident match, also when Google says it shorter: "Hong Island" for "Hong
 * islands", "Thipsamai" for "Thipsamai Pad Thai". Never just the town.
 */
export function samePlace(said: string, match: PlaceMatch, country: string, ask: Pick<PlaceAsk, 'place' | 'destination'>) {
  const words = (text: string) => plainLetters(text).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));
  const plain = (name: string) => words(name).join(' ');
  if (confidentMatch(plain(said), { ...match, name: plain(match.name) }, country)) return true;
  if (country && match.country && match.country !== country) return false;
  const ours = new Set(words(said));
  const town = new Set(words(`${ask.place} ${ask.destination}`));
  const theirs = words(match.name);
  return theirs.every((word) => ours.has(word)) && theirs.some((word) => word.length > 3 && !town.has(word) && !anywhere.has(word));
}

/** Google has no picture for these cities themselves: a sight there stands in. */
const sightFor: Record<string, string> = {
  'beijing|china': 'Forbidden City',
  'shanghai|china': 'The Bund',
  "xi'an|china": 'Giant Wild Goose Pagoda',
  'kazbegi|georgia': 'Gergeti Trinity Church',
};

const hours12 = 12 * 60 * 60 * 1000;

/**
 * One picture of a place for a card, with who took it. The picture is read again
 * every 12 hours: Google only lets us keep the place id, and its photo names stop
 * working. Asking for photos alone costs nothing, a search does, so the id found
 * for a name is kept in a file next to `STORE_PATH`.
 */
@Injectable()
export class PlacePhotos {
  private readonly logger = new Logger(PlacePhotos.name);
  private readonly photos = new Map<string, { at: number; photo: PlacePhoto | null }>();
  private ids: Record<string, string> = {};
  private readonly missing = new Set<string>();
  private loaded: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly google: PlacesSearch) {}

  async of(ask: PlaceAsk): Promise<PlacePhoto | null> {
    const photo = await this.find(ask);
    const sight = photo ? undefined : sightFor[`${ask.name}|${ask.destination}`.toLowerCase()];
    return sight ? this.find({ ...ask, placeId: '', name: sight, place: ask.name }) : photo;
  }

  private async find(ask: PlaceAsk): Promise<PlacePhoto | null> {
    if (!process.env.GOOGLE_MAPS_SERVER_KEY) return null;
    try {
      const id = ask.placeId || (await this.idOf(ask));
      if (!id) return null;
      const hit = this.photos.get(id);
      if (hit && Date.now() - hit.at < hours12) return hit.photo;
      const photo = toGooglePlace(await this.google.details(id, 'photos')).photos[0] ?? null;
      if (this.photos.size > 5000) this.photos.clear();
      this.photos.set(id, { at: Date.now(), photo });
      return photo;
    } catch (error) {
      this.logger.warn(`No photo from Google: ${(error as Error).message}`);
      return null;
    }
  }

  private async idOf(ask: PlaceAsk) {
    await (this.loaded ??= this.load());
    const key = `${ask.name}|${ask.place}|${ask.destination}`.toLowerCase();
    if (this.ids[key]) return this.ids[key];
    if (this.missing.has(key)) return '';
    const country = codeOf(ask.destination);
    for (const name of photoNames(ask.name)) {
      const [match] = await this.google.search([name, ask.place || ask.destination].filter(Boolean).join(', '), country, null, 1);
      if (!match || !samePlace(name, match, country, ask)) continue;
      this.ids[key] = match.googlePlaceId;
      this.save();
      return match.googlePlaceId;
    }
    if (this.missing.size > 5000) this.missing.clear();
    this.missing.add(key);
    return '';
  }

  private path() {
    return join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'photo-places.json');
  }

  private async load() {
    this.ids = await readFile(this.path(), 'utf8').then((text) => JSON.parse(text) as Record<string, string>).catch(() => ({}));
  }

  private save() {
    this.saving = this.saving
      .then(async () => {
        const path = this.path();
        await mkdir(dirname(path), { recursive: true });
        await writeFile(`${path}.tmp`, JSON.stringify(this.ids));
        await rename(`${path}.tmp`, path);
      })
      .catch((error: Error) => this.logger.warn(`Could not keep place ids: ${error.message}`));
  }
}
