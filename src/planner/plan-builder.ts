import { randomUUID } from 'node:crypto';
import { joinNames } from './country-names.js';
import { areaNamed, movesBetween } from './planner.areas.js';
import { destinationFor, spotsFor } from './planner.catalog.js';
import { coverFor } from './trip-art.js';
import { countriesIn, countryOf, isDayTrip, joinStops, tripTitle, type RouteStop } from './trip-route.js';
import type { Answers, AnswerPlace, DraftItem, ItemDetails, PlanCheck, PlanItem, PlanMode, PlanStop, TripPlan, TripTemplate } from './planner.types.js';

/**
 * Pure planning rules, shared by the API and its tests:
 * - the dates (or the number of days) decide the nights,
 * - the nights at each stop decide where each day is,
 * - nights + 1 decide the days,
 * - a flexible trip has numbered days without dates.
 */

/** Length labels sent by apps from before December 2026, in nights. */
export const lengths: Record<string, number> = {
  '3 to 4 days': 3,
  '5 to 7 days': 6,
  '8 to 10 days': 9,
  '11 days or more': 12,
};

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Spreads the target nights over the preset stops, keeping at least one each. */
export function fitNights(base: number[], target: number): number[] {
  const nights = base.slice();
  if (nights.length === 0) return nights;
  let sum = nights.reduce((a, b) => a + b, 0);
  let i = 0;
  while (sum < target) {
    nights[i % nights.length] += 1;
    sum += 1;
    i += 1;
  }
  let guard = 0;
  while (sum > target && guard < 60) {
    const k = nights.indexOf(Math.max(...nights));
    if (nights[k] > 1) {
      nights[k] -= 1;
      sum -= 1;
    }
    guard += 1;
  }
  return nights;
}

/** "Mar 2027" → 2027-03-06, the default start when no date is picked. */
export function startFromMonth(month: string): string {
  const match = /^([A-Za-z]{3})[a-z]*\s+(\d{4})$/.exec(month.trim());
  const index = match ? monthNames.findIndex((name) => name.toLowerCase() === match[1].toLowerCase()) : -1;
  if (!match || index < 0) {
    const next = new Date();
    next.setUTCMonth(next.getUTCMonth() + 1, 6);
    return next.toISOString().slice(0, 10);
  }
  return `${match[2]}-${String(index + 1).padStart(2, '0')}-06`;
}

export function addDays(date: string, n: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + n);
  return value.toISOString().slice(0, 10);
}

