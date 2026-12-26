import { execFileSync } from 'node:child_process';
import { guidePlaces, islands } from '../month-guides/places.js';
import { bestWords, monthLevels, withBest, type Level } from './best-months.js';
import { PlaceContent, slug } from './place-content.js';
import { StatesService } from './states.js';

const content = new PlaceContent();

describe('the guides in content/', () => {
  it('follow the rules of the checker', () => {
    // It prints what is wrong and fails when something is.
    expect(execFileSync('node', ['scripts/check-place-guides.mjs'], { encoding: 'utf8' })).not.toContain('\n  ');
  });

  it('belong to places we know, with their weather', () => {
    const known = new Set([...guidePlaces, ...islands].map((row) => `${slug(row.name)} ${row.land}`));
    for (const file of content.places.values()) expect(known).toContain(`${file.id} ${file.land}`);
    for (const row of [...guidePlaces, ...islands]) expect(content.climate[slug(row.name)]?.rain).toHaveLength(12);
  });

  it('show a dish with a free photo and its maker', () => {
    const eaten = new Set([...content.places.values(), ...content.countries.values()].flatMap((file) => file.food.map((row) => row.name)));
    for (const [name, photo] of Object.entries(content.dishes)) {
      expect(eaten).toContain(name);
      expect(photo.url).toMatch(/^https:\/\/(upload|thumb)\.wikimedia\.org\//);
      expect(photo.page).toMatch(/^https:\/\/commons\.wikimedia\.org\//);
      expect(photo.by).toBeTruthy();
      expect(photo.licence).toMatch(/^(CC BY|CC0|Public domain)/i);
      expect(photo.licence).not.toMatch(/NC|ND/);
    }
  });

  it('cover every place chosen for a month, with that month', () => {
    for (const [month, ids] of Object.entries(content.months)) {
      expect(ids).toHaveLength(12);
      for (const id of ids) expect(Object.keys(content.places.get(id)?.months ?? {}), `${id} in ${month}`).toContain(String(Number(month.slice(5))));
    }
  });
});

describe('the states of India', () => {
  const states = new StatesService(content);

  it('are all there: 28 states and 8 union territories', () => {
    expect(content.states.size).toBe(36);
  });

  it('put a festival that is near in front, over the new year too', () => {
    const { states: rows } = states.list(new Date('2026-12-23T10:00:00Z'));
    expect(rows).toHaveLength(36);
    expect(rows[0].next).toMatch(/ in (December|January)$/);
    expect(rows.at(-1)!.next).toBe('');
    expect(rows.find((row) => row.id === 'nagaland')!.next).toBe('Hornbill Festival in December');
  });

  it('say where each line comes from, and lead to pages we have', () => {
    const kerala = states.state('kerala');
    expect(kerala.sights.find((row) => row.name === 'Munnar')).toMatchObject({ page: 'munnar', type: 'Nature', source: { url: 'https://en.wikipedia.org/wiki/Munnar' } });
    expect(kerala.sights.find((row) => row.name === 'Alappuzha')!.page).toBe('alleppey');
    expect(kerala.best).toBe('December to February');
    expect(kerala.permit).toBeNull();
    expect(states.state('nagaland').permit!.source.url).toBe('https://ilp.nagaland.gov.in/');
    expect(() => states.state('narnia')).toThrow('We have no page about this state yet');
  });

  it('give every place at once, for those nearby', () => {
    const { places } = states.places();
    expect(places.length).toBeGreaterThan(200);
    expect(places.filter((row) => row.lat === undefined).length).toBeLessThan(12);
    expect(places.find((row) => row.name === 'Hampi')).toMatchObject({ stateId: 'karnataka', state: 'Karnataka' });
  });
});

describe('best months', () => {
  const some = (...on: number[]): Level[] => Array.from({ length: 12 }, (_, i) => (on.includes(i + 1) ? 'best' : 'fair'));

  it('are said in words, also over the new year', () => {
    expect(bestWords(some(11, 12, 1, 2))).toBe('November to February');
    expect(bestWords(some(4, 5, 10))).toBe('April to May and October');
    expect(bestWords(some())).toBe('');
    expect(bestWords(some(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12))).toBe('All year');
  });

  it('come from the numbers, and a source has the last word', () => {
    const levels = monthLevels(content.climate.bangkok);
    expect(levels[0]).toBe('best');
    expect(levels[8]).toBe('poor');
    expect(withBest(levels, [2, 3]).map((level) => level === 'best')).toEqual([false, true, true, ...Array(9).fill(false)]);
  });
});
