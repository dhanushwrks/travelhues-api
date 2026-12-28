import { BadRequestException } from '@nestjs/common';
import { bool, int, obj, oneOf, rupees, text } from '../commerce/commerce.parse.js';
import { dayParts, legNames, travelModes, type Getting, type Journey, type LegChoice, type Way } from './getting-there.js';
import { ourName } from './country-names.js';
import { countryOf, earlyChoices, isCountry, nightsIn, routeProblem, splitCountries } from './trip-route.js';
import { addDays, daysBetween, lengths, monthOf, startFromMonth } from './plan-builder.js';
import {
  budgets,
  cancellations,
  dateModes,
  itemKinds,
  moods,
  noteKinds,
  paces,
  planModes,
  productCategories,
  storefrontSections,
  templateItemKinds,
  whos,
  type Answers,
  type AnswerPlace,
  type ItemDetails,
  type ItemKind,
  type StorefrontSection,
  type TemplateDay,
  type TemplateStop,
} from './planner.types.js';

function list(value: unknown, label: string, max: number, itemMax = 120): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new BadRequestException(`${label} must be a list`);
  if (value.length > max) throw new BadRequestException(`${label} can have at most ${max} entries`);
  return value.map((item) => text(item, label, itemMax, { required: true }));
}

function date(value: unknown, label: string, options: { required?: boolean } = {}) {
  if ((value === undefined || value === null || value === '') && !options.required) return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new BadRequestException(`${label} must be a date like 2027-03-06`);
  }
  return value;
}

function httpUrl(value: unknown, label: string, options: { required?: boolean } = {}) {
  const raw = text(value, label, 2000, options);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol');
    return url.toString();
  } catch {
    throw new BadRequestException(`${label} must be a web link`);
  }
}

export const maxTripDays = 31;

/** The most places on one trip. */
export const maxStops = 12;
const maxCountries = 8;

/**
 * Where they go. Apps from before 2027 send one destination and a list of
 * areas, where people also typed "Hong Kong" on a Korea trip. The rest comes
 * from `countries` and `places`, which can repeat a place.
 */
function parseWhere(body: Record<string, unknown>) {
  const typed = text(body.destination, 'Place', 80, { required: true });
  const said = list(body.countries, 'Countries', maxCountries, 80).map(ourName);
  const countries = [...new Set([...(said.length ? [] : splitCountries(typed)), ...said])];
  const rows = body.places === undefined || body.places === null ? undefined : body.places;
  if (rows !== undefined && (!Array.isArray(rows) || rows.length > maxStops)) throw new BadRequestException(`Up to ${maxStops} places a trip`);
  const picked = rows
    ? (rows as unknown[]).map((raw) => {
        const row = obj(raw, 'Place');
        return {
          place: text(row.place, 'Place', 80, { required: true }),
          said: text(row.country, 'Country', 80),
          nights: row.nights === undefined || row.nights === null ? null : int(row.nights, 'Nights', 0, 30),
          overnight: row.overnight === undefined ? false : bool(row.overnight, 'Overnight'),
        };
      })
    : list(body.areas, 'Areas', maxStops, 80).map((place) => ({ place, said: '', nights: null, overnight: false }));
  const places: AnswerPlace[] = [];
  for (const { place, said: named, ...rest } of picked) {
    // "Korea, Hong Kong, Macau" typed as towns of Korea: the first is where they are going already.
    if (!named && countries.length === 1 && countries[0] === ourName(place) && picked.some((row) => ourName(row.place) !== countries[0] && isCountry(row.place))) continue;
    const country = countryOf(place, named, countries);
    if (!countries.includes(country)) countries.push(country);
    const before = places.at(-1);
    // The same place twice in a row is one stay.
    if (before && before.place.toLowerCase() === place.toLowerCase() && before.country === country && !rest.overnight) {
      if (before.nights !== null && rest.nights !== null) before.nights += rest.nights;
    } else places.push({ place, country, ...rest });
  }
  return { destination: countries[0], areas: places.map((row) => row.place), places, countries };
}

