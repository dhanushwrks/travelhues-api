import { randomUUID } from 'node:crypto';
import { destinationFor, spotsFor, type Destination } from './planner.catalog.js';
import type { Answers, PlanCheck, PlanItem, PlanMode, PlanStop, TripPlan, TripTemplate } from './planner.types.js';

/**
 * Pure planning rules, shared by the API and its tests:
 * - the trip length answer decides the nights,
 * - stays per stop decide where each night is,
 * - nights + 1 decide the days,
 * - every day carries its stay and place.
 */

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

/** The days a set of stops makes: one per night, plus the day you fly home. */
export function daysFromStops(stops: Pick<PlanStop, 'place' | 'nights' | 'stayName'>[], startDate: string): DayShape[] {
  const stopOfNight: number[] = [];
  stops.forEach((item, k) => {
    for (let j = 0; j < item.nights; j++) stopOfNight.push(k);
  });
  const total = stopOfNight.length;
  return Array.from({ length: total + 1 }, (_, i) => {
    const last = i === total;
    const k = last ? stopOfNight[Math.max(0, total - 1)] ?? 0 : stopOfNight[i];
    const date = addDays(startDate, i);
    return {
      n: i + 1,
      date,
      ...dayLabel(date),
      place: stops[k]?.place ?? '',
      stay: last ? 'None, flying home' : stops[k]?.stayName ?? '',
      stopIndex: k,
      last,
    };
  });
}

export type FlightChoice = 'attached' | 'booked' | 'to_book' | 'skip';

export type BuildInput = {
  ownerId: string;
  answers: Answers;
  mode: PlanMode;
  template?: TripTemplate | null;
  /** Nights per stop, when the traveler changed them in self planning. */
  nights?: number[];
  flights?: FlightChoice;
  /** Stop positions whose stay the traveler already booked themself. */
  attachedStays?: number[];
  homeAirport?: string;
  now?: string;
};

export type PlaceFields = Pick<PlanItem, 'placeId' | 'lat' | 'lng' | 'address' | 'mapsUrl' | 'photoName'>;
export const noPlace: PlaceFields = { placeId: '', lat: null, lng: null, address: '', mapsUrl: '', photoName: '' };

export type BuiltPlan = { plan: TripPlan; stops: PlanStop[]; items: PlanItem[]; checks: PlanCheck[] };

function presetStops(destination: Destination, template?: TripTemplate | null) {
  if (template && template.stops.length > 0) {
    return template.stops.map((item) => ({ place: item.place, nights: item.nights, stay: item.stayName, nightly: Math.round(item.nightlyPaise / 100) }));
  }
  return destination.stops;
}

