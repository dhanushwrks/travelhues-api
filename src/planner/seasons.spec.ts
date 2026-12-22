import { destinations } from './planner.catalog.js';
import { seasonCards, seasons } from './seasons.js';

describe('seasons on Home', () => {
  const ids = (day: string) => seasonCards(day, 20).map((row) => row.id);

  it('leads with the blossoms in winter, priced and dated', () => {
    const [first] = seasonCards('2026-12-22');
    expect(first).toMatchObject({
      title: 'Plan your trip to Japan to see the cherry blossoms',
      start: '2027-03-27',
      end: '2027-04-03',
      days: 8,
      from: 58000,
    });
  });

  it('drops a season once it is too late, and brings it back next year', () => {
    expect(ids('2027-03-01')).toContain('japan-blossom');
    expect(ids('2027-04-02')).not.toContain('japan-blossom');
    expect(ids('2027-12-01')).toContain('japan-blossom');
    expect(ids('2027-03-28')).not.toContain('songkran');
  });

  it('starts a running season as soon as one can go, across the new year too', () => {
    const sea = seasonCards('2027-01-05', 20).find((row) => row.id === 'andaman-sea');
    expect(sea?.start).toBe('2027-01-26');
    expect(ids('2027-04-10')).not.toContain('andaman-sea');
  });

  it('shows moving festivals only in a year we have dates for', () => {
    expect(ids('2027-01-05')).toContain('paro-tshechu');
    expect(ids('2028-01-05')).not.toContain('paro-tshechu');
  });

  it('always has something to show, for places we can plan', () => {
    for (const season of seasons) expect(destinations.some((row) => row.name === season.country)).toBe(true);
    for (let m = 1; m <= 12; m += 1) {
      const day = `2027-${String(m).padStart(2, '0')}-15`;
      const cards = seasonCards(day);
      expect(cards.length).toBeGreaterThanOrEqual(3);
      for (const card of cards) expect(card.start > day && card.end > card.start).toBe(true);
    }
  });
});
