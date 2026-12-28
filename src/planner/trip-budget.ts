/**
 * What a trip costs on the ground, as a rough guide: rupees for one person
 * for one day, sharing a room, with the stay, food, getting around and
 * tickets. Flights and visas are not in it. These are our own estimates (see
 * the wiki page `concepts/trip-planner.md`), never a partner's price.
 */

import { destinations, partOf } from './planner.catalog.js';
import type { Answers } from './planner.types.js';

export type Level = Answers['budget'];
const levels: Level[] = ['Budget', 'Comfort', 'Luxury'];

/** Budget, Comfort, Luxury. */
const aDay: Record<string, [number, number, number]> = {
  Thailand: [3500, 8000, 20000],
  Indonesia: [2800, 6500, 16000],
  Malaysia: [2800, 6000, 15000],
  Vietnam: [2700, 5700, 14000],
  Japan: [7300, 13500, 26000],
  Korea: [6100, 11300, 22000],
  Andaman: [3500, 7000, 15000],
  Kerala: [2500, 5000, 13000],
  Nepal: [1500, 3700, 11000],
  Bhutan: [5500, 10500, 21000],
  Maldives: [6000, 15000, 50000],
  Mauritius: [5500, 10500, 25000],
  Philippines: [3500, 7500, 18000],
  Kazakhstan: [4500, 9000, 26000],
  Fiji: [7000, 15000, 35000],
  'Hong Kong': [7000, 14000, 32000],
  Macao: [6500, 13000, 30000],
  China: [4200, 8500, 22000],
  Georgia: [3200, 7000, 18000],
  Armenia: [3000, 6500, 16000],
  Azerbaijan: [3500, 7500, 19000],
  'Sri Lanka': [2800, 6200, 16000],
};

/** What an admin changed, by country. Filled by ControlsService. */
let changed: Record<string, [number, number, number]> = {};
export function setTripCosts(next: Record<string, [number, number, number]>) {
  changed = next;
}

/** Our figures before any change. */
export const baseCosts = (name: string) => aDay[name] ?? null;
const ratesFor = (name: string): [number, number, number] | undefined => changed[name] ?? aDay[name];

const rounded = (value: number, to: number) => Math.round(value / to) * to;

/** For the usual length of a trip there; null where we hold no figures. */
export function tripBudget(name: string) {
  const rates = ratesFor(name);
  const preset = destinations.find((row) => row.name === name);
  if (!rates || !preset) return null;
  const days = preset.stops.reduce((sum, st) => sum + st.nights, 0) + 1;
  return {
    days,
    levels: levels.map((level, i) => ({ level, perDay: rates[i], total: rounded(rates[i] * days, 1000) })),
  };
}

/** The part of a day that is not the stay: about half. For the money line of a trip. */
export function dailySpending(destination: string, level: Level) {
  const rates = ratesFor(destination) ?? ratesFor(partOf(destination)) ?? [4000, 8000, 18000];
  return rounded(rates[levels.indexOf(level)] / 2, 500);
}
