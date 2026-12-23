import { randomUUID } from 'node:crypto';
import { areaNamed, movesBetween } from './planner.areas.js';
import { destinationFor, spotsFor } from './planner.catalog.js';
import { coverFor } from './trip-art.js';
import type { Answers, DraftItem, ItemDetails, PlanCheck, PlanItem, PlanMode, PlanStop, TripPlan, TripTemplate } from './planner.types.js';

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

/** The places to visit with their nights, from the answers. */
export function routeFor(answers: Answers, mode: PlanMode): { place: string; nights: number }[] {
  const nights = answers.days - 1;
  const destination = destinationFor(answers.destination);
  const picked = answers.areas.map((name) => ({ place: name, nights: areaNamed(name)?.nights ?? 2 }));
  // Planning it yourself without areas: leave the country as one place to fill in later.
  const stops = picked.length ? picked : mode === 'self' ? [{ place: destination.name, nights }] : destination.stops.slice(0, nights).map(({ place, nights: n }) => ({ place, nights: n }));
  const fitted = fitNights(stops.map((row) => row.nights), nights);
  return stops.map((row, i) => ({ place: row.place, nights: fitted[i] }));
}

export type DayShape = {
  n: number;
  date: string;
  dow: string;
  num: string;
  label: string;
  place: string;
  stay: string;
  stopIndex: number;
  last: boolean;
};