export function parseAnswers(value: unknown): Answers {
  const body = obj(value, 'Trip answers');
  const where = parseWhere(body);
  const when = parseWhen(body);
  const night = (body.getting as { overnight?: unknown } | null | undefined)?.overnight === true && !where.places[0]?.overnight ? 1 : 0;
  // Every place needs a night, but for day trips; a night on the way is one too.
  const least = where.places.reduce((sum, row) => sum + (row.nights === 0 ? 0 : 1) + (row.overnight ? 1 : 0), night);
  if (least > when.days - 1) {
    const room = when.days - 1 - (least - where.places.filter((row) => row.nights !== 0).length);
    throw new BadRequestException(room < 1 ? 'Add a day: a night on the way needs one too' : `${when.days} days is enough for ${room} ${room === 1 ? 'place' : 'places'}. Pick fewer places or add days`);
  }
  return {
    ...where,
    ...when,
    ...parsePeople(body),
    // Older apps still send "Splurge".
    budget: body.budget === undefined ? 'Comfort' : body.budget === 'Splurge' ? 'Luxury' : oneOf(body.budget, budgets, 'Budget'),
    pace: body.pace === undefined ? 'Balanced' : oneOf(body.pace, paces, 'Pace'),
    interests: list(body.interests, 'Interests', 12, 40),
    brief: text(body.brief, 'Your trip in your words', 1500),
  };
}

/** How they get there and back. Null from apps before 23 December 2026, which do not ask. */
export function parseGetting(answers: unknown): Getting | null {
  const raw = (answers as { getting?: unknown } | null)?.getting;
  if (raw === undefined || raw === null) return null;
  const body = obj(raw, 'Getting there');
  const choice = <T extends string>(value: unknown, all: readonly T[], label: string): T | '' => (value === undefined || value === null || value === '' ? '' : oneOf(value, all, label));
  return {
    from: text(body.from, 'Where you start', 60),
    mode: choice(body.mode, travelModes, 'How you travel'),
    arrive: choice(body.arrive, dayParts, 'When you arrive'),
    leave: choice(body.leave, dayParts, 'When you leave'),
    ...(body.overnight === true ? { overnight: true } : {}),
  };
}

export const parseMode = (value: unknown) => oneOf(value, travelModes, 'How you travel');

/** The journeys of a draft, with the way the traveler left picked. */
function parseJourney(value: unknown): Partial<Journey> {
  if (value === undefined || value === null) return {};
  const body = obj(value, 'Journeys');
  return Object.fromEntries(
    legNames.filter((leg) => body[leg]).map((leg): [string, LegChoice] => {
      const row = obj(body[leg], 'Journey');
      const ways = Array.isArray(row.ways) ? row.ways : [];
      if (ways.length > travelModes.length) throw new BadRequestException('Too many ways to travel');
      return [leg, { mode: parseMode(row.mode), ways: ways.map((raw): Way => ({ mode: parseMode(obj(raw, 'Way').mode), about: text(obj(raw, 'Way').about, 'Way', 160) })) }];
    }),
  );
}

/** Trips people already made can be kept too, this many years back. */
export const yearsBack = 10;

/** The first day of a trip: to come, going on, or long over. */
function startDay(value: string) {
  const [year, ...rest] = new Date().toISOString().slice(0, 10).split('-');
  // Two days of slack: another date where the traveler is, and 29 February.
  if (value < addDays([Number(year) - yearsBack, ...rest].join('-').replace(/02-29$/, '02-28'), -2)) throw new BadRequestException(`Trips can go back up to ${yearsBack} years`);
  return value;
}

/** Specific: first and last day. Flexible: a number of days and a month. */
function parseWhen(body: Record<string, unknown>): Pick<Answers, 'dateMode' | 'month' | 'startDate' | 'days' | 'lengthLabel'> {
  const startDate = date(body.startDate, 'Start date');
  const dateMode = body.dateMode === undefined ? (startDate ? 'specific' : 'flexible') : oneOf(body.dateMode, dateModes, 'Dates');
  let days = 0;
  if (dateMode === 'specific') {
    if (!startDate) throw new BadRequestException('Pick the day you leave');
    const endDate = date(body.endDate, 'End date');
    if (endDate) days = daysBetween(startDate, endDate) + 1;
    startDay(startDate);
  }
  if (!days && body.days !== undefined) days = int(body.days, 'Days', 2, maxTripDays);
  if (!days) {
    // Apps before December 2026 send a length label instead.
    const label = body.lengthLabel === undefined ? '5 to 7 days' : oneOf(body.lengthLabel, Object.keys(lengths), 'Trip length');
    days = lengths[label] + 1;
  }
  if (days < 2) throw new BadRequestException('The trip needs at least one night');
  if (days > maxTripDays) throw new BadRequestException(`Trips can be up to ${maxTripDays} days`);
  const month = dateMode === 'specific' ? monthOf(startDate) : text(body.month, 'Month', 20);
  return { dateMode, month, startDate: dateMode === 'specific' ? startDate : startFromMonth(month), days, lengthLabel: `${days} days` };
}

