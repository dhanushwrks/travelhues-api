import { directionsUrl } from './planner.areas.js';
import { countryName, ourName } from './country-names.js';
import { codeOf } from './entry-rules.js';
import { leavesFrom, nightsIn, type RouteStop } from './trip-route.js';
import type { ItemKind, PlanItem } from './planner.types.js';

/**
 * The journey from home to the first place, and from the last place back.
 * Abroad that is a flight. Inside India it can also be a train, a bus, their
 * own car or a taxi. It sits on the trip as an item with `details.leg` until a
 * real ticket for that day takes its place.
 */
export const travelModes = ['Flight', 'Train', 'Bus', 'Drive', 'Taxi'] as const;
export type TravelMode = (typeof travelModes)[number];
export const legNames = ['there', 'home'] as const;
export type Leg = (typeof legNames)[number];
/** `Night`: they land after midnight, or leave late in the evening. */
export const dayParts = ['Morning', 'Afternoon', 'Evening', 'Night'] as const;
export type DayPart = (typeof dayParts)[number] | '';

/** What the traveler said about it. Everything can be empty: not sure yet. */
export type Getting = { from: string; mode: TravelMode | ''; arrive: DayPart; leave: DayPart; /** They leave home on day 1 and get there on day 2. */ overnight?: boolean };
/** One way to go, with the usual time in words. */
export type Way = { mode: TravelMode; about: string };
export type LegChoice = { mode: TravelMode; ways: Way[] };
export type Journey = Record<Leg, LegChoice>;

const kinds: Record<TravelMode, ItemKind> = { Flight: 'Flight', Train: 'Train', Bus: 'Commute', Drive: 'Commute', Taxi: 'Commute' };

/** States, cities and places people type. Anywhere else, the AI says whether it is in India. */
const indian = new Set(
  `andaman|andaman and nicobar|andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal|himachal pradesh|jammu|jammu and kashmir|jharkhand|karnataka|kashmir|kerala|ladakh|lakshadweep|madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|orissa|puducherry|pondicherry|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|uttar pradesh|uttarakhand|west bengal
|agra|ahmedabad|ajmer|alibaug|alleppey|amritsar|aurangabad|auli|ayodhya|badami|bengaluru|bangalore|bhopal|bhubaneswar|bikaner|bir billing|calicut|chandigarh|chennai|cherrapunji|chikmagalur|chikkamagaluru|chopta|coimbatore|coonoor|coorg|kodagu|dalhousie|darjeeling|dehradun|delhi|new delhi|dharamshala|digha|dwarka|gangtok|gokarna|gulmarg|guwahati|hampi|haridwar|havelock|hyderabad|indore|jaipur|jaisalmer|jim corbett|jodhpur|kanha|kanyakumari|kasauli|kasol|kaziranga|khajuraho|khandala|kochi|cochin|kodaikanal|kolkata|konark|kovalam|kozhikode|kutch|leh|lonavala|lucknow|madurai|mahabaleshwar|mahabalipuram|manali|mangalore|matheran|mathura|mcleodganj|mount abu|mumbai|munnar|mussoorie|mysore|mysuru|nainital|nashik|neil island|ooty|pahalgam|panchgani|port blair|pune|puri|pushkar|rameswaram|ranthambore|rishikesh|shillong|shimla|shirdi|somnath|spiti|spiti valley|srinagar|tawang|thekkady|tirupati|trivandrum|thiruvananthapuram|udaipur|udupi|ujjain|varanasi|varkala|vizag|visakhapatnam|vrindavan|wayanad|yercaud|zanskar`
    .split('|')
    .map((name) => name.trim()),
);

export function inIndia(name: string) {
  const place = name.trim();
  if (codeOf(place) === 'IN') return true;
  return /\bindia\b/i.test(place) || place.toLowerCase().split(/,|&|\band\b/).concat(place.toLowerCase()).some((part) => indian.has(part.trim()));
}

