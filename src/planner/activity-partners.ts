import { guidePlace, partnerLink, type PartnerLink } from '../partners/partner-links.js';
import { priceCardFor } from '../partners/price-card.js';
import type { ItemKind } from './planner.types.js';

/** Where to book an activity: Klook, GetYourGuide and Viator, searched for this activity in this place. */

/** Our own suggestions, in the words that find them. */
const searches: Record<string, string> = {
  'floating market morning trip': 'Bangkok floating market',
  'ethical elephant sanctuary half day': 'Chiang Mai elephant sanctuary',
  'pai canyon and hot springs loop': 'Pai day tour',
  'ruins by bicycle': 'Ayutthaya bicycle',
  'hong islands by speedboat': 'Krabi Hong islands speedboat',
  'phang nga bay by longtail': 'Phang Nga Bay tour',
};

const filler = new Set('a an and at by for from in into near of on or the to with your our visit trip tour half full day days morning afternoon evening sunset sunrise early late guided private local walk loop time stop'.split(' '));

/** The place and up to four words that matter. Long titles find nothing. */
export function searchWords(title: string, place: string): string {
  const known = searches[title.trim().toLowerCase()];
  if (known) return known;
  const inPlace = new Set(place.toLowerCase().split(/\s+/));
  const words = title
    .split(/[:(,–-]/)
    .filter((part) => part.trim())
    .join(' ')
    .split(/[^\p{L}\p{N}']+/u)
    .filter((word) => word && !filler.has(word.toLowerCase()) && !inPlace.has(word.toLowerCase()));
  return [place.trim(), ...words.slice(0, 4)].filter(Boolean).join(' ') || title.trim();
}

export function activityLinks(title: string, place: string, destination: string): PartnerLink[] {
  const search = { words: searchWords(title, place || destination), place, destination };
  const card = priceCardFor(title);
  const results = `Results for “${search.words}”`;
  return [
    ...partnerLink('klook', 'activity', results, search),
    ...partnerLink('getyourguide', 'activity', `Tours and tickets in ${guidePlace(search)}`, search).map((link) => (card ? { ...link, card } : link)),
    ...partnerLink('viator', 'activity', results, search),
  ];
}

/** Things people book a guide or a ticket for. Meals only when there is something to book. */
export const bookedWithPartners = (kind: ItemKind, booking: string) => kind === 'Activity' || kind === 'Sight' || (kind === 'Food' && booking === 'to_book');