/** Solo is one and a couple is two; friends and family are counted by age. */
function parsePeople(body: Record<string, unknown>): Pick<Answers, 'who' | 'travellers' | 'adults' | 'children' | 'infants'> {
  const who = body.who === undefined ? 'Couple' : oneOf(body.who, whos, 'Who is going');
  if (who === 'Solo') return { who, travellers: 1, adults: 1, children: 0, infants: 0 };
  if (who === 'Couple') return { who, travellers: 2, adults: 2, children: 0, infants: 0 };
  const total = body.travellers === undefined ? 2 : int(body.travellers, 'Travellers', 1, 12);
  const adults = body.adults === undefined ? total : int(body.adults, 'Adults', 1, 12);
  const children = body.children === undefined ? 0 : int(body.children, 'Children', 0, 11);
  const infants = body.infants === undefined ? 0 : int(body.infants, 'Infants', 0, 11);
  const travellers = adults + children + infants;
  if (travellers > 12) throw new BadRequestException('Plans are for up to 12 people');
  return { who, travellers, adults, children, infants };
}

export function parseNights(value: unknown) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 12) throw new BadRequestException('Nights must be a list of up to 12 numbers');
  return value.map((n) => int(n, 'Nights at a stop', 0, 30));
}

/** Places in order with their nights: an AI draft's route, or one edited in the app. */
export function parseRoute(value: unknown) {
  if (!Array.isArray(value) || value.length === 0 || value.length > maxStops) throw new BadRequestException(`Add 1 to ${maxStops} places`);
  const stops = value.map((raw, i) => {
    const row = obj(raw, `Place ${i + 1}`);
    return {
      id: row.id === undefined || row.id === null ? '' : text(row.id, 'Place', 64),
      place: text(row.place, 'Place', 80, { required: true }),
      nights: int(row.nights, 'Nights', 0, 30),
      // Apps from before 2027 leave these out: what the place has already then stays.
      ...(typeof row.country === 'string' && row.country.trim() ? { country: ourName(text(row.country, 'Country', 80)) } : {}),
      ...(row.overnight === undefined ? {} : { overnight: bool(row.overnight, 'Overnight') }),
      ...(row.early === undefined ? {} : { early: oneOf(row.early, earlyChoices, 'Early arrival') }),
    };
  });
  const problem = routeProblem(stops);
  if (problem) throw new BadRequestException(problem);
  if (nightsIn(stops) > maxTripDays - 1) throw new BadRequestException(`Trips can be up to ${maxTripDays} days`);
  return stops;
}

export function parseCreatePlan(value: unknown) {
  const body = obj(value, 'Trip');
  if (body.items !== undefined && (!Array.isArray(body.items) || body.items.length > 250)) throw new BadRequestException('Items must be a list of up to 250');
  return {
    answers: parseAnswers(body.answers),
    mode: oneOf(body.mode, planModes, 'How to plan'),
    templateId: body.templateId === undefined || body.templateId === null ? null : text(body.templateId, 'Trip', 64, { required: true }),
    route: body.route === undefined || body.route === null ? undefined : parseRoute(body.route),
    getting: parseGetting(body.answers),
    journey: parseJourney(body.journey),
    /** Flights, stays and drafted days to save with the plan. `key` lets the app find an item again to add its files. */
    items: body.items === undefined ? undefined : (body.items as unknown[]).map((raw) => {
            const item = parseNewItem(raw);
            return { ...item, booking: item.booking ?? ('none' as const), key: text(obj(raw, 'Item').key, 'Key', 40) };
          }),
  };
}

