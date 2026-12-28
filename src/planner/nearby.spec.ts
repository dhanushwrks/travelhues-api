import { describe, expect, it } from 'vitest';
import type { PlaceMatch } from '../reels/reels.types.js';
import { pick, type NearbyAsk } from './nearby.js';

const place = (name: string, types: string[]) => ({ googlePlaceId: name, name, types, rating: 4.5, ratingCount: 900 }) as unknown as PlaceMatch;
const ask = { want: 'stay', destination: 'Sri Lanka', place: 'Colombo', name: '', placeId: '', lat: null, lng: null, search: {} } as NearbyAsk;

describe('cards nearby', () => {
  it('shows no mall among the stays, but a hotel inside one', () => {
    const found = [place('City Centre Mall', ['shopping_mall', 'lodging']), place('Mall Hotel', ['shopping_mall', 'hotel', 'lodging']), place('Monarch', ['hotel', 'lodging']), place('Old Inn', ['lodging'])];
    expect(pick(found, ask).map((row) => row.name)).toEqual(['Mall Hotel', 'Monarch', 'Old Inn']);
    expect(pick(found, { ...ask, want: 'do' })).toHaveLength(4);
  });
});
