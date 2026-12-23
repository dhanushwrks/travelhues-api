import { partnerLink, type PartnerLink } from '../partners/partner-links.js';
import { areas, directionsUrl } from './planner.areas.js';
import type { Answers, PlanItem } from './planner.types.js';

/** Getting to the airport a flight leaves from. */
export type AirportRide = {
  airport: { code: string; name: string };
  /** False: we guessed the airport, so the ticket has the last word. */
  sure: boolean;
  /** The usual advice: three hours before a flight abroad, two before one inside the country. */
  hoursBefore: 2 | 3;
  /** HH:MM, or '' when we do not know when the flight leaves. */
  beThereBy: string;
  /** Early flights: that is on the evening before. */
  dayBefore: boolean;
  /** Google Maps, from where the traveler is, or from the stay on the way home. */
  url: string;
  /** A ride that is on the day already. */
  itemId: string | null;
  bookAt: PartnerLink[];
};

/** City names for the airports flights leave from, the way people say them. */
const names: Record<string, string> = {
  BLR: 'Bengaluru', BOM: 'Mumbai', HYD: 'Hyderabad', DEL: 'Delhi', MAA: 'Chennai', COK: 'Kochi', CCU: 'Kolkata', AMD: 'Ahmedabad', PNQ: 'Pune', GOI: 'Goa', GOX: 'Goa Mopa', TRV: 'Thiruvananthapuram', CCJ: 'Kozhikode', IXZ: 'Port Blair',
  BKK: 'Bangkok Suvarnabhumi', DMK: 'Bangkok Don Mueang', CNX: 'Chiang Mai', KBV: 'Krabi', HKT: 'Phuket', USM: 'Koh Samui',
  HAN: 'Hanoi', DAD: 'Da Nang', HUI: 'Hue', SGN: 'Ho Chi Minh City', PQC: 'Phu Quoc',
  NRT: 'Tokyo Narita', HND: 'Tokyo Haneda', KIX: 'Osaka Kansai', HIJ: 'Hiroshima', CTS: 'Sapporo New Chitose',
  DPS: 'Bali', YIA: 'Yogyakarta', SUB: 'Surabaya', CGK: 'Jakarta', LOP: 'Lombok', LBJ: 'Labuan Bajo',
  KUL: 'Kuala Lumpur', PEN: 'Penang', LGK: 'Langkawi', ICN: 'Seoul Incheon', GMP: 'Seoul Gimpo', PUS: 'Busan', CJU: 'Jeju',
  KTM: 'Kathmandu', PKR: 'Pokhara', PBH: 'Paro', MLE: 'Malé', MRU: 'Mauritius', CEB: 'Cebu', MNL: 'Manila', ALA: 'Almaty', NAN: 'Nadi', HKG: 'Hong Kong', MFM: 'Macau', SIN: 'Singapore', DXB: 'Dubai',
};

const home = 'India';
const indian = new Set(['BLR', 'BOM', 'HYD', 'DEL', 'MAA', 'COK', 'CCU', 'AMD', 'PNQ', 'GOI', 'GOX', 'TRV', 'CCJ', 'IXZ']);
const abroad = new Map(Object.entries(areas).flatMap(([country, rows]) => rows.map((row) => [row.airport, country === 'Bali' ? 'Indonesia' : country] as const)));
const extra: Record<string, string> = { DMK: 'Thailand', HND: 'Japan', GMP: 'Korea' };
const countryOf = (code: string) => (indian.has(code) ? home : (extra[code] ?? abroad.get(code) ?? ''));

const code = (value = '') => (/^[A-Z]{3}$/.test(value) ? value : '');
const minutes = (time: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null);
const clock = (total: number) => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

/** Airports of a city by its name: "Bengaluru", or "Bangkok" with its two. */
const inCity = (city = '') => {
  const words = city.trim().toLowerCase();
  if (words.length < 3) return [];
  return Object.keys(names).filter((id) => names[id].toLowerCase() === words || names[id].toLowerCase().startsWith(`${words} `));
};

/**
 * Where a flight leaves from and goes to: what was typed or read, or what its
 * place in the trip says. `sure` is false when the start is only our guess.
 */