export function parseDraftRequest(value: unknown) {
  const body = obj(value, 'Trip');
  const days = body.previous === undefined || body.previous === null ? [] : (body.previous as unknown[]);
  if (!Array.isArray(days) || days.length > maxTripDays) throw new BadRequestException('The current draft is not valid');
  return {
    answers: parseAnswers(body.answers),
    nights: parseNights(body.nights),
    getting: parseGetting(body.answers),
    /** What to change in the draft on screen, in the traveler's words. */
    change: text(body.change, 'What to change', 500),
    previous: days.map((raw) => {
      const day = obj(raw, 'Day');
      return { place: text(day.place, 'Place', 80), items: list(day.items, 'Day', 12, 200), overnight: typeof day.overnight === 'string' ? text(day.overnight, 'Place', 80) : '', home: day.home === true };
    }),
  };
}

export function parseBookingRead(value: unknown) {
  const body = obj(value, 'Booking');
  const email = text(body.text, 'Email', 20_000);
  if (!email && !body.dataUrl) throw new BadRequestException('Paste the confirmation email or add the file');
  return { kind: oneOf(body.kind, ['flight', 'stay'] as const, 'Kind'), email, dataUrl: body.dataUrl };
}

export function parseStartDate(value: unknown) {
  return startDay(date(obj(value, 'Dates').startDate, 'Start date', { required: true }));
}

export function parseNewItem(value: unknown) {
  const body = obj(value, 'Item');
  return {
    day: int(body.day, 'Day', 1, 60),
    kind: oneOf(body.kind, itemKinds, 'Kind') as ItemKind,
    title: text(body.title, 'Title', 160, { required: true }),
    sub: text(body.sub, 'Details', 240),
    time: text(body.time, 'Time', 10),
    pricePaise: body.price === undefined ? 0 : rupees(body.price, 'Price', 50_00_000),
    partner: text(body.partner, 'Partner', 80),
    source: body.source === undefined ? 'search' : oneOf(body.source, ['search', 'reel', 'partner', 'note', 'ai'] as const, 'Source'),
    booking: body.booking === undefined ? undefined : oneOf(body.booking, ['none', 'to_book', 'attached'] as const, 'Booking'),
    confirmation: text(body.confirmation, 'Confirmation', 120),
    note: text(body.note, 'Note', 500),
    details: parseDetails(body.details),
    ...parsePlace(body.place),
  };
}

/** Where a new item goes: between two others of its day, or in place of a stay that is not booked. */
export function parseSpot(value: unknown) {
  const body = obj(value, 'Item');
  return { at: body.at === undefined ? undefined : int(body.at, 'Position', 0, 200), replaces: text(body.replaces, 'Stay to replace', 64) };
}

function parseDetails(value: unknown): ItemDetails {
  if (value === undefined || value === null) return {};
  const body = obj(value, 'Details');
  const url = httpUrl(body.url, 'Link');
  const checkOut = text(body.checkOut, 'Check-out time', 5);
  if (checkOut && !/^([01]\d|2[0-3]):[0-5]\d$/.test(checkOut)) throw new BadRequestException('Check-out time is not valid');
  const details: ItemDetails = {
    ...(body.nights === undefined || body.nights === null ? {} : { nights: int(body.nights, 'Nights', 1, 30) }),
    ...(body.back === true ? { back: true } : {}),
    checkOut,
    from: text(body.from, 'From', 40),
    to: text(body.to, 'To', 40),
    carrier: text(body.carrier, 'Airline', 60),
    number: text(body.number, 'Flight number', 20),
    arrive: text(body.arrive, 'Arrival time', 10),
    ...(body.arriveDay === undefined || body.arriveDay === null ? {} : { arriveDay: int(body.arriveDay, 'Arrival day', 0, 3) }),
    url,
  };
  const kept = Object.fromEntries(Object.entries(details).filter(([, item]) => item !== '')) as ItemDetails;
  // An empty time takes the old one away; other empty fields change nothing.
  return body.checkOut === '' ? { ...kept, checkOut: undefined } : kept;
}