/** The country a trip's place is in, to group by: India for Kerala, Indonesia for Bali, United Arab Emirates for Dubai. */
export const homeCountry = (place: string) => (inIndia(place) ? 'India' : countryName(codeOf(place)) || ourName(place));

/** Nothing but a flight gets to the islands in a day. */
const island = /andaman|nicobar|lakshadweep|port blair|havelock|neil island/i;

export const modesTo = (destination: string, india: boolean): TravelMode[] => (india && !island.test(destination) ? [...travelModes] : ['Flight']);

const plain: Record<TravelMode, string> = {
  Flight: 'Compare times before you book',
  Train: 'Look up trains and times before you book',
  Bus: 'Look up buses and times before you book',
  Drive: 'See the road and the time on Google Maps',
  Taxi: 'Agree the fare and the return before you go',
};

/** Every way there is, in our order, with what the AI knows of it. */
export function waysFor(modes: TravelMode[], known: Way[]): Way[] {
  const about = new Map(known.map((row) => [row.mode, row.about.replace(/[\s.,;]+$/, '')]));
  return modes.map((mode) => ({ mode, about: about.get(mode) || plain[mode] }));
}

export function legChoice(ways: Way[], asked: TravelMode | '', best: TravelMode | '' = ''): LegChoice {
  const has = (mode: TravelMode | '') => !!mode && ways.some((row) => row.mode === mode);
  return { mode: has(asked) ? (asked as TravelMode) : has(best) ? (best as TravelMode) : ways[0].mode, ways };
}

const by: Record<TravelMode, string> = { Flight: '', Train: ' by train', Bus: ' by bus', Drive: ' by car', Taxi: ' by taxi' };

export function legTitle(leg: Leg, mode: TravelMode, from: string, place: string) {
  if (from) return `${leg === 'there' ? `${from} to ${place}` : `${place} to ${from}`}${by[mode]}`.slice(0, 160);
  return leg === 'there' ? `${mode} to ${place}` : `${mode} home`;
}

function legWhen(leg: Leg, part: DayPart, overnight: boolean) {
  if (leg === 'home') return part === 'Night' ? 'leave late in the evening, home the next day' : part ? `leave in the ${part.toLowerCase()}` : '';
  const time = part === 'Night' ? 'after midnight' : part ? `in the ${part.toLowerCase()}` : '';
  return overnight ? `overnight, arrive the next day${time && ` ${time}`}` : time && `arrive ${time}`;
}

/** What the item on the trip says for one way of going. */
export function legItem(leg: Leg, way: Way, at: { from: string; place: string; part: DayPart; overnight?: boolean }) {
  const when = legWhen(leg, at.part, at.overnight ?? false);
  const sub = [way.about, when].filter(Boolean).join(', ');
  return { mode: way.mode, kind: kinds[way.mode], title: legTitle(leg, way.mode, at.from, at.place), sub: sub.charAt(0).toUpperCase() + sub.slice(1) };
}

/** Both legs as the app shows them in a draft: every way, and the one we picked. */
export function journeyView(journey: Journey, getting: Getting, route: RouteStop[]) {
  const view = (leg: Leg) => ({
    mode: journey[leg].mode,
    ways: journey[leg].ways.map((way) => ({ ...legItem(leg, way, { from: getting.from, place: (leg === 'there' ? route[0] : leavesFrom(route))?.place ?? '', part: leg === 'there' ? getting.arrive : getting.leave, overnight: !!route[0]?.overnight }), about: way.about })),
  });
  return { there: view('there'), home: view('home') };
}

/** The items to save with a new plan. */
export function legSeeds(journey: Partial<Journey>, getting: Getting, route: RouteStop[]) {
  const last = nightsIn(route) + 1;
  const overnight = !!route[0]?.overnight;
  return legNames.flatMap((leg) => {
    const choice = journey[leg];
    if (!choice) return [];
    const place = (leg === 'there' ? route[0] : leavesFrom(route))?.place ?? '';
    const part = leg === 'there' ? getting.arrive : getting.leave;
    const way = choice.ways.find((row) => row.mode === choice.mode) ?? { mode: choice.mode, about: plain[choice.mode] };
    const { kind, title, sub } = legItem(leg, way, { from: getting.from, place, part, overnight });
    return [{ day: leg === 'there' ? 1 : last, time: '', kind, title, sub, pricePaise: 0, booking: 'none' as const, source: 'plan' as const, details: { leg, mode: choice.mode, ways: choice.ways, home: getting.from, part, ...(leg === 'there' && overnight ? { overnight } : {}) } }];
  });
}

