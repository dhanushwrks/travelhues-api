import { seasons } from '../planner/seasons.js';
import type { Climate } from './month-guides.types.js';
import type { GuidePlace } from './places.js';
import type { Reads } from './sources.js';

/** What we know of a place before choosing. `reads`: of its Wikipedia article, the last four weeks and the four before. */
export type Candidate = { place: GuidePlace; climate: Climate; reads: Reads | null };
export type Choice = Candidate & { score: number; reason: string; growth: number | null };

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** 1 is dry and warm, 0 is a wash-out or freezing. */
export function weatherScore(climate: Climate, month: number) {
  const rain = climate.rain[month];
  const high = climate.high[month];
  const dry = clamp(1 - (rain - 1.5) / 7);
  const warm = high < 20 ? clamp((high - 4) / 16) : clamp(1 - (high - 33) / 7);
  // Its own better months count too: a place is not "best" in its wettest one.
  const wetter = climate.rain.filter((mm) => mm > rain).length / 11;
  return 0.5 * dry + 0.25 * warm + 0.25 * wetter;
}

export function weatherWords(climate: Climate, month: number) {
  const rain = climate.rain[month];
  const sky = rain <= 1.5 ? 'Dry' : rain <= 4 ? 'A little rain' : rain <= 8 ? 'Showers most days' : 'Very wet';
  return `${sky}, about ${Math.round(climate.high[month])}° by day`;
}

/** Said from the numbers, so it needs no AI. Null unless it is among the four driest months. */
export function dryLine(climate: Climate, month: number) {
  const { rain } = climate;
  if (rain.filter((mm) => mm < rain[month]).length > 3) return null;
  const wettest = rain.indexOf(Math.max(...rain));
  if (rain[wettest] < rain[month] * 2) return null;
  return { title: 'One of the driest months', text: `About ${rain[month]} mm of rain a day in ${monthNames[month]}, against ${rain[wettest]} mm in ${monthNames[wettest]}.` };
}

/** Percent more or fewer reads than four weeks before. Null when too few people read it to say. */
export function growthOf(reads: Candidate['reads']) {
  if (!reads || reads.before < 300 || reads.now < 300) return null;
  return Math.round((reads.now / reads.before - 1) * 100);
}

/** Our own dated reasons to go, when they fall in this month. With `place`: only those that happen there. */
export function seasonsIn(land: string, month: string, place = '') {
  const names = land === 'Indonesia' ? ['Indonesia', 'Bali'] : [land];
  const [year, m] = month.split('-').map(Number);
  return seasons.filter((row) => {
    if (!names.includes(row.country) || (place && row.places && !row.places.includes(place))) return false;
    // Short enough to be an event, not a dry season.
    if (row.on) return row.on.some((dates) => dates.from.slice(0, 7) <= month && dates.to.slice(0, 7) >= month);
    const { from, to } = row.every!;
    const days = (Date.parse(`${to < from ? year + 1 : year}-${to}`) - Date.parse(`${year}-${from}`)) / 86_400_000;
    return days < 60 && Number(from.slice(0, 2)) <= m && Number(to.slice(0, 2)) >= m;
  });
}

/** Places of one country. Thailand has the most to offer in the app: trips, creators and bookings. */
const room = (land: string) => (land === 'Thailand' ? 4 : 3);
/** Of those, beaches or not: a country should show more than one side. */
const perKind = 2;

/** The best places for a month ("2027-01"): weather first, then what people read about and what is on. */
export function choose(candidates: Candidate[], month: string, max = 12): Choice[] {
  const m = Number(month.slice(5)) - 1;
  const scored = candidates.map((row): Choice => {
    const growth = growthOf(row.reads);
    const known = row.reads ? clamp((Math.log10(Math.max(1, row.reads.now)) - 3) / 2) : 0;
    const event = seasonsIn(row.place.land, month, row.place.name).length > 0;
    const score = 3 * weatherScore(row.climate, m) + (growth === null ? 0 : clamp((growth + 20) / 80)) + 0.5 * known + (event ? 0.5 : 0);
    const reason = [weatherWords(row.climate, m), growth !== null && growth >= 15 ? `${growth}% more people reading about it` : ''].filter(Boolean).join(', ');
    return { ...row, score, reason, growth };
  });
  const chosen: Choice[] = [];
  for (const row of scored.sort((a, b) => b.score - a.score)) {
    const same = chosen.filter((other) => other.place.land === row.place.land);
    // Rained out is never "best", however few places are left.
    if (row.climate.rain[m] > 8 || same.length >= room(row.place.land) || same.filter((other) => other.place.beach === row.place.beach).length >= perKind) continue;
    chosen.push(row);
    if (chosen.length === max) break;
  }
  return chosen;
}

/** The month after the one `today` (YYYY-MM-DD) is in. */
export function comingMonth(today: string) {
  const [y, m] = today.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** "2027-01" and the months after it. */
export function monthAfter(month: string, steps = 1) {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + steps;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`;
}

export const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month: string) => monthNames[Number(month.slice(5)) - 1];
