/**
 * Reasons to go now: cherry blossoms, festivals, the clear months. Home shows
 * the ones a traveler can still plan for, with a rough starting cost.
 *
 * Dates are when it usually happens. Festivals on a lunar calendar are listed
 * year by year, only once a date is published, and say it can still move.
 * Sources and the date they were read: wiki `concepts/trip-planner.md`.
 */

import { addDays } from './plan-builder.js';
import { destinationFor } from './planner.catalog.js';
import { tripBudget } from './trip-budget.js';

export type Season = {
  id: string;
  country: string;
  /** Where in the country, when it is not everywhere. */
  places?: string[];
  /** Reads on after "Plan your trip to Japan ". */
  why: string;
  when: string;
  cover?: string;
  /** Month and day, every year. `to` before `from` runs into the next year. */
  every?: { from: string; to: string; start: string };
  /** Full dates, for festivals that move. */
  on?: { from: string; to: string; start: string }[];
};

/** The best known first: that is the order on Home. */
export const seasons: Season[] = [
  { id: 'japan-blossom', country: 'Japan', places: ['Tokyo', 'Hakone', 'Kyoto', 'Osaka', 'Nara', 'Hiroshima'], cover: 'sakura', why: 'to see the cherry blossoms', when: 'Usually late March to early April', every: { from: '03-22', to: '04-08', start: '03-27' } },
  { id: 'songkran', country: 'Thailand', cover: 'songkran', why: 'for Songkran, the water festival', when: '13 to 15 April', every: { from: '04-13', to: '04-15', start: '04-11' } },
  { id: 'paro-tshechu', country: 'Bhutan', why: 'for the masked dances of Paro', when: '18 to 22 March, dates can still move', on: [{ from: '2027-03-18', to: '2027-03-22', start: '2027-03-17' }] },
  { id: 'nepal-rhododendron', country: 'Nepal', cover: 'rhododendron', why: 'to walk under red rhododendrons', when: 'Usually mid March to mid April', every: { from: '03-15', to: '04-15', start: '03-28' } },
  { id: 'korea-blossom', country: 'Korea', cover: 'sakura', why: 'to see Seoul in blossom', when: 'Usually early April', every: { from: '04-01', to: '04-14', start: '04-03' } },
  { id: 'kazakhstan-tulips', country: 'Kazakhstan', cover: 'tulips', why: 'to find wild tulips in the hills', when: 'Usually late April to mid May', every: { from: '04-18', to: '05-20', start: '04-26' } },
  { id: 'onam', country: 'Kerala', why: 'for Onam, the harvest festival', when: 'Main day 12 September', on: [{ from: '2027-09-03', to: '2027-09-13', start: '2027-09-09' }] },
  { id: 'loy-krathong', country: 'Thailand', cover: 'lanterns', why: 'for the lanterns of Loy Krathong', when: 'Around 13 November, dates can still move', on: [{ from: '2027-11-13', to: '2027-11-14', start: '2027-11-11' }] },
  { id: 'japan-autumn', country: 'Japan', places: ['Tokyo', 'Hakone', 'Kyoto', 'Osaka', 'Nara', 'Hiroshima'], cover: 'autumn', why: 'to see the red maples', when: 'Usually late November to early December', every: { from: '11-20', to: '12-10', start: '11-27' } },
  { id: 'korea-autumn', country: 'Korea', cover: 'autumn', why: 'for the autumn colours', when: 'Usually late October to early November', every: { from: '10-22', to: '11-12', start: '10-28' } },
  { id: 'nepal-clear', country: 'Nepal', why: 'to see the Himalayas at their clearest', when: 'October and November', every: { from: '10-05', to: '11-25', start: '10-12' } },
  { id: 'bali-dry', country: 'Indonesia', why: 'for Bali in its sunny months', when: 'May to September', every: { from: '05-01', to: '09-30', start: '05-16' } },
  { id: 'andaman-sea', country: 'Andaman', why: 'to snorkel in calm, clear water', when: 'November to April', every: { from: '11-01', to: '04-20', start: '11-14' } },
  { id: 'el-nido', country: 'Philippines', why: 'to island hop around El Nido', when: 'December to April', every: { from: '12-01', to: '04-15', start: '12-05' } },
  { id: 'mirissa-whales', country: 'Sri Lanka', places: ['Mirissa', 'Galle'], why: 'to look for blue whales off Mirissa', when: 'December to March', every: { from: '12-05', to: '03-31', start: '12-12' } },
  { id: 'arugam-surf', country: 'Sri Lanka', places: ['Arugam Bay', 'Trincomalee'], why: 'for the sunny east coast', when: 'May to September', every: { from: '05-01', to: '09-30', start: '05-14' } },
];

/** Long enough to book sensibly, near enough to picture. */
const soonest = 21;
const furthest = 160;

function occurrences(season: Season, year: number) {
  if (season.on) return season.on;
  const { from, to, start } = season.every!;
  return [year - 1, year, year + 1].map((y) => ({ from: `${y}-${from}`, to: `${to < from ? y + 1 : y}-${to}`, start: `${y}-${start}` }));
}

/** What to show on Home today. A season already running starts as soon as one can sensibly go. */
export function seasonCards(today = new Date().toISOString().slice(0, 10), max = 8) {
  const early = addDays(today, soonest);
  const late = addDays(today, furthest);
  return seasons.flatMap((season) => {
    const budget = tripBudget(season.country);
    if (!budget) return [];
    const next = occurrences(season, Number(today.slice(0, 4)))
      .map((row) => ({ ...row, start: row.start < early ? early : row.start }))
      .find((row) => row.start <= row.to && row.start <= late);
    if (!next) return [];
    return [
      {
        id: season.id,
        country: season.country,
        title: `Plan your trip to ${season.country} ${season.why}`,
        when: season.when,
        cover: season.cover ?? destinationFor(season.country).cover,
        start: next.start,
        end: addDays(next.start, budget.days - 1),
        days: budget.days,
        // Our own rough guide for one person at the Budget level, without flights.
        from: budget.levels[0].total,
      },
    ];
  }).slice(0, max);
}