/** A Google place picked in the app; only the owner sees it, but keep links and ids well formed. */
function parsePlace(value: unknown) {
  if (value === undefined || value === null) return { placeId: '', lat: null, lng: null, address: '', mapsUrl: '', photoName: '' };
  const body = obj(value, 'Place');
  const placeId = text(body.placeId, 'Place id', 300, { required: true });
  if (!/^[A-Za-z0-9_-]+$/.test(placeId)) throw new BadRequestException('That place id is not valid');
  const coord = (raw: unknown, label: string, limit: number) => {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > limit) throw new BadRequestException(`${label} is not valid`);
    return raw;
  };
  // The link and photo are extras, and Google sets no length for photo names
  // (popular places go past 400). Drop one that looks wrong; never refuse the place.
  const extra = (raw: unknown) => (typeof raw === 'string' && raw.length <= 2000 ? raw.trim() : '');
  const mapsUrl = extra(body.mapsUrl);
  const photoName = extra(body.photoName);
  return {
    placeId,
    lat: coord(body.lat, 'Latitude', 90),
    lng: coord(body.lng, 'Longitude', 180),
    address: text(body.address, 'Address', 300),
    mapsUrl: /^https:\/\/(maps\.google\.com|www\.google\.com\/maps|maps\.app\.goo\.gl)\//.test(mapsUrl) ? mapsUrl : '',
    photoName: /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(photoName) ? photoName : '',
  };
}

/** What only creators put on a place of their trip. */
export function parseCreatorExtras(value: unknown) {
  const body = obj(value, 'Item');
  return {
    ...(body.photos === undefined ? {} : { photos: list(body.photos, 'Photos', 5, 200) }),
    ...(body.bookUrl === undefined ? {} : { bookUrl: httpUrl(body.bookUrl, 'Booking link') }),
  };
}

export function parseTripNote(value: unknown) {
  const body = obj(value, 'Note');
  return {
    id: text(body.id, 'Note', 64),
    kind: oneOf(body.kind, noteKinds, 'Kind'),
    title: text(body.title, 'Title', 120, { required: true }),
    text: text(body.text, 'Text', 10_000, { required: true }),
    photos: list(body.photos, 'Photos', 5, 200),
  };
}

export const parseDayTitle = (value: unknown) => text(obj(value, 'Day').title, 'Day title', 80);

/** Empty: called after its countries again. */
export const parseTripTitle = (value: unknown) => text(obj(value, 'Trip').title, 'Trip name', 80);

export function parseItemPatch(value: unknown) {
  const body = obj(value, 'Changes');
  return {
    day: body.day === undefined ? undefined : int(body.day, 'Day', 1, 60),
    time: body.time === undefined ? undefined : text(body.time, 'Time', 10),
    booking: body.booking === undefined ? undefined : oneOf(body.booking, ['to_book', 'booked', 'attached'] as const, 'Booking'),
    partner: body.partner === undefined ? undefined : text(body.partner, 'Partner', 80),
    confirmation: body.confirmation === undefined ? undefined : text(body.confirmation, 'Confirmation', 120),
    note: body.note === undefined ? undefined : text(body.note, 'Note', 500),
    title: body.title === undefined ? undefined : text(body.title, 'Title', 160, { required: true }),
    details: body.details === undefined ? undefined : parseDetails(body.details),
  };
}

function parseStops(value: unknown): TemplateStop[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 12) throw new BadRequestException('Add 1 to 12 stops');
  return value.map((raw, i) => {
    const row = obj(raw, `Stop ${i + 1}`);
    const stayPick = oneOf(row.stayPick ?? 'a', ['a', 'b', 'own'] as const, 'Stay choice');
    const affiliateUrl = httpUrl(row.affiliateUrl, 'Affiliate link', { required: stayPick === 'own' });
    return {
      place: text(row.place, 'Place', 80, { required: true }),
      nights: int(row.nights, 'Nights', 0, 30),
      stayName: text(row.stayName, 'Stay', 120),
      stayPick,
      affiliateUrl,
      nightlyPaise: row.nightly === undefined ? 0 : rupees(row.nightly, 'Nightly price', 5_00_000),
    };
  });
}

