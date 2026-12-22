import type { ItemKind } from './planner.types.js';

/**
 * Where to book an activity: Klook and GetYourGuide. These are links to their
 * own pages, never prices or ratings, which only the partner knows.
 *
 * Klook takes a search. GetYourGuide's open search ignores the words in a link
 * (checked December 2026), so it gets its own page for the place instead.
 *
 * Links work without an account. To earn on them, set KLOOK_AFFILIATE_LINK and
 * GETYOURGUIDE_PARTNER_ID.
 */
export type BookingLink = { partner: 'Klook' | 'GetYourGuide'; note: string; url: string; affiliate: boolean };

/** GetYourGuide's page for a place: the number is what counts, the name is only for reading. */
const guidePages: Record<string, string> = {
  bangkok: 'bangkok-l169',
  ayutthaya: 'ayutthaya-l2399',
  kanchanaburi: 'kanchanaburi-l32274',
  'chiang mai': 'chiang-mai-l271',
  pai: 'pai-l97258',
  krabi: 'krabi-l2174',
  'phi phi': 'phi-phi-islands-l9477',
  phuket: 'phuket-l32123',
  'koh lanta': 'ko-lanta-l32301',
  'koh samui': 'ko-samui-l898',
  'koh phangan': 'ko-phangan-l5038',
  'koh tao': 'ko-tao-l1563',
  thailand: 'thailand-l169040',
  hanoi: 'hanoi-l205',
  'ha long bay': 'ha-long-bay-l934',
  'hoi an': 'hoi-an-l831',
  vietnam: 'vietnam-l169193',
  seoul: 'seoul-l197',
  busan: 'busan-l32281',
  korea: 'south-korea-l169035',
  kyoto: 'kyoto-l96826',
  osaka: 'osaka-l1204',
  ubud: 'ubud-l32246',
  bali: 'bali-l347',
};

/** Our own suggestions, in the words that find them on Klook. */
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

/** The link copied from the Klook partner account, with {url} where the Klook page goes. */
function klookLink(url: string): { url: string; affiliate: boolean } {
  const pattern = (process.env.KLOOK_AFFILIATE_LINK ?? '').trim();
  if (!pattern.startsWith('https://') || !pattern.includes('{url}')) return { url, affiliate: false };
  return { url: pattern.replace('{url}', encodeURIComponent(url)), affiliate: true };
}

export function activityLinks(title: string, place: string, destination: string): BookingLink[] {
  const words = searchWords(title, place || destination);
  const klook = klookLink(`https://www.klook.com/en-IN/search/result/?query=${encodeURIComponent(words)}`);
  const links: BookingLink[] = [{ partner: 'Klook', note: `Results for “${words}”`, ...klook }];
  const at = [place, destination].find((name) => guidePages[name.trim().toLowerCase()]);
  if (at) {
    const partnerId = (process.env.GETYOURGUIDE_PARTNER_ID ?? '').trim();
    const tag = partnerId ? `?partner_id=${encodeURIComponent(partnerId)}` : '';
    links.push({ partner: 'GetYourGuide', note: `Tours and tickets in ${at.trim()}`, url: `https://www.getyourguide.com/${guidePages[at.trim().toLowerCase()]}/${tag}`, affiliate: Boolean(partnerId) });
  }
  return links;
}

/** Things people book a guide or a ticket for. Meals only when there is something to book. */
export const bookedWithPartners = (kind: ItemKind, booking: string) => kind === 'Activity' || kind === 'Sight' || (kind === 'Food' && booking === 'to_book');