/** The days a set of stops makes: one per night, plus the day you leave. An empty start date gives "Day 1", "Day 2"… */
export function daysFromStops(stops: Pick<PlanStop, 'place' | 'nights' | 'stayName'>[], startDate: string): DayShape[] {
  const stopOfNight: number[] = [];
  stops.forEach((item, k) => {
    for (let j = 0; j < item.nights; j++) stopOfNight.push(k);
  });
  const total = stopOfNight.length;
  return Array.from({ length: total + 1 }, (_, i) => {
    const last = i === total;
    const k = last ? stopOfNight[Math.max(0, total - 1)] ?? 0 : stopOfNight[i];
    const date = startDate ? addDays(startDate, i) : '';
    return {
      n: i + 1,
      date,
      ...(date ? dayLabel(date) : { dow: 'Day', num: String(i + 1), label: `Day ${i + 1}` }),
      place: stops[k]?.place ?? '',
      stay: last ? 'None, flying home' : stops[k]?.stayName ?? '',
      stopIndex: k,
      last,
    };
  });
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
  /** Places and nights, when a draft or the traveler already set them. */
  route?: { place: string; nights: number }[];
  /** Flights, stays and drafted days. Leave out in `ai` mode to use the built-in draft. */
  items?: SeedItem[];
  homeAirport?: string;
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
  const name = template?.country || destination.name;
  const fromTemplate = template && template.stops.length > 0 ? template.stops : null;
  const route = fromTemplate ?? input.route ?? (template ? systemRoute(template) : routeFor(answers, mode));

  const plan: TripPlan = {
    id: planId,
    ownerId: input.ownerId,
    title: `${name} trip`,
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
    templateId: template?.creatorId ? template.id : null,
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
    stayName: fromTemplate?.[position].stayName ?? '',
    nightlyPaise: fromTemplate?.[position].nightlyPaise ?? 0,
  }));

  const days = daysFromStops(stops, answers.dateMode === 'specific' ? plan.startDate : '');
  const items: PlanItem[] = [];
  const keys: Record<string, string> = {};
  const add = ({ key, ...item }: SeedItem) => {
    const id = randomUUID();
    if (key) keys[key] = id;
    const position = items.filter((row) => row.day === item.day).length;
    items.push({ partner: '', confirmation: '', note: '', ref: '', source: 'plan', details: {}, ...noPlace, ...item, id, planId, position, addedBy: input.ownerId, createdAt: now });
  };

  if (template) {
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
        });
      }
      const outline = template.dayPlan[day.n - 1];
      if (!outline) continue;
      for (const item of outline.items) {
        add({
          day: day.n,
          time: '',
          kind: item.kind === 'Place' ? 'Sight' : item.kind === 'Food' || item.kind === 'Activity' ? item.kind : 'Note',
          title: item.name,
          sub: item.sub,
          pricePaise: 0,
          booking: 'none',
          source: 'template',
        });
      }
      if (outline.items.length === 0 && outline.title) {
        add({ day: day.n, time: '', kind: 'Note', title: outline.title, sub: outline.sub, pricePaise: 0, booking: 'none', source: 'template' });
      }
    }
  } else if (input.items) {
    // Bookings lead the day unless a time says otherwise.
    const order = (row: SeedItem) => row.time || (row.kind === 'Flight' ? '00:00' : row.kind === 'Note' ? '99' : '12:00');
    for (const item of input.items.slice().sort((a, b) => a.day - b.day || order(a).localeCompare(order(b)))) add(item);
  } else if (mode === 'ai') {
    for (const day of builtInDays(stops, days, name)) {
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
function builtInDays(stops: Pick<PlanStop, 'place'>[], days: DayShape[], country: string) {
  return days.map((day) => {
    const items: DraftItem[] = [];
    const previous = days[day.n - 2];
    if (!day.last) {
      if (previous && previous.stopIndex !== day.stopIndex) {
        const [way] = movesBetween(stops[previous.stopIndex].place, day.place, country);
        items.push({ time: '09:00', kind: way.kind, title: way.title, sub: way.sub });
      }
      const spots = spotsFor(day.place);
      const nth = days.filter((row) => row.place === day.place && row.n < day.n).length;
      // Two new places a day; once the list runs out the day is left free.
      const [a, b] = spots.slice(nth * 2, nth * 2 + 2);
      if (a && day.n > 1) items.push({ time: '11:00', kind: a.kind, title: a.name, sub: a.sub });
      const evening = day.n > 1 ? b : a;
      if (evening) items.push({ time: '18:00', kind: evening.kind, title: evening.name, sub: evening.sub });
      if (!a) items.push({ time: '', kind: 'Note', title: `Free day in ${day.place}`, sub: 'Rest, or ask for ideas for this day' });
    }
    return { ...day, items };
  });
}

export type DraftDay = DayShape & { items: DraftItem[] };

/** The draft the app shows, from the AI's days or from the built-in ones. Nothing is saved. */
export function draftView(answers: Answers, route: { place: string; nights: number }[], source: 'ai' | 'builtin', summary: string, planned?: DraftItem[][]) {
  const destination = destinationFor(answers.destination);
  const stops = route.map((row) => ({ ...row, stayName: '' }));
  const shapes = daysFromStops(stops, answers.dateMode === 'specific' ? answers.startDate : '');
  const days: DraftDay[] = planned ? shapes.map((day, i) => ({ ...day, items: planned[i] ?? [] })) : builtInDays(stops, shapes, destination.name);
  const total = shapes.length;
  return {
    source,
    headline: `${total} days in ${destination.name}`,
    summary,
    cover: coverFor(route, destination.cover),
    airports: destination.airports,
    nights: route.map((row) => row.nights),
    stops: route,
    days: days.map((day) => ({
      n: day.n,
      date: day.date,
      dow: day.dow,
      num: day.num,
      label: day.label,
      place: day.place,
      last: day.last,
      what: day.items.map((row) => row.title).join(', then ') || (day.last ? 'Pack and head home' : 'Free day'),
      stay: '',
      items: day.items,
    })),
  };
}

export function builtInDraft(answers: Answers, nights?: number[]) {
  const base = routeFor(answers, 'ai');
  const route = nights && nights.length === base.length ? base.map((row, i) => ({ ...row, nights: nights[i] })) : base;
  const interests = answers.interests.length ? ` with more ${answers.interests.join(', ').toLowerCase()}` : '';
  return draftView(answers, route, 'builtin', `A simple start for ${peopleText(answers)}${interests}. Two places a day, in route order, with time to wander.`);
}
