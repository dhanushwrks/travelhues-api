import { monthNames } from '../month-guides/choose.js';
import type { Climate } from '../month-guides/month-guides.types.js';

export const levels = ['best', 'good', 'fair', 'poor'] as const;
export type Level = (typeof levels)[number];

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Several places of one country as one: the mean of each month. */
export function together(climates: Climate[]): Climate | null {
  if (!climates.length) return null;
  const by = (key: keyof Climate) => monthNames.map((_, m) => Math.round(mean(climates.map((row) => row[key][m])) * 10) / 10);
  return { rain: by('rain'), high: by('high'), low: by('low') };
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** 1: dry, and between 20 and 32° by day. */
function pleasant({ rain, high }: Climate, m: number) {
  return 0.55 * clamp(1 - (rain[m] - 1.5) / 7) + 0.45 * (high[m] < 20 ? clamp((high[m] - 2) / 18) : clamp(1 - (high[m] - 32) / 8));
}

/** How pleasant each month is, from the numbers alone. The best ones are those close to the very best. */
export function monthLevels(climate: Climate): Level[] {
  const scores = monthNames.map((_, m) => pleasant(climate, m));
  const top = Math.max(...scores);
  return scores.map((score) => (score >= top - 0.12 && score >= 0.6 ? 'best' : score >= 0.65 ? 'good' : score >= 0.5 ? 'fair' : 'poor'));
}

/** The months a source calls best win from the numbers, unless those say it is a bad time there. */
export function withBest(of: Level[], months: number[]): Level[] {
  return of.map((level, m) => (months.includes(m + 1) && level !== 'poor' ? 'best' : level === 'best' ? 'good' : level));
}

/** "November to March" or "April to May and October", from the best months. */
export function bestWords(of: Level[]): string {
  const on = of.map((level) => level === 'best');
  const count = on.filter(Boolean).length;
  if (!count) return '';
  if (count === 12) return 'All year';
  const spans: string[] = [];
  for (let m = 0; m < 12; m += 1) {
    if (!on[m] || on[(m + 11) % 12]) continue;
    let end = m;
    while (on[(end + 1) % 12]) end += 1;
    spans.push(end === m ? monthNames[m] : `${monthNames[m]} to ${monthNames[end % 12]}`);
  }
  return spans.join(' and ');
}