export function flightAirports(flight: PlanItem, trip: { homeAirport: string; first: boolean; last: boolean; there: string; back: string; /** In the middle of the trip: the airports of the two places. */ move?: { from: string; to: string } }) {
  const typed = /\b([A-Z]{3})\s*(?:to|-|–|→)\s*([A-Z]{3})\b/.exec(flight.title);
  const [start = '', end = ''] = flight.title.split(/\s+to\s+/i);
  const known = code(trip.homeAirport);
  const guess = trip.first ? known : trip.last ? code(trip.back) : code(trip.move?.from);
  const onTicket = code(flight.details?.from) || typed?.[1] || '';
  const city = inCity(flight.details?.from).concat(inCity(start));
  return {
    from: onTicket || (city.includes(guess) ? guess : city[0]) || guess,
    to: code(flight.details?.to) || typed?.[2] || inCity(end.split(',')[0])[0] || (trip.first ? code(trip.there) : trip.last ? known : code(trip.move?.to)),
    sure: !!onTicket || new Set(city).size === 1,
  };
}

export function transferLinks(airport: string, people: Pick<Answers, 'adults' | 'children' | 'infants'>, start = ''): PartnerLink[] {
  const search = { place: names[airport] ?? '', from: airport, ...(start ? { start } : {}), ...people };
  return [
    ...(indian.has(airport) ? partnerLink('savaari', 'transfer', 'Airport cabs across India, with a driver', search) : []),
    ...partnerLink('bookingtaxi', 'transfer', 'A driver waits for you, booked ahead', search),
  ];
}

/** The airport of a town in India they start from, or ''. */
export const homeAirportOf = (town: string) => inCity(town).find((id) => indian.has(id)) ?? '';
/** What people call the town of an airport. */
export const townOf = (airport: string) => (indian.has(airport) ? names[airport] : '');

/** A taxi all the way, from one town to another. */
export function longTaxi(from: string, people: Pick<Answers, 'adults' | 'children' | 'infants'>, start = ''): PartnerLink[] {
  return indian.has(from) ? partnerLink('savaari', 'transfer', 'Cabs from town to town, with a driver', { place: names[from], from, words: 'outstation', ...(start ? { start } : {}), ...people }) : [];
}

/** Whether a taxi is the one to the airport. Ours carry its code. */
const goesTo = (row: PlanItem, airport: string) => row.kind === 'Commute' && (row.details?.to === airport || /\bairport\b/i.test(row.title));

export function airportRide(flight: PlanItem, day: PlanItem[], airports: { from: string; to: string; sure: boolean }, trip: { stay: string; country: string; date: string; people: Pick<Answers, 'adults' | 'children' | 'infants'> }): AirportRide | null {
  const { from, to } = airports;
  const name = names[from];
  if (!name) return null;
  const inside = !!to && !!countryOf(from) && countryOf(from) === countryOf(to);
  const hoursBefore = inside ? 2 : 3;
  const leaves = minutes(flight.time);
  const there = leaves === null ? null : leaves - hoursBefore * 60;
  // The ride for a flight comes before it, and after any flight before that one.
  const at = day.indexOf(flight);
  const since = day.slice(0, at).findLastIndex((row) => row.kind === 'Flight');
  const ride = day.slice(since + 1, at).find((row) => goesTo(row, from));
  return {
    airport: { code: from, name },
    sure: airports.sure,
    hoursBefore,
    beThereBy: there === null ? '' : clock((there + 1440) % 1440),
    dayBefore: there !== null && there < 0,
    url: directionsUrl(indian.has(from) ? '' : [trip.stay, trip.country].filter(Boolean).join(', '), `${name} airport (${from})`),
    itemId: ride?.id ?? null,
    bookAt: ride && (ride.booking === 'booked' || ride.booking === 'attached') ? [] : transferLinks(from, trip.people, trip.date),
  };
}

/** The airport a ride goes to, when it is one of ours. */
export const rideAirport = (row: PlanItem) => (row.kind === 'Commute' && names[row.details?.to ?? ''] ? row.details.to! : '');