function parseDays(value: unknown): TemplateDay[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 60) throw new BadRequestException('Days must be a list of up to 60');
  return value.map((raw, i) => {
    const row = obj(raw, `Day ${i + 1}`);
    const items = Array.isArray(row.items) ? row.items : [];
    if (items.length > 30) throw new BadRequestException(`Day ${i + 1} can have at most 30 items`);
    return {
      title: text(row.title, 'Day title', 120),
      sub: text(row.sub, 'Day details', 240),
      place: text(row.place, 'Place', 80),
      stay: text(row.stay, 'Stay', 120),
      items: items.map((item) => {
        const it = obj(item, 'Item');
        return {
          name: text(it.name, 'Item', 160, { required: true }),
          sub: text(it.sub, 'Item details', 240),
          kind: oneOf(it.kind, templateItemKinds, 'Item kind'),
        };
      }),
    };
  });
}

export function parseTemplate(value: unknown) {
  const body = obj(value, 'Trip');
  const stops = parseStops(body.stops).filter((item) => item.nights > 0);
  if (stops.length === 0) throw new BadRequestException('Give at least one stop a night');
  return {
    title: text(body.title, 'Trip name', 120, { required: true }),
    country: text(body.country, 'Place', 80, { required: true }),
    cover: text(body.cover, 'Cover', 2000),
    mood: body.mood === undefined ? '' : oneOf(body.mood, moods, 'Mood'),
    who: text(body.who, 'Who it is for', 40),
    styles: list(body.styles, 'Style', 8, 30),
    pricePaise: body.price === undefined ? 0 : rupees(body.price, 'Price', 50_000),
    freeDays: body.freeDays === undefined ? 2 : int(body.freeDays, 'Free days', 0, 30),
    stops,
    dayPlan: parseDays(body.days),
    reels: list(body.reels, 'Reels', 20, 200),
    addOns: list(body.addOns, 'Add-ons', 4, 20),
    status: body.status === undefined ? ('live' as const) : oneOf(body.status, ['draft', 'live'] as const, 'Status'),
  };
}

/** What the publish page asks. The days come from the plan. */
export function parsePublish(value: unknown) {
  const body = obj(value, 'Trip');
  const stays = body.stays === undefined ? undefined : body.stays;
  if (stays !== undefined && (!Array.isArray(stays) || stays.length > 31)) throw new BadRequestException('Stays must be a list');
  return {
    ...parseTemplatePatch({ title: body.title, price: body.price, freeDays: body.freeDays }),
    status: oneOf(body.status ?? 'live', ['draft', 'live'] as const, 'Status'),
    who: body.who === undefined ? undefined : text(body.who, 'Who it is for', 40),
    mood: body.mood === undefined ? undefined : oneOf(body.mood, moods, 'Mood'),
    /** One of the pictures they put on the trip. */
    cover: body.cover === undefined ? undefined : text(body.cover, 'Cover', 200),
    /** Their own link per place; an empty one takes it off. */
    links: stays === undefined ? undefined : new Map((stays as unknown[]).map((raw): [string, string] => [text(obj(raw, 'Stay').place, 'Place', 80, { required: true }), httpUrl(obj(raw, 'Stay').url, 'Stay link')])),
  };
}

export function parseTemplatePatch(value: unknown) {
  const body = obj(value, 'Changes');
  return {
    title: body.title === undefined ? undefined : text(body.title, 'Trip name', 120, { required: true }),
    pricePaise: body.price === undefined ? undefined : rupees(body.price, 'Price', 50_000),
    freeDays: body.freeDays === undefined ? undefined : int(body.freeDays, 'Free days', 0, 30),
    status: body.status === undefined ? undefined : oneOf(body.status, ['draft', 'live', 'archived'] as const, 'Status'),
    reels: body.reels === undefined ? undefined : list(body.reels, 'Reels', 20, 200),
  };
}