export function buildPlan(input: BuildInput): BuiltPlan {
  const now = input.now ?? new Date().toISOString();
  const { answers, mode } = input;
  const destination = destinationFor(answers.destination);
  const preset = presetStops(destination, input.template);
  const target = lengths[answers.lengthLabel] ?? 6;
  const nights =
    input.nights && input.nights.length === preset.length
      ? input.nights.map((n) => Math.max(1, Math.min(30, Math.round(n))))
      : input.template && input.template.stops.length > 0
        ? preset.map((item) => item.nights)
        : fitNights(preset.map((item) => item.nights), target);
  const startDate = answers.startDate || startFromMonth(answers.month);
  const home = input.homeAirport || 'BLR';
  const travellers = answers.travellers;
  const people = `${travellers} ${travellers > 1 ? 'travellers' : 'traveller'}`;
  const planId = randomUUID();
  const name = input.template?.country || destination.name;

  const plan: TripPlan = {
    id: planId,
    ownerId: input.ownerId,
    title: `${name} trip`,
    destination: name,
    cover: input.template?.cover || destination.cover,
    month: answers.month,
    startDate,
    lengthLabel: answers.lengthLabel,
    who: answers.who,
    travellers,
    budget: answers.budget,
    pace: answers.pace,
    interests: answers.interests,
    mode,
    templateId: input.template?.id ?? null,
    homeAirport: home,
    storySlug: null,
    createdAt: now,
    updatedAt: now,
  };

  const stops: PlanStop[] = preset.map((item, position) => ({
    id: randomUUID(),
    planId,
    position,
    place: item.place,
    nights: nights[position],
    stayName: item.stay,
    nightlyPaise: item.nightly * 100,
  }));

  const days = daysFromStops(stops, startDate);
  const items: PlanItem[] = [];
  const add = (
    day: number,
    item: Omit<PlanItem, 'id' | 'planId' | 'day' | 'position' | 'createdAt' | 'partner' | 'confirmation' | keyof PlaceFields | 'note'> &
      Partial<Pick<PlanItem, 'partner'>>,
  ) => {
    const position = items.filter((row) => row.day === day).length;
    items.push({ id: randomUUID(), planId, day, position, createdAt: now, partner: '', confirmation: '', note: '', ...noPlace, ...item });
  };
  const flightState = input.flights ?? 'to_book';
  const attached = new Set(input.attachedStays ?? []);

  for (const day of days) {
    const first = day.n === 1;
    if (first && flightState !== 'skip') {
      add(day.n, {
        time: '07:00',
        kind: 'Flight',
        title: `Flight to ${stops[0]?.place ?? name}`,
        sub: `${home} to ${destination.airports[0]} · ${people}`,
        pricePaise: 14200 * 100 * travellers,
        booking: flightState,
        source: 'plan',
        ref: 'flight-out',
      });
    }
    const previous = days[day.n - 2];
    if (!day.last && (first || previous.stopIndex !== day.stopIndex)) {
      if (!first) {
        add(day.n, {
          time: '09:00',
          kind: 'Commute',
          title: `${previous.place} to ${day.place}`,
          sub: 'Train, bus or ferry',
          pricePaise: 1800 * 100 * travellers,
          booking: 'to_book',
          source: 'plan',
          ref: `move-${day.stopIndex}`,
        });
      }
      const st = stops[day.stopIndex];
      add(day.n, {
        time: '14:00',
        kind: 'Stay',
        title: `${st.stayName}, ${st.nights} ${st.nights > 1 ? 'nights' : 'night'}`,
        sub: 'Check-in from 2 PM',
        pricePaise: st.nightlyPaise * st.nights,
        booking: attached.has(st.position) ? 'attached' : 'to_book',
        source: 'plan',
        ref: `stay-${st.position}`,
      });
    }
    const templateDay = input.template?.dayPlan[day.n - 1];
    if (mode === 'creator' && templateDay) {
      for (const item of templateDay.items) {
        add(day.n, {
          time: '',
          kind: item.kind === 'Place' ? 'Sight' : item.kind === 'Tip' || item.kind === 'Reel' || item.kind === 'Buy' ? 'Note' : (item.kind as PlanItem['kind']),
          title: item.name,
          sub: item.sub,
          pricePaise: 0,
          booking: 'none',
          source: 'template',
          ref: '',
        });
      }
      if (templateDay.items.length === 0 && templateDay.title) {
        add(day.n, { time: '', kind: 'Note', title: templateDay.title, sub: templateDay.sub, pricePaise: 0, booking: 'none', source: 'template', ref: '' });
      }
    } else if (mode !== 'self' && !day.last) {
      const [a, b] = daySpots(day.place, day.n);
      if (!first) add(day.n, { time: '10:00', kind: a.kind, title: a.name, sub: a.sub, pricePaise: 0, booking: 'none', source: 'ai', ref: '' });
      add(day.n, { time: '18:00', kind: b.kind, title: b.name, sub: b.sub, pricePaise: 0, booking: 'none', source: 'ai', ref: '' });
    }
    if (day.last && flightState !== 'skip') {
      add(day.n, {
        time: '16:00',
        kind: 'Flight',
        title: 'Flight home',
        sub: `${destination.airports[1]} to ${home} · ${people}`,
        pricePaise: 15100 * 100 * travellers,
        booking: flightState,
        source: 'plan',
        ref: 'flight-home',
      });
    }
  }

  // The before-you-go list is built from entry-rules.ts when the plan is read.
  const checks: PlanCheck[] = [];

  return { plan, stops, items, checks };
}

/** The day's main plan and its evening. The preview and the saved plan both use this, so they always match. */
function daySpots(place: string, day: number) {
  const spots = spotsFor(place);
  return [spots[(day * 2) % spots.length], spots[(day * 2 + 1) % spots.length]] as const;
}

/** The AI draft preview: one line per day, before anything is saved. */
export function draftPreview(answers: Answers, nightsOverride?: number[]) {
  const destination = destinationFor(answers.destination);
  const nights =
    nightsOverride && nightsOverride.length === destination.stops.length
      ? nightsOverride
      : fitNights(destination.stops.map((item) => item.nights), lengths[answers.lengthLabel] ?? 6);
  const stops = destination.stops.map((item, k) => ({ place: item.place, nights: nights[k], stayName: item.stay }));
  const startDate = answers.startDate || startFromMonth(answers.month);
  const days = daysFromStops(stops, startDate);
  const total = nights.reduce((a, b) => a + b, 0);
  const people = `${answers.travellers} ${answers.travellers > 1 ? 'travellers' : 'traveller'}`;
  const interests = answers.interests.length ? answers.interests.join(', ').toLowerCase() : 'of everything';
  return {
    headline: `${total} nights in ${destination.name}, ${destination.stops.map((item) => item.place).join(', ')}`,
    summary: `For ${answers.who.toLowerCase()} travel, ${people}, with more ${interests}. ${answers.pace} pace and ${answers.budget.toLowerCase()} stays. Stops follow the easiest route, with one main plan a day and time to wander.`,
    nights,
    stops: stops.map((item, k) => ({ ...item, nightly: destination.stops[k].nightly })),
    airports: destination.airports,
    cover: destination.cover,
    days: days.map((day, i) => {
      const [a, b] = daySpots(day.place, day.n);
      const what = day.last
        ? `Fly home from ${destination.airports[1]}`
        : i === 0
          ? `Land, check in, then ${b.name}`
          : `${a.name}, then ${b.name}`;
      return { n: day.n, dow: day.dow, num: day.num, label: day.label, place: day.place, what, stay: day.last ? 'Flight home' : `Stay: ${day.stay}` };
    }),
  };
}
