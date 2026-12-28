import { visitKinds } from './trip-mode.js';
import type { ItemVisit, PlanItem } from './planner.types.js';

/** What is known about one day, for the words of its journal. */
export type JournalDay = {
  n: number;
  label: string;
  place: string;
  /** What they went to, in order. */
  did: string[];
  /** Flights, trains and ferries of the day. */
  rides: string[];
  stay: string;
  /** Their own notes on the day. */
  notes: string[];
  /** What they wrote under their photos. */
  captions: string[];
};

const link = /https?:\/\//i;

/**
 * Only what they put on the day themselves. Once they ticked something, what
 * is not ticked may not have happened. Codes, prices and notes on a booking
 * never go in.
 */
export function factsOf(day: { n: number; label: string; place: string }, items: PlanItem[], visits: ReadonlyMap<string, ItemVisit['state']>, stay: string, captions: string[]): JournalDay {
  const on = items.filter((row) => row.day === day.n && visits.get(row.id) !== 'skipped' && !link.test(row.title));
  const places = on.filter((row) => visitKinds.has(row.kind));
  const ticked = places.filter((row) => visits.get(row.id) === 'visited');
  return {
    ...day,
    did: (ticked.length ? ticked : places).map((row) => row.title),
    rides: on.filter((row) => row.kind === 'Flight' || row.kind === 'Train' || row.kind === 'Ferry').map((row) => row.title),
    stay,
    notes: on.filter((row) => row.kind === 'Note').map((row) => row.title),
    captions: captions.filter(Boolean),
  };
}

export const hasFacts = (day: JournalDay) => day.did.length + day.rides.length + day.notes.length + day.captions.length > 0;

/** "Wat Pho, Chinatown and Jay Fai" */
const joined = (rows: string[]) => (rows.length < 2 ? (rows[0] ?? '') : `${rows.slice(0, -1).join(', ')} and ${rows.at(-1)}`);

/** Without the AI: a plain sentence to start from. */
export function plainLine(day: JournalDay): string {
  const what = day.did.slice(0, 5);
  const lines = [
    what.length ? `${day.place ? `${day.place}: ` : ''}${joined(what)}.` : '',
    !what.length && day.rides.length ? `${joined(day.rides.slice(0, 2))}.` : '',
    !what.length && !day.rides.length ? `${(day.captions[0] ?? day.notes[0] ?? '').replace(/[.\s]+$/, '')}.` : '',
    day.stay ? `Slept at ${day.stay}.` : '',
  ];
  return lines.filter((row) => row.length > 1).join(' ').slice(0, 500);
}

/** Prices, codes and links a model should not have written. */
export const cleanLine = (line: string) => line.replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 500);
