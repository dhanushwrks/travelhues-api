/**
 * Every booking partner, and how to open its own page with the traveler's
 * search filled in. Links never carry prices or ratings: only the partner
 * knows those.
 *
 * A partner works without an account and earns nothing. To earn, set one of
 * these for it (NAME is the `env` below), copied from the partner account:
 *
 *   NAME_AFFILIATE_LINK    the tracking link, with {url} where the partner's
 *                          page goes and {click} where its sub id goes
 *   NAME_AFFILIATE_PARAMS  or the tags added to the end of an ordinary link,
 *                          such as pid=P001&campaign={click}
 *
 * The page addresses were opened and checked on 2026-12-22.
 */
export const verticals = ['flight', 'stay', 'activity', 'esim', 'forex', 'insurance', 'visa', 'transfer'] as const;
export type Vertical = (typeof verticals)[number];

export const partnerKeys = ['aviasales', 'skyscanner', 'booking', 'tripcom', 'klook', 'getyourguide', 'viator', 'airalo', 'bookmyforex', 'insurance', 'atlys', 'savaari', 'bookingtaxi'] as const;
export type PartnerKey = (typeof partnerKeys)[number];

/** What to look for. The app sends it back as it got it; the API builds the address. */
export type Search = {
  words?: string;
  place?: string;
  destination?: string;
  /** Airport codes. */
  from?: string;
  to?: string;
  /** YYYY-MM-DD. An end without a start means nothing. */
  start?: string;
  end?: string;
  /** YYYY-MM, when only the month is known. */
  month?: string;
  adults?: number;
  children?: number;
  infants?: number;
  business?: boolean;
  /** One tour on Viator, by its product code. */
  product?: string;
  /** The page of one tour we picked: what comes after the partner's own address. */
  tour?: string;
};

export type PartnerLink = {
  partner: string;
  note: string;
  /** We earn when someone books through it, so the app has to say so. */
  affiliate: boolean;
  /** Posted back to /bookings/redirect when tapped. */
  go: { partner: PartnerKey; vertical: Vertical } & Search;
  /** A page of ours with the partner's own live price for this. */
  card?: string;
};

type Partner = {
  name: string;
  env: string;
  verticals: Vertical[];
  /** The partner's page for a search, or '' when it has none for it. */
  page: (search: Search) => string;
};

export const disclosure = 'Travelhues may earn a commission when you book through partner links, at no extra cost to you.';

/** GetYourGuide's page for a place: the number is what counts, the name is only for reading. Its open search ignores the words in a link. */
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
  yogyakarta: 'yogyakarta-l349',
  'gili trawangan': 'gili-trawangan-l88769',
  'labuan bajo': 'labuan-bajo-l106237',
  indonesia: 'indonesia-l169044',
  'kuala lumpur': 'kuala-lumpur-l171',
  penang: 'penang-l32562',
  malaysia: 'malaysia-l169045',
};

/** Trip.com's number for a place, read from its own hotel pages. It finds nothing by name, so other places have no link. */
const tripCities: Record<string, number> = { bangkok: 359, 'chiang mai': 623, phuket: 725, krabi: 1405, 'phi phi': 1228, 'koh samui': 1229, 'koh phangan': 36057, hanoi: 286, 'kuala lumpur': 315, langkawi: 1225, yogyakarta: 741 };

const esimPages: Record<string, string> = { thailand: 'thailand-esim', vietnam: 'vietnam-esim', japan: 'japan-esim', bali: 'indonesia-esim', indonesia: 'indonesia-esim', malaysia: 'malaysia-esim', korea: 'south-korea-esim', 'hong kong': 'hong-kong-esim' };

/** Atlys's page for a country. Only where a visa is needed. */
const visaPages: Record<string, string> = { japan: 'japan', korea: 'south-korea', vietnam: 'vietnam', indonesia: 'indonesia', bali: 'indonesia', malaysia: 'malaysia', thailand: 'thailand' };

/** Savaari's page for the city of an airport. Any other name in its address shows a general page. */
const savaariCities: Record<string, string> = { BLR: 'bangalore', BOM: 'mumbai', HYD: 'hyderabad', DEL: 'delhi', MAA: 'chennai', COK: 'kochi', CCU: 'kolkata' };

/** What the page of one tour looks like. Anything else is not opened. */
const tourPages: Partial<Record<PartnerKey, { site: string; path: RegExp }>> = {
  getyourguide: { site: 'https://www.getyourguide.com/', path: /^[a-z0-9-]+-l\d+\/[a-z0-9-]+-t\d+\/$/ },
  viator: { site: 'https://www.viator.com/', path: /^tours\/[A-Za-z0-9-]+\/[A-Za-z0-9-]+\/d\d+-[A-Z0-9]+$/ },
};

/** The part of a tour's address we keep, or '' when it is not one. */
export function tourPath(id: PartnerKey, address: string) {
  const known = tourPages[id];
  const path = known ? address.replace(known.site, '') : '';
  return known?.path.test(path) ? path : '';
}

