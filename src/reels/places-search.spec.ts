import type { GoogleMapsClient } from '../maps/google-maps.client.js';
import { PlannerService } from '../planner/planner.service.js';
import { samePlace } from '../planner/place-photos.js';
import { PlacesSearch, confidentMatch } from './places-search.js';
import type { PlaceMatch } from './reels.types.js';

const place = (name: string) => ({ id: name, displayName: { text: name }, location: { latitude: 21, longitude: 105 }, types: ['lodging'], addressComponents: [{ shortText: 'VN', types: ['country'] }] });
const match = (name: string) => ({ name, country: 'VN' }) as PlaceMatch;

/** Google, answering each question with the names given for it. */
function google(answers: (body: any) => string[]) {
  const asked: any[] = [];
  const maps = {
    request: async (_url: string, _fields: string, body: any) => {
      asked.push(body);
      return { places: answers(body).map(place) };
    },
  };
  return { search: new PlacesSearch(maps as unknown as GoogleMapsClient), asked };
}

describe('places on Google', () => {
  it('knows a name with accents by its plain letters', () => {
    expect(confidentMatch('Hoan Kiem Lake', match('Hoàn Kiếm Lake'), 'VN')).toBe(true);
    expect(confidentMatch('Dong Xuan Night Market', match('Chợ Đồng Xuân Market'), 'VN')).toBe(true);
    expect(confidentMatch('Hoàn Kiếm Lake', match('Hoan Kiem Lake'), 'VN')).toBe(true);
    expect(confidentMatch('Hoan Kiem Lake', match('Hồ Tây'), 'VN')).toBe(false);
    expect(samePlace('Hoan Kiem Lake', match('Hoàn Kiếm Lake'), 'VN', { place: 'Hanoi', destination: 'Vietnam' })).toBe(true);
  });

  it('knows a temple or beach by its local name', () => {
    expect(confidentMatch('Pura Luhur Uluwatu', match('Uluwatu Temple'), 'VN')).toBe(true);
    expect(confidentMatch('Pura Besakih', match('Besakih Great Temple'), 'VN')).toBe(true);
    expect(confidentMatch('Pura Ulun Danu Bratan', match('Ulun Danu Beratan Temple'), 'VN')).toBe(true);
    expect(confidentMatch('Wat Chalong', match('Chalong Temple'), 'VN')).toBe(true);
    expect(confidentMatch('Pantai Kuta', match('Kuta Beach'), 'VN')).toBe(true);
    // Another temple is still another temple.
    expect(confidentMatch('Pura Luhur Uluwatu', match('Pura Luhur Batukaru'), 'VN')).toBe(false);
    expect(confidentMatch('Wat Arun', match('Wat Pho'), 'VN')).toBe(false);
    expect(confidentMatch('Koh Samui', match('Koh Tao'), 'VN')).toBe(false);
  });

  it('asks only for places to sleep, and once more with "hotel" when a name finds none', async () => {
    const first = google(() => ['Lotte Hotel Hanoi']);
    expect((await first.search.stays('Lotte', 'VN', null)).map((row) => row.name)).toEqual(['Lotte Hotel Hanoi']);
    expect(first.asked).toEqual([expect.objectContaining({ textQuery: 'Lotte', includedType: 'lodging', strictTypeFiltering: true })]);
    // A search for any place is another question, not the same kept answer.
    await first.search.search('Lotte', 'VN', null, 8);
    expect(first.asked).toHaveLength(2);
    expect(first.asked[1]).not.toHaveProperty('includedType');

    const second = google((body) => (body.textQuery === 'Lotte hotel' ? ['Lotte Hotel Hanoi'] : []));
    expect(await second.search.stays('Lotte', 'VN', null)).toHaveLength(1);
  });

  it('pins a sight whose own entry is not the first answer', async () => {
    const before = process.env.GOOGLE_MAPS_SERVER_KEY;
    process.env.GOOGLE_MAPS_SERVER_KEY = 'test';
    try {
      const { search } = google((body) => (body.textQuery.startsWith('Dong Xuan') ? ['Chợ đêm Đồng Xuân - ngành hàng ẩm thực', 'Dong xuan market'] : ['Somewhere else']));
      const pin = (title: string) => ({ day: 1, kind: 'Sight', title, source: 'ai', placeId: '' });
      const items = (await PlannerService.prototype.pinned.call(Object.assign(Object.create(PlannerService.prototype), { google: search, looked: new Map() }), [pin('Dong Xuan Night Market'), pin('Hoan Kiem Lake')] as any, { destination: 'Vietnam' } as any)) as any[];
      expect(items.map((row) => row.placeId)).toEqual(['Dong xuan market', '']);
    } finally {
      if (before === undefined) delete process.env.GOOGLE_MAPS_SERVER_KEY;
      else process.env.GOOGLE_MAPS_SERVER_KEY = before;
    }
  });
});
