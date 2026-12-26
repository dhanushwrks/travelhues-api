import type { DayShape } from './plan-builder.js';
import type { Answers, PlanItem, PlanStop, TemplateDay, TemplateItem, TemplateStop, TripPlan, TripTemplate } from './planner.types.js';
import { moods } from './planner.types.js';

/** Plans a creator works on to publish. They are not trips anybody takes. */
export const isBuild = (plan: Pick<TripPlan, 'buildsTemplateId'>) => !!plan.buildsTemplateId;

const audience: Record<string, string> = { Couple: 'Couples', Family: 'Families' };

/** What the questions already say about the trip, in the words of the trip pages. */
export function describe(answers: Pick<Answers, 'who' | 'interests' | 'budget' | 'pace'>): Pick<TripTemplate, 'who' | 'mood' | 'styles'> {
  return {
    who: audience[answers.who] ?? answers.who,
    mood: moods.find((row) => row && answers.interests.includes(row)) ?? '',
    styles: [
      ...answers.interests.filter((row) => row === 'Food' || row === 'Nature'),
      ...(answers.pace === 'Relaxed' ? ['Slow'] : []),
      ...(answers.budget === 'Budget' ? ['Budget'] : answers.budget === 'Luxury' ? ['Splurge'] : []),
    ],
  };
}

/** Notes carry the creator's reels, things to buy and tips; where they came from says which. */
function kindOf(item: PlanItem): TemplateItem['kind'] | null {
  switch (item.kind) {
    case 'Sight':
      return 'Place';
    case 'Note':
      return item.source === 'reel' ? 'Reel' : item.source === 'partner' ? 'Buy' : 'Tip';
    case 'Stay':
      return null;
    default:
      return item.kind;
  }
}

const picturesOf = (row: PlanItem | undefined) => (row?.details?.photos?.length ? { photos: row.details.photos } : {});

/**
 * The plan as travellers will read it. Left out: prices, booking codes and
 * notes, the way from the creator's own home, and rides back to the stay, which
 * every traveller gets for the stay they pick.
 */
export function outline(stops: PlanStop[], items: PlanItem[], days: DayShape[], links: ReadonlyMap<string, string>, titles: Record<string, string> = {}): Pick<TripTemplate, 'places' | 'stops' | 'dayPlan' | 'reels'> {
  const stays = stops.map((_, i) => {
    const first = days.find((day) => day.stopIndex === i)?.n;
    return items.find((row) => row.kind === 'Stay' && row.day === first);
  });
  const names = stops.map((row, i) => (stays[i]?.title ?? row.stayName).replace(/, \d+ nights?$/, '').slice(0, 120));
  const dayPlan = days.map((day): TemplateDay => {
    const shown = items.filter((row) => row.day === day.n && !row.details?.leg && !row.details?.back).flatMap((row): TemplateItem[] => {
      const kind = kindOf(row);
      return kind ? [{ name: row.title, sub: row.sub, kind, ...(row.time ? { time: row.time } : {}), ...picturesOf(row), ...(row.details?.bookUrl ? { bookUrl: row.details.bookUrl } : {}) }] : [];
    });
    const stay = day.last ? '' : (names[day.stopIndex] ?? '');
    const named = titles[day.n];
    return { ...(named ? { named: true } : {}), title: named || shown.find((row) => row.kind === 'Place' || row.kind === 'Activity' || row.kind === 'Food')?.name || '', sub: stay ? `Stay: ${stay}` : '', place: day.place, stay, items: shown };
  });
  return {
    places: [...new Set(stops.map((row) => row.place))],
    stops: stops.map((row, i): TemplateStop => {
      // The link on the stay itself; before 2027 creators typed one for the place.
      const link = stays[i]?.details?.bookUrl ?? links.get(row.place) ?? '';
      return { place: row.place, nights: row.nights, stayName: names[i], stayPick: link ? 'own' : 'a', affiliateUrl: link, nightlyPaise: row.nightlyPaise, ...(row.country ? { country: row.country } : {}), ...(row.overnight ? { overnight: true } : {}), ...picturesOf(stays[i]) };
    }),
    dayPlan,
    reels: [...new Set(dayPlan.flatMap((day) => day.items.filter((row) => row.kind === 'Reel').map((row) => row.name)))].slice(0, 20),
  };
}