const tourPage = (id: PartnerKey, search: Search) => (search.tour && tourPath(id, search.tour) ? `${tourPages[id]!.site}${search.tour}` : '');

const key = (value = '') => value.trim().toLowerCase();
const compact = (date: string) => date.slice(2).replaceAll('-', '');
const dayMonth = (date: string) => `${date.slice(8, 10)}${date.slice(5, 7)}`;

/** The place GetYourGuide has a page for: the stop itself, or its country. */
export const guidePlace = (search: Search) => [search.place, search.destination].find((name) => guidePages[key(name)])?.trim() ?? '';

/** Aviasales writes people as digits: adults, then children, then infants. */
function aviasalesPeople({ adults = 1, children = 0, infants = 0 }: Search) {
  return `${Math.min(9, adults)}${children || infants ? Math.min(9, children) : ''}${infants ? Math.min(9, infants) : ''}`;
}

function skyscanner(search: Search) {
  const { from, to, start, end, month, adults = 1, children = 0, infants = 0 } = search;
  if (!from || !to) return 'https://www.skyscanner.co.in/';
  const params = new URLSearchParams({ adultsv2: String(adults), cabinclass: search.business ? 'business' : 'economy' });
  const ages = [...Array<number>(children).fill(8), ...Array<number>(infants).fill(1)];
  if (ages.length) params.set('childrenv2', ages.join('|'));
  if (!start && month) {
    params.set('oym', month.slice(2).replace('-', ''));
    params.set('iym', month.slice(2).replace('-', ''));
  }
  const dates = start ? `${compact(start)}/${end ? `${compact(end)}/` : ''}` : '';
  return `https://www.skyscanner.co.in/transport/flights/${from.toLowerCase()}/${to.toLowerCase()}/${dates}?${params}`;
}

function booking(search: Search) {
  const { place = '', destination = '', words = '', start, end, adults, children = 0, infants = 0 } = search;
  const where = [words, place, place === destination ? '' : destination].filter(Boolean).join(' ');
  if (!where) return 'https://www.booking.com/';
  const params = new URLSearchParams({ ss: where });
  // A link from the website does not know who is coming, so Booking.com asks.
  if (adults) {
    params.set('group_adults', String(adults));
    params.set('group_children', String(children + infants));
    params.set('no_rooms', String(Math.max(1, Math.ceil((adults + children) / 3))));
  }
  if (start && end) {
    params.set('checkin', start);
    params.set('checkout', end);
  }
  return `https://www.booking.com/searchresults.html?${params}`;
}

function tripcom(search: Search) {
  const { from, to, place, start, end, adults = 1, children = 0, infants = 0 } = search;
  const site = { locale: 'en-IN', curr: 'INR' };
  // Both searches need dates.
  if (from && to && start) {
    const params = new URLSearchParams({ dcity: from.toLowerCase(), acity: to.toLowerCase(), ddate: start, ...(end ? { rdate: end } : {}), triptype: end ? 'rt' : 'ow', class: search.business ? 'c' : 'y', quantity: String(adults) });
    if (children) params.set('childqty', String(children));
    if (infants) params.set('babyqty', String(infants));
    return `https://in.trip.com/flights/showfarefirst?${params}&${new URLSearchParams(site)}`;
  }
  const city = tripCities[key(place)];
  if (!city || !start || !end) return '';
  const params = new URLSearchParams({ city: String(city), checkin: start, checkout: end, adult: String(adults), children: String(children + infants), crn: String(Math.max(1, Math.ceil((adults + children) / 3))), ...site });
  return `https://in.trip.com/hotels/list?${params}`;
}

