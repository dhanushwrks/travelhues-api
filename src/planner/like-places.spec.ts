import { likeTowns, unplaced, type Town, type WhereIs } from './like-places.js';
import type { Answers } from './planner.types.js';

const written: Record<string, string[]> = {
  Thailand: ['Bangkok', 'Ayutthaya', 'Chiang Mai', 'Pai', 'Krabi', 'Koh Lanta', 'Phuket'],
  Dubai: ['Dubai', 'Abu Dhabi'],
  Kerala: ['Kochi', 'Munnar', 'Alleppey'],
  Indonesia: ['Ubud', 'Uluwatu'],
  Turkey: ['Istanbul', 'Göreme', 'Selçuk'],
  Malaysia: ['Kuala Lumpur', 'Penang', 'Malacca'],
  Japan: ['Tokyo', 'Kyoto'],
  Singapore: ['Singapore'],
};
const towns: Town[] = Object.entries(written).flatMap(([country, places]) => places.map((place) => ({ place, country })));
/** "Pai" for a town they asked for, "Pai ~ Chiang Mai" for one close to it. */
const answers = (destination: string, areas: string[] = [], more: Partial<Answers> = {}) => ({ destination, areas, interests: [], brief: '', ...more }) as unknown as Answers;
const like = (destination: string, areas: string[] = [], more: Partial<Answers> = {}, whereIs?: WhereIs) =>
  likeTowns(answers(destination, areas, more), towns, whereIs).map((row) => (row.near ? `${row.place} ~ ${row.near.to}` : row.place));

describe('towns that can teach something about a trip', () => {
  it('knows a place by all its names', () => {
    for (const name of ['UAE', 'United Arab Emirates', 'Dubai']) expect(like(name)).toEqual(written.Dubai);
    expect(like('UAE', ['Dubai'])).toEqual(written.Dubai);
    expect(like('Abu Dhabi')).toEqual(['Abu Dhabi']);
    for (const name of ['India', 'Kerala']) expect(like(name)).toEqual(written.Kerala);
    expect(like('Türkiye')).toEqual(written.Turkey);
    expect(like('Turkey', ['Cappadocia'])).toEqual(['Göreme']);
    expect(like('Turkey', ['Selcuk'])).toEqual(['Selçuk']);
    expect(like('Bali')).toEqual(written.Indonesia);
    expect(like('Indonesia', ['Bali'])).toEqual(written.Indonesia);
    expect(like('Malaysia', ['George Town'])).toEqual(['Penang']);
  });

  it('understands a town typed as the whole trip', () => {
    expect(like('Istanbul')).toEqual(['Istanbul']);
    expect(like('Kyoto')).toEqual(['Kyoto']);
    expect(like('Bangkok')).toEqual(['Bangkok', 'Ayutthaya ~ Bangkok']);
    expect(like('Munnar')).toEqual(['Kochi ~ Munnar', 'Munnar', 'Alleppey ~ Munnar']);
    expect(like('Cochin')).toContain('Kochi');
  });

  it('finds towns close by, the nearest one named, and never far ones', () => {
    expect(like('Thailand', ['Phi Phi'])).toEqual(['Krabi ~ Phi Phi', 'Koh Lanta ~ Phi Phi', 'Phuket ~ Phi Phi']);
    expect(like('Thailand', ['Phi Phi', 'Krabi'])).toEqual(['Krabi', 'Koh Lanta ~ Phi Phi', 'Phuket ~ Phi Phi']);
  });

  it('asks the map only for towns we do not hold, and only when that can help', () => {
    const asked = (destination: string, areas: string[] = []) => unplaced(answers(destination, areas), towns).map((row) => `${row.place}, ${row.home}`);
    expect(asked('Thailand', ['Chiang Rai'])).toEqual(['Chiang Rai, Thailand']);
    expect(asked('Turkey', ['Izmir'])).toEqual(['Izmir, Turkey', 'Istanbul, Turkey', 'Göreme, Turkey', 'Selçuk, Turkey']);
    for (const [name, ...areas] of [['Thailand'], ['Thailand', 'Phi Phi'], ['Turkey', 'Istanbul'], ['Nepal', 'Lukla'], ['UAE']]) expect(asked(name, areas)).toEqual([]);
    const map: Record<string, [number, number]> = { 'Chiang Rai': [19.9105, 99.8406], Izmir: [38.4237, 27.1428], Selçuk: [37.9508, 27.37], Istanbul: [41.0082, 28.9784] };
    const whereIs: WhereIs = (place) => (map[place] ? { lat: map[place][0], lng: map[place][1] } : null);
    expect(like('Thailand', ['Chiang Rai'], {}, whereIs)).toEqual(['Chiang Mai ~ Chiang Rai', 'Pai ~ Chiang Rai']);
    expect(like('Turkey', ['Izmir'], {}, whereIs)).toEqual(['Selçuk ~ Izmir']);
  });

  it('says nothing when it has nothing', () => {
    // In India, but a long way from Kerala.
    for (const name of ['Goa', 'Rajasthan', 'Nepal', 'France', 'Atlantis']) expect(like(name)).toEqual([]);
    expect(like('Turkey', ['Trabzon'])).toEqual([]);
    // Kochi in Japan is not the one in Kerala.
    expect(like('Japan', ['Kochi'])).toEqual([]);
  });

  it('looks in every country of a trip', () => {
    expect(like('Singapore', [], { countries: ['Singapore', 'Japan'], places: [{ place: 'Kyoto', country: 'Japan', nights: null, overnight: false }] })).toEqual(['Kyoto', 'Singapore']);
    expect(like('Thailand')).toEqual(written.Thailand);
  });
});