export function dayLabel(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  return {
    dow: weekdays[value.getUTCDay()],
    num: String(value.getUTCDate()),
    label: `${weekdays[value.getUTCDay()]} ${value.getUTCDate()} ${monthNames[value.getUTCMonth()]}`,
  };
}

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function monthOf(date: string) {
  return `${monthNames[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
}

/** The places they picked, with the country of each. */
export function placesOf(answers: Answers): AnswerPlace[] {
  const trip = answers.countries?.length ? answers.countries : [answers.destination];
  return answers.places ?? answers.areas.map((place) => ({ place, country: countryOf(place, '', trip), nights: null, overnight: false }));
}

/** The places to visit with their nights, from the answers. `overnight`: the first night is spent getting there. */
export function routeFor(answers: Answers, mode: PlanMode, overnight = false): RouteStop[] {
  const picked = placesOf(answers);
  const trip = answers.countries?.length ? answers.countries : [answers.destination];
  const away = answers.days - 1;
  const usual = (country: string, most: number) => (trip.length > 1 ? destinationFor(country).stops.filter((row, i, all) => all.findIndex((other) => other.place === row.place) === i) : destinationFor(country).stops).slice(0, most).map((row): AnswerPlace => ({ place: row.place, country: destinationFor(country).name, nights: row.nights, overnight: false }));
  const rows = picked.length
    ? picked.map((row, i) => ({ ...row, place: mode === 'ai' && row.place === row.country ? (usual(row.country, 1)[0]?.place ?? row.place) : row.place, overnight: row.overnight || (i === 0 && overnight) }))
    : // Planning it yourself without areas: leave each country as one place to fill in later.
      (mode === 'self' ? trip.map((country): AnswerPlace => ({ place: destinationFor(country).name, country: destinationFor(country).name, nights: null, overnight: false })) : trip.flatMap((country) => usual(country, Math.max(1, Math.floor(away / trip.length / (trip.length > 1 ? 2 : 1))))))
        .slice(0, Math.max(1, away))
        .map((row, i) => ({ ...row, overnight: i === 0 && overnight && away > 1, nights: trip.length > 1 || mode === 'self' ? null : row.nights }));
  const travelling = rows.filter((row) => row.overnight).length;
  // Day trips take no night. What they said comes first; the rest is shared over the places left open.
  const sleeping = rows.filter((row) => row.nights !== 0);
  const open = sleeping.filter((row) => row.nights === null);
  const said = sleeping.reduce((sum, row) => sum + (row.nights ?? 0), 0);
  const left = away - travelling - said;
  const guess = (row: AnswerPlace) => row.nights ?? areaNamed(row.place, row.country)?.nights ?? 2;
  const some = picked.length > 0 && open.length > 0 && left >= open.length;
  const fitted = some ? fitNights(open.map(guess), left) : fitNights(sleeping.map(guess), away - travelling);
  const share = new Map((some ? open : sleeping).map((row, i) => [row, fitted[i]]));
  return rows.map((row) => ({ place: row.place, nights: share.get(row) ?? row.nights ?? 0, country: row.country, overnight: row.overnight }));
}

export type DayShape = {
  n: number;
  date: string;
  dow: string;
  num: string;
  label: string;
  /** Where they are that day: where they sleep, or where a night journey starts. */
  place: string;
  country: string;
  stay: string;
  stopIndex: number;
  last: boolean;
  /** Where the journey of that night goes, or ''. Nobody needs a hotel then. */
  overnight: string;
  /** The place that journey goes to, or -1. */
  toIndex: number;
  /** Day 1 of a trip that starts with a night journey: they are still at home. */
  home: boolean;
  /** Places visited from here without a night there. */
  trips: { place: string; country: string; stopIndex: number }[];
};

/**
 * The days a set of stops makes: one per night, plus the day you leave. An
 * empty start date gives "Day 1", "Day 2"… See trip-route.ts for what the
 * stops can say.
 */
export function daysFromStops(stops: (RouteStop & { stayName: string })[], startDate: string): DayShape[] {
  const nights: { k: number; travel: boolean }[] = [];
  stops.forEach((row, k) => {
    if (row.overnight) nights.push({ k, travel: true });
    for (let j = 0; j < row.nights; j++) nights.push({ k, travel: false });
  });
  const total = nights.length;
  const days = Array.from({ length: total + 1 }, (_, i): DayShape => {
    const last = i === total;
    const night = nights[last ? Math.max(0, total - 1) : i] ?? { k: 0, travel: false };
    const travel = !last && night.travel;
    const k = travel ? Math.max(0, night.k - 1) : night.k;
    const date = startDate ? addDays(startDate, i) : '';
    return {
      n: i + 1,
      date,
      ...(date ? dayLabel(date) : { dow: 'Day', num: String(i + 1), label: `Day ${i + 1}` }),
      place: stops[k]?.place ?? '',
      country: stops[k]?.country ?? '',
      // Apps from before 2027 show this line as it is.
      stay: last ? 'None, flying home' : travel ? 'None, travelling overnight' : (stops[k]?.stayName ?? ''),
      stopIndex: k,
      last,
      overnight: travel ? stops[night.k].place : '',
      toIndex: travel ? night.k : -1,
      home: travel && night.k === 0,
      trips: [],
    };
  });
  // A day trip goes on the last days of the place before it, so it never falls on the day they get there.
  stops.forEach((row, k) => {
    if (!isDayTrip(stops, k)) return;
    const from = stops.findLastIndex((other, j) => j < k && other.nights > 0);
    const there = days.filter((day) => day.stopIndex === from && !day.last && !day.overnight);
    const after = stops.slice(k + 1).findIndex((_, j) => !isDayTrip(stops, k + 1 + j));
    const behind = after < 0 ? stops.length - k - 1 : after;
    const day = there[Math.max(0, there.length - 1 - behind)] ?? days[0];
    day.trips.push({ place: row.place, country: row.country ?? '', stopIndex: k });
  });
  return days;
}

/** The first day someone sleeps at a stop, or 0 for a day trip. */
export const firstNight = (days: DayShape[], stop: number) => days.find((day) => day.stopIndex === stop && !day.last && !day.overnight)?.n ?? 0;

/** The day they get to a stop. */
export const arrivesOn = (days: DayShape[], stop: number) => {
  const night = days.find((day) => day.toIndex === stop);
  return night ? night.n + 1 : (days.find((day) => day.stopIndex === stop)?.n ?? days.find((day) => day.trips.some((row) => row.stopIndex === stop))?.n ?? 1);
};

export type Move = { from: number; to: number; /** They travel through the night. */ overnight: boolean };

/** The changes of place on a day, as positions of stops. A night journey belongs to the day it leaves. */
export function movesOn(days: DayShape[], n: number): Move[] {
  const day = days[n - 1];
  if (!day || day.home) return [];
  const before = days[n - 2];
  const woke = !before ? day.stopIndex : before.overnight ? before.toIndex : before.stopIndex;
  return [
    ...(woke !== day.stopIndex ? [{ from: woke, to: day.stopIndex, overnight: false }] : []),
    ...(day.overnight ? [{ from: day.stopIndex, to: day.toIndex, overnight: true }] : []),
  ];
}

/** An item to save with a new plan. */
export type SeedItem = Pick<PlanItem, 'day' | 'time' | 'kind' | 'title' | 'sub' | 'pricePaise' | 'booking'> &
  Partial<Pick<PlanItem, 'partner' | 'confirmation' | 'note' | 'source' | 'ref'>> &
  Partial<PlaceFields> & { details?: ItemDetails; key?: string };

export type BuildInput = {
  ownerId: string;
  answers: Answers;
  mode: PlanMode;
  template?: TripTemplate | null;
  /** Whose template it is, to name them next to their pictures and links. */
  by?: string;
  /** Places and nights, when a draft or the traveler already set them. */
  route?: RouteStop[];
  /** The first night is spent getting there. */
  overnight?: boolean;
  /** Flights, stays and drafted days. Leave out in `ai` mode to use the built-in draft. */
  items?: SeedItem[];
  homeAirport?: string;
  /** The creator's trip this plan is the working copy of. */
  builds?: string;
  now?: string;
};

export type PlaceFields = Pick<PlanItem, 'placeId' | 'lat' | 'lng' | 'address' | 'mapsUrl' | 'photoName'>;
export const noPlace: PlaceFields = { placeId: '', lat: null, lng: null, address: '', mapsUrl: '', photoName: '' };

export type BuiltPlan = { plan: TripPlan; stops: PlanStop[]; items: PlanItem[]; checks: PlanCheck[]; keys: Record<string, string> };

export function peopleText(answers: Pick<Answers, 'travellers'>) {
  return `${answers.travellers} ${answers.travellers > 1 ? 'travellers' : 'traveller'}`;
}

/**
 * A plan holds only what the traveler or the draft put in it: planning it
 * yourself starts with empty days. Creator trips bring their own stays and days.
 */
export function buildPlan(input: BuildInput): BuiltPlan {
  const now = input.now ?? new Date().toISOString();
  const { answers, mode, template } = input;
  const destination = destinationFor(answers.destination);
  const planId = randomUUID();
  const name = template?.country || answers.countries?.[0] || destination.name;
  const fromTemplate = template && template.stops.length > 0 ? template.stops : null;
  const trip = template ? [name] : answers.countries?.length ? answers.countries : [name];
  const base: RouteStop[] = fromTemplate?.map(({ place, nights, country, overnight }) => ({ place, nights, ...(country ? { country } : {}), ...(overnight ? { overnight } : {}) })) ?? input.route ?? (template ? systemRoute(template) : routeFor(answers, mode, input.overnight));
  const placed = base.map((row, i) => ({ ...row, country: countryOf(row.place, row.country, trip), stayName: fromTemplate?.[i].stayName ?? '', photos: fromTemplate?.[i].photos, bookUrl: fromTemplate?.[i].affiliateUrl, nightlyPaise: fromTemplate?.[i].nightlyPaise ?? 0 }));
  const route = joinStops(placed).stops;

  const plan: TripPlan = {
    id: planId,
    ownerId: input.ownerId,
    title: tripTitle(countriesIn(route)),
    destination: name,
    cover: template?.cover || coverFor(route, destination.cover),
    month: answers.month,
    dateMode: answers.dateMode,
    startDate: answers.startDate || startFromMonth(answers.month),
    lengthLabel: answers.lengthLabel,
    who: answers.who,
    travellers: answers.travellers,
    adults: answers.adults,
    children: answers.children,
    infants: answers.infants,
    budget: answers.budget,
    pace: answers.pace,
    interests: answers.interests,
    brief: answers.brief,
    mode,
    // Our own trips live in the code, not in the table this points to. Only creators get credit for theirs.
    templateId: template?.creatorId && !input.builds ? template.id : null,
    buildsTemplateId: input.builds ?? null,
    dayTitles: Object.fromEntries((template?.dayPlan ?? []).flatMap((day, i) => (day.named ? [[String(i + 1), day.title]] : []))),
    homeAirport: input.homeAirport || 'BLR',
    storySlug: null,
    inviteCode: '',
    inviteRole: 'editor',
    createdAt: now,
    updatedAt: now,
  };

  const stops: PlanStop[] = route.map((item, position) => ({
    id: randomUUID(),
    planId,
    position,
    place: item.place,
    nights: item.nights,
    stayName: item.stayName,
    nightlyPaise: item.nightlyPaise,
    country: item.country,
    overnight: item.overnight ?? false,
    early: item.early ?? '',
  }));

  const days = daysFromStops(stops, answers.dateMode === 'specific' ? plan.startDate : '');
  const items: PlanItem[] = [];
  const keys: Record<string, string> = {};
  const add = ({ key, ...item }: SeedItem) => {
    const id = randomUUID();
    if (key) keys[key] = id;
    const position = items.filter((row) => row.day === item.day).length;
    // A flight in a draft is only an idea: the ticket is still to buy, so it shows under Bookings.
    if (item.source === 'ai' && item.kind === 'Flight' && item.booking === 'none') item = { ...item, booking: 'to_book' };
    items.push({ partner: '', confirmation: '', note: '', ref: '', source: 'plan', details: {}, ...noPlace, ...item, id, planId, position, addedBy: input.ownerId, createdAt: now });
  };

  if (template) {
    const extras = (photos?: string[], bookUrl?: string) => (photos?.length || bookUrl ? { details: { ...(photos?.length ? { photos } : {}), ...(bookUrl ? { bookUrl } : {}), ...(input.by ? { by: input.by } : {}) } } : {});
    for (const day of days) {
      const st = stops[day.stopIndex];
      const first = day.n === 1 || days[day.n - 2].stopIndex !== day.stopIndex;
      if (st.stayName && first && !day.last) {
        add({
          day: day.n,
          time: '14:00',
          kind: 'Stay',
          title: `${st.stayName}, ${st.nights} ${st.nights > 1 ? 'nights' : 'night'}`,
          sub: 'Check-in from 2 PM',
          pricePaise: st.nightlyPaise * st.nights,
          booking: 'to_book',
          ref: `stay-${st.position}`,
          ...extras(route[day.stopIndex].photos, route[day.stopIndex].bookUrl),
        });
      }
      const outline = template.dayPlan[day.n - 1];
      if (!outline) continue;
      for (const item of outline.items) {
        add({
          day: day.n,
          time: item.time ?? '',
          kind: item.kind === 'Place' ? 'Sight' : item.kind === 'Buy' || item.kind === 'Reel' || item.kind === 'Tip' ? 'Note' : item.kind,
          title: item.name,
          sub: item.sub,
          pricePaise: 0,
          // A ticket is still to buy, so it shows under Bookings.
          booking: item.kind === 'Flight' || item.kind === 'Train' || item.kind === 'Ferry' || (item.bookUrl && !input.builds) ? 'to_book' : 'none',
          ...extras(item.photos, item.bookUrl),
          // Back in the creator's hands a reel is a reel again.
          source: input.builds && item.kind === 'Reel' ? 'reel' : input.builds && item.kind === 'Buy' ? 'partner' : 'template',
        });
      }
      if (outline.items.length === 0 && outline.title && !outline.named && !(input.builds && outline.title === outline.place)) {
        add({ day: day.n, time: '', kind: 'Note', title: outline.title, sub: outline.sub, pricePaise: 0, booking: 'none', source: 'template' });
      }
    }
  } else if (input.items) {
    // Bookings lead the day unless a time says otherwise.
    const order = (row: SeedItem) => row.time || (row.kind === 'Flight' ? '00:00' : row.kind === 'Note' ? '99' : '12:00');
    for (const item of input.items.slice().sort((a, b) => a.day - b.day || order(a).localeCompare(order(b)))) add(item);
  } else if (mode === 'ai') {
    for (const day of builtInDays(stops, days)) {
      for (const item of day.items) add({ ...item, day: day.n, pricePaise: 0, booking: 'none', source: 'ai' });
    }
  }

  // The before-you-go list is built from entry-rules.ts when the plan is read.
  return { plan, stops, items, checks: [], keys };
}

/** TravelHues starter trips list days and places but no nights: spread the nights over the places. */
function systemRoute(template: TripTemplate) {
  const places = template.places.length ? template.places : [template.country];
  const nights = fitNights(places.map(() => 1), Math.max(places.length, template.dayPlan.length - 1));
  return places.map((place, i) => ({ place, nights: nights[i] }));
}

/** The built-in day plan: used when the AI planner is not available. */
function builtInDays(stops: RouteStop[], days: DayShape[]) {
  const seen = new Map<string, number>();
  return days.map((day) => {
    const items: DraftItem[] = [];
    // At home until the evening: the journey is all there is.
    if (day.home) return { ...day, items };
    const ride = (move: Move | undefined) => {
      if (!move || stops[move.from].place === stops[move.to].place) return undefined;
      const ways = movesBetween(stops[move.from].place, stops[move.to].place, stops[move.from].country, stops[move.to].country);
      if (!move.overnight) return ways[0];
      // A short flight does not take a night: the night train or bus does.
      return ways.find((row) => /night/i.test(row.title)) ?? ways.find((row) => row.kind !== 'Flight') ?? ways[0];
    };
    const moves = movesOn(days, day.n);
    const way = ride(moves.find((row) => !row.overnight));
    const night = ride(moves.find((row) => row.overnight));
    if (way) items.push({ time: '09:00', kind: way.kind, title: way.title, sub: way.sub });
    if (!day.last) {
      for (const trip of day.trips) {
        const [there] = movesBetween(day.place, trip.place, day.country, trip.country);
        items.push({ time: '09:00', kind: there.kind, title: there.title, sub: there.sub });
        for (const [i, spot] of spotsFor(trip.place).slice(0, 2).entries()) items.push({ time: i ? '15:00' : '11:00', kind: spot.kind, title: spot.name, sub: spot.sub });
      }
      if (!day.trips.length) {
        // Two new places a day, also when they come back later; once the list runs out the day is left free.
        const nth = seen.get(day.place) ?? 0;
        seen.set(day.place, nth + 1);
        const [a, b] = spotsFor(day.place).slice(nth * 2, nth * 2 + 2);
        if (a && day.n > 1) items.push({ time: '11:00', kind: a.kind, title: a.name, sub: a.sub });
        const evening = day.n > 1 ? b : a;
        if (evening && !day.overnight) items.push({ time: '18:00', kind: evening.kind, title: evening.name, sub: evening.sub });
        if (!a) items.push({ time: '', kind: 'Note', title: `Free day in ${day.place}`, sub: 'Rest, or ask for ideas for this day' });
      }
    }
    if (night) items.push({ time: '20:00', kind: night.kind, title: night.title, sub: `Overnight. ${night.sub}` });
    return { ...day, items };
  });
}

export type DraftDay = DayShape & { items: DraftItem[] };

/** The draft the app shows, from the AI's days or from the built-in ones. Nothing is saved. */
export function draftView(answers: Answers, route: RouteStop[], source: 'ai' | 'builtin', summary: string, planned?: DraftItem[][]) {
  const destination = destinationFor(answers.destination);
  const trip = answers.countries?.length ? answers.countries : [destination.name];
  const stops = route.map((row) => ({ ...row, country: countryOf(row.place, row.country, trip), overnight: row.overnight ?? false, stayName: '' }));
  const shapes = daysFromStops(stops, answers.dateMode === 'specific' ? answers.startDate : '');
  const days: DraftDay[] = planned ? shapes.map((day, i) => ({ ...day, items: planned[i] ?? [] })) : builtInDays(stops, shapes);
  const total = shapes.length;
  return {
    source,
    headline: `${total} days in ${joinNames(countriesIn(stops))}`,
    countries: countriesIn(stops),
    summary,
    cover: coverFor(route, destination.cover),
    airports: destination.airports,
    nights: route.map((row) => row.nights),
    stops: stops.map(({ place, nights, country, overnight }) => ({ place, nights, country, overnight })),
    days: days.map((day) => ({
      n: day.n,
      date: day.date,
      dow: day.dow,
      num: day.num,
      label: day.label,
      place: day.place,
      country: day.country,
      last: day.last,
      overnight: day.overnight,
      home: day.home,
      trips: day.trips.map((row) => row.place),
      what: day.items.map((row) => row.title).join(', then ') || (day.last ? 'Pack and head home' : day.home ? 'Leave home in the evening' : 'Free day'),
      stay: '',
      items: day.items,
    })),
  };
}

export function builtInDraft(answers: Answers, nights?: number[], overnight = false) {
  const base = routeFor(answers, 'ai', overnight);
  const route = nights && nights.length === base.length ? base.map((row, i) => ({ ...row, nights: nights[i] })) : base;
  const interests = answers.interests.length ? ` with more ${answers.interests.join(', ').toLowerCase()}` : '';
  return draftView(answers, route, 'builtin', `A simple start for ${peopleText(answers)}${interests}. Two places a day, in route order, with time to wander.`);
}