export const partners: Record<PartnerKey, Partner> = {
  aviasales: {
    name: 'Aviasales',
    env: 'AVIASALES',
    verticals: ['flight'],
    page: (s) => {
      if (!s.from || !s.to) return 'https://www.aviasales.com/';
      if (!s.start) return `https://www.aviasales.com/?params=${s.from}${s.to}${aviasalesPeople(s)}`;
      return `https://www.aviasales.com/search/${s.from}${dayMonth(s.start)}${s.to}${s.end ? dayMonth(s.end) : ''}${aviasalesPeople(s)}`;
    },
  },
  skyscanner: { name: 'Skyscanner', env: 'SKYSCANNER', verticals: ['flight'], page: skyscanner },
  booking: { name: 'Booking.com', env: 'BOOKING', verticals: ['stay'], page: booking },
  tripcom: { name: 'Trip.com', env: 'TRIPCOM', verticals: ['flight', 'stay'], page: tripcom },
  klook: {
    name: 'Klook',
    env: 'KLOOK',
    verticals: ['activity'],
    page: (s) => (s.words ? `https://www.klook.com/en-IN/search/result/?query=${encodeURIComponent(s.words)}` : ''),
  },
  getyourguide: {
    name: 'GetYourGuide',
    env: 'GETYOURGUIDE',
    verticals: ['activity'],
    page: (s) => tourPage('getyourguide', s) || (guidePlace(s) ? `https://www.getyourguide.com/${guidePages[key(guidePlace(s))]}/` : ''),
  },
  viator: {
    name: 'Viator',
    env: 'VIATOR',
    verticals: ['activity'],
    page: (s) => tourPage('viator', s) || (s.words ? `https://www.viator.com/searchResults/all?text=${encodeURIComponent(s.words)}` : ''),
  },
  airalo: {
    name: 'Airalo',
    env: 'AIRALO',
    verticals: ['esim'],
    page: (s) => (esimPages[key(s.destination)] ? `https://www.airalo.com/${esimPages[key(s.destination)]}` : ''),
  },
  bookmyforex: { name: 'BookMyForex', env: 'BOOKMYFOREX', verticals: ['forex'], page: () => 'https://www.bookmyforex.com/forex/buy' },
  // An ordinary page where people compare plans, until we have a partner. INSURANCE_AFFILIATE_LINK and INSURANCE_NAME replace it.
  insurance: { name: 'Policybazaar', env: 'INSURANCE', verticals: ['insurance'], page: () => 'https://www.policybazaar.com/travel-insurance/' },
  // An ordinary page too, until ATLYS_AFFILIATE_LINK is set.
  atlys: { name: 'Atlys', env: 'ATLYS', verticals: ['visa'], page: (s) => (visaPages[key(s.destination)] ? `https://www.atlys.com/en-IN/visa/${visaPages[key(s.destination)]}-visa` : '') },
  // Rides to the airport. Ordinary pages until we have an account with them.
  savaari: { name: 'Savaari', env: 'SAVAARI', verticals: ['transfer'], page: (s) => (savaariCities[s.from ?? ''] ? `https://www.savaari.com/${savaariCities[s.from!]}/${s.words === 'outstation' ? 'outstation-taxi' : 'airport-taxi'}` : '') },
  bookingtaxi: { name: 'Booking.com Taxi', env: 'BOOKING_TAXI', verticals: ['transfer'], page: () => 'https://www.booking.com/taxi/index.html' },
};

const setting = (name: string) => (process.env[name] ?? '').trim();

export const partnerName = (id: PartnerKey) => (id === 'insurance' && (setting('INSURANCE_NAME') || (setting('INSURANCE_AFFILIATE_LINK') && 'Travel insurance'))) || partners[id].name;

type Tracking = { kind: 'link' | 'params'; value: string } | null;

/** How we earn on this partner, or null when nothing (usable) is set. */
function trackingOf(id: PartnerKey): Tracking {
  const { env } = partners[id];
  const link = setting(`${env}_AFFILIATE_LINK`);
  if (link.startsWith('https://') && URL.canParse(link) && (link.includes('{url}') || id === 'insurance' || id === 'bookmyforex' || id === 'atlys')) return { kind: 'link', value: link };
  const params = setting(`${env}_AFFILIATE_PARAMS`).replace(/^[?&]/, '');
  if (params.includes('=')) return { kind: 'params', value: params };
  if (id === 'getyourguide' && setting('GETYOURGUIDE_PARTNER_ID')) {
    return { kind: 'params', value: `partner_id=${encodeURIComponent(setting('GETYOURGUIDE_PARTNER_ID'))}&cmp={click}` };
  }
  return null;
}

/** Whether an address the partner gave us already carries our account. */
export const carriesAccount = (url: string) => URL.canParse(url) && new URL(url).searchParams.has('pid');

export const earns = (id: PartnerKey) => trackingOf(id) !== null;

/** The settings that connect a partner, for the admin desk. Names only, never values. */
export const settingsFor = (id: PartnerKey) => (id === 'getyourguide' ? ['GETYOURGUIDE_PARTNER_ID'] : [`${partners[id].env}_AFFILIATE_LINK`, `${partners[id].env}_AFFILIATE_PARAMS`]);

/** The address to open, tagged with our click number when we earn on it. '' when there is nothing to open. */
export function partnerUrl(id: PartnerKey, search: Search, click: string) {
  const page = partners[id].page(search);
  const tracking = trackingOf(id);
  if (!tracking) return page;
  if (tracking.kind === 'link') return tracking.value.replaceAll('{click}', click).replaceAll('{url}', encodeURIComponent(page));
  return page && `${page}${page.includes('?') ? '&' : '?'}${tracking.value.replaceAll('{click}', click)}`;
}

/** A button for one partner, or nothing when it has no page for this. */
export function partnerLink(id: PartnerKey, vertical: Vertical, note: string, search: Search): PartnerLink[] {
  if (!partnerUrl(id, search, 'x')) return [];
  const filled = Object.fromEntries(Object.entries(search).filter(([, value]) => value !== undefined && value !== '' && value !== 0 && value !== false)) as Search;
  return [{ partner: partnerName(id), note, affiliate: earns(id), go: { partner: id, vertical, ...filled } }];
}

/** Made-up offers from before we had partners. Never shown, and never opened. */
export function isSampleLink(url: string) {
  try {
    return /(^|\.)example\.(com|org|net)$/.test(new URL(url).hostname);
  } catch {
    return true;
  }
}
