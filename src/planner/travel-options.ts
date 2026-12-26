import { partnerLink, type PartnerLink, type Search } from '../partners/partner-links.js';
import { areaNamed, islandNamed } from './planner.areas.js';
import { destinationFor } from './planner.catalog.js';
import { addDays, placesOf } from './plan-builder.js';
import { leavesFrom } from './trip-route.js';
import type { Answers } from './planner.types.js';

/**
 * Where to look for flights and stays, with the traveler's airports, dates and
 * people filled in. No fares or hotels of our own: live prices are only right
 * on the partner's page. `options` stays empty for apps from before December
 * 2026, which listed samples there.
 */

const code = (value: string | undefined) => (value && /^[A-Z]{3}$/.test(value) ? value : '');
const people = (answers: Answers) => ({ adults: answers.adults, children: answers.children, infants: answers.infants });

export function flightLinks(search: Search): PartnerLink[] {
  const route = search.from && search.to ? `${search.from} to ${search.to}` : 'Search any route';
  return [
    ...partnerLink('aviasales', 'flight', `${route}, many booking sites compared`, search),
    ...partnerLink('skyscanner', 'flight', `${route}, airlines and agents`, search),
    ...partnerLink('tripcom', 'flight', `${route}, prices in rupees`, search),
  ];
}

export function stayLinks(search: Search): PartnerLink[] {
  const where = search.place || search.destination;
  return [...partnerLink('booking', 'stay', `Hotels, apartments and hostels in ${where}`, search), ...partnerLink('tripcom', 'stay', `Hotels and resorts in ${where}`, search)];
}

/** The airport for a place: its own, or the main one of its country. */
export function airportOf(place: string, country: string) {
  return code((areaNamed(place, country) ?? islandNamed(place, country))?.airport) || code(destinationFor(country).airports[0]);
}

/**
 * Flights there and back. One country with one airport is a return ticket.
 * Landing in Seoul and flying home from Macao is two: `leg` picks which one.
 */
export function flightOptions(answers: Answers, from: string, leg: 'there' | 'home' = 'there') {
  const places = placesOf(answers);
  const first = places[0];
  const last = leavesFrom(places.map((row) => ({ ...row, nights: row.nights ?? 1 })));
  const lands = answers.countries ?? [];
  const destination = destinationFor(answers.destination);
  const to = first ? airportOf(first.place, first.country) : code(destination.airports[0]);
  const back = last ? airportOf(last.place, last.country) : lands.length > 1 ? code(destinationFor(lands.at(-1)!).airports[1]) : code(destination.airports[1]);
  const specific = answers.dateMode === 'specific';
  const end = addDays(answers.startDate, answers.days - 1);
  const single = to !== back || lands.length > 1;
  const home = single && leg === 'home';
  const links = flightLinks({
    destination: home ? 'India' : answers.destination,
    from: home ? back : from,
    to: home ? from : to,
    ...(!specific ? { month: answers.startDate.slice(0, 7) } : home ? { start: end } : { start: answers.startDate, ...(single ? {} : { end }) }),
    ...people(answers),
    business: answers.budget === 'Luxury',
  });
  return { from, to, back, links, options: [] };
}

/** One flight in the middle of a trip. */
export function hopLinks(from: { place: string; country: string }, to: { place: string; country: string }, answers: Answers, date: string) {
  const ends = { from: airportOf(from.place, from.country), to: airportOf(to.place, to.country) };
  if (!ends.from || !ends.to || ends.from === ends.to) return [];
  return flightLinks({ destination: to.country, ...ends, ...(date ? { start: date } : { month: answers.startDate.slice(0, 7) }), ...people(answers), business: answers.budget === 'Luxury' });
}

export function stayOptions(place: string, answers: Answers, checkIn: string, nights: number) {
  const links = stayLinks({ place, destination: placesOf(answers).find((row) => row.place === place)?.country || destinationFor(answers.destination).name, ...(checkIn ? { start: checkIn, end: addDays(checkIn, nights) } : {}), ...people(answers) });
  return { place, nights, links, options: [] };
}