/** How many days after it leaves a journey arrives: said, or read from an arrival at an earlier hour. */
export function landsAfter(row: Pick<PlanItem, 'kind' | 'time' | 'details'>) {
  if (!['Flight', 'Train', 'Ferry', 'Commute'].includes(row.kind)) return 0;
  const { arriveDay, arrive, overnight, leg, part } = row.details ?? {};
  // Leaving for home late in the evening: they are home the next day.
  return arriveDay ?? (overnight || (leg === 'home' && part === 'Night') || (row.time && arrive && arrive < row.time) ? 1 : 0);
}

const held = (row: PlanItem) => row.booking === 'booked' || row.booking === 'attached';
export const isLeg = (row: PlanItem) => !!row.details?.leg;
/** On the trip as an intention: nothing is booked for it yet. */
export const openLeg = (row: PlanItem) => isLeg(row) && !held(row);
/** Settled: booked, or their own car. */
export const legDone = (row: PlanItem) => isLeg(row) && (held(row) || row.details.mode === 'Drive');

/** A real ticket for the way there or back. Only inside India can that be a train or a bus. */
export function isTicket(row: PlanItem, india: boolean) {
  if (isLeg(row) || row.source === 'ai') return false;
  if (row.kind === 'Flight') return true;
  return india && (row.kind === 'Train' || (row.kind === 'Commute' && held(row) && /\bbus\b/i.test(row.title) && !/airport|shuttle/i.test(row.title)));
}

/** A flight, a train, a ferry or a night bus: what takes them away, not a taxi. */
export const takesAway = (row: { kind: string; title: string }) => ['Flight', 'Train', 'Ferry'].includes(row.kind) || (row.kind === 'Commute' && /\bbus\b/i.test(row.title) && !/airport|shuttle/i.test(row.title));

/** One that leaves before this belongs to the night before: nobody takes a hotel for it. */
export const nightUntil = '05:00';
export const leavesInTheNight = (row: { kind: string; title: string; time: string }) => takesAway(row) && !!row.time && row.time < nightUntil;

/** What they leave with in the night after day `n`. It is on the next day, by its date. */
export const nightRide = (items: PlanItem[], n: number) => items.find((row) => row.day === n + 1 && row.source !== 'ai' && leavesInTheNight(row));

/** Leaves out a planned journey once its ticket is there, and keeps the arrival first and the way home last. */
export function withTickets(items: PlanItem[]) {
  // The way home can leave after midnight, on the day after the last one.
  const shown = items.filter((row) => !openLeg(row) || !items.some((other) => (other.day === row.day || (row.details.leg === 'home' && other.day === row.day + 1)) && isTicket(other, (row.details.ways?.length ?? 0) > 1)));
  const rank = (row: PlanItem) => (isLeg(row) && !row.time ? (row.details.leg === 'there' ? -1 : 1) : 0);
  return shown.sort((a, b) => a.day - b.day || rank(a) - rank(b) || a.position - b.position);
}

/** Where to look it up: the road or the timetable on Google Maps. A flight has its booking sites. */
export function legMap(row: PlanItem, place: string, country: string) {
  const { mode, leg, home = '' } = row.details;
  if (!mode || mode === 'Flight') return '';
  const there = [place, country === place ? '' : country].filter(Boolean).join(', ');
  const [from, to] = leg === 'there' ? [home, there] : [there, home];
  return to ? directionsUrl(from, to, mode === 'Train' || mode === 'Bus' ? 'transit' : 'driving') : '';
}
