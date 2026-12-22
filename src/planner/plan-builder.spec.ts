import { buildPlan, daysFromStops, draftPreview, fitNights, startFromMonth } from './plan-builder.js';
import type { Answers } from './planner.types.js';

const answers: Answers = {
  destination: 'Vietnam',
  month: 'Mar 2027',
  startDate: '',
  lengthLabel: '5 to 7 days',
  who: 'Couple',
  travellers: 2,
  budget: 'Comfort',
  pace: 'Balanced',
  interests: ['Food'],
};

describe('plan builder', () => {
  it('fits nights to the trip length and keeps a night at each stop', () => {
    expect(fitNights([2, 1, 3], 6)).toEqual([2, 1, 3]);
    expect(fitNights([2, 1, 3], 9).reduce((a, b) => a + b, 0)).toBe(9);
    const short = fitNights([2, 1, 3], 3);
    expect(short.reduce((a, b) => a + b, 0)).toBe(3);
    expect(Math.min(...short)).toBe(1);
  });

  it('starts on the 6th of the picked month', () => {
    expect(startFromMonth('Mar 2027')).toBe('2027-03-06');
  });

  it('makes one day per night plus the day home, each with its stay', () => {
    const days = daysFromStops(
      [
        { place: 'Hanoi', nights: 2, stayName: 'Hotel A' },
        { place: 'Hoi An', nights: 1, stayName: 'Hotel B' },
      ],
      '2027-03-06',
    );
    expect(days.map((d) => d.place)).toEqual(['Hanoi', 'Hanoi', 'Hoi An', 'Hoi An']);
    expect(days[3].last).toBe(true);
    expect(days[3].stay).toBe('None, flying home');
    expect(days[0].label).toBe('Sat 6 Mar');
  });

  it('builds a self plan with flights, a stay per stop and moves between stops', () => {
    const built = buildPlan({ ownerId: 'u', answers, mode: 'self', flights: 'attached', attachedStays: [0] });
    const nights = built.stops.reduce((a, s) => a + s.nights, 0);
    expect(nights).toBe(6);
    const stays = built.items.filter((i) => i.kind === 'Stay');
    expect(stays).toHaveLength(3);
    expect(stays[0].booking).toBe('attached');
    expect(stays[1].booking).toBe('to_book');
    expect(built.items.filter((i) => i.kind === 'Flight').every((i) => i.booking === 'attached')).toBe(true);
    expect(built.items.filter((i) => i.kind === 'Commute')).toHaveLength(2);
    expect(built.items.some((i) => i.source === 'ai')).toBe(false);
    expect(Math.max(...built.items.map((i) => i.day))).toBe(nights + 1);
  });

  it('fills days with places for an AI plan', () => {
    const built = buildPlan({ ownerId: 'u', answers, mode: 'ai' });
    expect(built.items.some((i) => i.source === 'ai')).toBe(true);
  });

  it('saves the same day plans the draft showed', () => {
    const thai = { ...answers, destination: 'Thailand' };
    const draft = draftPreview(thai);
    const { items } = buildPlan({ ownerId: 'u1', answers: thai, mode: 'ai' });
    for (const day of draft.days.slice(0, -1)) {
      const titles = items.filter((row) => row.day === day.n && row.source === 'ai').map((row) => row.title);
      expect(titles.length).toBeGreaterThan(0);
      for (const title of titles) expect(day.what).toContain(title);
    }
  });

  it('previews an AI draft without saving', () => {
    const draft = draftPreview(answers);
    expect(draft.headline).toMatch(/^6 nights in Vietnam/);
    expect(draft.days).toHaveLength(7);
  });
});