export function parseGroupTrip(value: unknown, partial = false) {
  const body = obj(value, 'Group trip');
  const need = (key: string) => !partial || body[key] !== undefined;
  const startsOn = need('startsOn') ? date(body.startsOn, 'Start date', { required: true }) : undefined;
  const endsOn = need('endsOn') ? date(body.endsOn, 'End date', { required: true }) : undefined;
  if (startsOn && endsOn && endsOn < startsOn) throw new BadRequestException('The trip has to end after it starts');
  return {
    templateId: body.templateId === undefined ? undefined : body.templateId === null ? null : text(body.templateId, 'Trip', 64),
    title: need('title') ? text(body.title, 'Name', 120, { required: true }) : undefined,
    startsOn,
    endsOn,
    seats: need('seats') ? int(body.seats, 'Seats', 2, 60) : undefined,
    pricePaise: need('price') ? rupees(body.price, 'Price a person', 10_00_000) : undefined,
    depositPct: body.depositPct === undefined ? (partial ? undefined : 30) : int(body.depositPct, 'Deposit', 0, 100),
    included: body.included === undefined ? undefined : list(body.included, 'Included', 20),
    excluded: body.excluded === undefined ? undefined : list(body.excluded, 'Not included', 20),
    needs: body.needs === undefined ? undefined : list(body.needs, 'Travellers need', 20),
    cancellation: body.cancellation === undefined ? undefined : oneOf(body.cancellation, cancellations, 'Cancellation'),
    status: body.status === undefined ? undefined : oneOf(body.status, ['open', 'closed', 'cancelled'] as const, 'Status'),
  };
}

export function parseProduct(value: unknown) {
  const body = obj(value, 'Product');
  return {
    url: httpUrl(body.url, 'Link', { required: true }),
    title: text(body.title, 'Name', 120),
    category: oneOf(body.category ?? 'Gear', productCategories, 'Category'),
    partner: text(body.partner, 'Partner', 80),
    commissionBps: body.commissionPct === undefined ? 0 : Math.round(int(body.commissionPct, 'Commission', 0, 50) * 100),
    templateIds: list(body.templateIds, 'Trips', 20, 64),
  };
}

/** A whole group as the form shows it. No items: the group goes. */
export function parseProductGroup(value: unknown) {
  const body = obj(value, 'Group');
  const items = body.items;
  if (!Array.isArray(items)) throw new BadRequestException('Products must be a list');
  if (items.length > 20) throw new BadRequestException('A group can have at most 20 products');
  return {
    was: text(body.was, 'Group', 60),
    name: text(body.name, 'Group name', 60, { required: true }),
    items: items.map((item) => {
      const row = obj(item, 'Product');
      return {
        id: text(row.id, 'Product', 64),
        title: text(row.title, 'Product name', 120),
        description: text(row.description, 'Description', 300),
        url: httpUrl(row.url, 'Link', { required: true }),
        photos: [...new Set(list(row.photos, 'Photos', 5, 200))],
      };
    }),
  };
}

export function parseProductPatch(value: unknown) {
  const body = obj(value, 'Changes');
  return {
    title: body.title === undefined ? undefined : text(body.title, 'Name', 120, { required: true }),
    category: body.category === undefined ? undefined : oneOf(body.category, productCategories, 'Category'),
    listed: body.listed === undefined ? undefined : bool(body.listed, 'Listed'),
    boost: body.boost === undefined ? undefined : bool(body.boost, 'Boost'),
  };
}

export function parseLayout(value: unknown) {
  const body = obj(value, 'Storefront');
  const sections = (body.sections === undefined ? [...storefrontSections] : list(body.sections, 'Sections', 6, 10)) as string[];
  for (const key of sections) oneOf(key, storefrontSections, 'Section');
  if (new Set(sections).size !== sections.length || sections.length !== storefrontSections.length) {
    throw new BadRequestException('List every section once');
  }
  const hidden = list(body.hidden, 'Hidden', 6, 10);
  for (const key of hidden) oneOf(key, storefrontSections, 'Section');
  const links = body.reelLinks === undefined ? {} : obj(body.reelLinks, 'Reel links');
  const reelLinks: Record<string, string> = {};
  for (const [reel, template] of Object.entries(links)) {
    if (template === null) continue;
    reelLinks[text(reel, 'Reel', 200, { required: true })] = text(template, 'Trip', 64, { required: true });
  }
  return {
    sections: sections as StorefrontSection[],
    hidden: hidden as StorefrontSection[],
    featuredTemplateId:
      body.featuredTemplateId === undefined || body.featuredTemplateId === null ? null : text(body.featuredTemplateId, 'Featured trip', 64),
    reelLinks,
  };
}
