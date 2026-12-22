import { partnerLink, type PartnerLink, type Search } from '../partners/partner-links.js';
import { areaNamed } from './planner.areas.js';
import { destinationFor } from './planner.catalog.js';
import { addDays } from './plan-builder.js';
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

export function flightOptions(answers: Answers, from: string) {
  const destination = destinationFor(answers.destination);
  const to = code(areaNamed(answers.areas[0] ?? '')?.airport) || code(destination.airports[0]);
  const back = code(areaNamed(answers.areas.at(-1) ?? '')?.airport) || code(destination.airports[1]);
  const specific = answers.dateMode === 'specific';
  const links = flightLinks({
    destination: answers.destination,
    from,
    to,
    ...(specific ? { start: answers.startDate, end: addDays(answers.startDate, answers.days - 1) } : { month: answers.startDate.slice(0, 7) }),
    ...people(answers),
    business: answers.budget === 'Luxury',
  });
  return { from, to, back, links, options: [] };
}

export function stayOptions(place: string, answers: Answers, checkIn: string, nights: number) {
  const links = stayLinks({ place, destination: destinationFor(answers.destination).name, ...(checkIn ? { start: checkIn, end: addDays(checkIn, nights) } : {}), ...people(answers) });
  return { place, nights, links, options: [] };
}
