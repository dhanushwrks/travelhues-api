import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPlan, draftView } from './plan-builder.js';
import { coverFor } from './trip-art.js';
import type { Answers, TripTemplate } from './planner.types.js';

const art = (key: string) => `https://db.test/storage/v1/object/public/trip-art/${key}.webp`;

describe('coverFor', () => {
  beforeEach(() => void vi.stubEnv('SUPABASE_URL', 'https://db.test/'));
  afterEach(() => void vi.unstubAllEnvs());

  it('shows the place with the most nights', () => {
    expect(coverFor([{ place: 'Bangkok', nights: 2 }, { place: 'Krabi', nights: 3 }], 'bangkok')).toBe(art('krabi'));
  });

  it('takes the earlier place when nights are equal', () => {
    expect(coverFor([{ place: 'Tokyo', nights: 3 }, { place: 'Kyoto', nights: 3 }], 'japan')).toBe(art('tokyo'));
  });

  it('passes over places without a drawing', () => {
    expect(coverFor([{ place: 'Sidemen', nights: 5 }, { place: 'Ubud', nights: 1 }], 'bali')).toBe(art('ubud'));
  });

  it('keeps the destination cover when no place has a drawing', () => {
    expect(coverFor([{ place: 'Seoul', nights: 4 }], 'korea')).toBe('korea');
    expect(coverFor([], 'dunes')).toBe('dunes');
  });

  it('reads other spellings, but only whole words', () => {
    expect(coverFor([{ place: 'Hội An', nights: 2 }], 'halong')).toBe(art('hoi-an'));
    expect(coverFor([{ place: 'Ao Nang, Krabi', nights: 2 }], 'bangkok')).toBe(art('krabi'));
    expect(coverFor([{ place: 'Taipai', nights: 2 }], 'dunes')).toBe('dunes');
  });

  it('keeps the destination cover when there is no bucket', () => {
    vi.stubEnv('SUPABASE_URL', '');
    expect(coverFor([{ place: 'Krabi', nights: 3 }], 'bangkok')).toBe('bangkok');
  });

  it('covers drafts and saved trips alike, and leaves a creator trip its own cover', () => {
    const answers = { destination: 'Thailand', dateMode: 'length', month: 'Dec', startDate: '', interests: [], travellers: 2 } as unknown as Answers;
    const route = [{ place: 'Bangkok', nights: 1 }, { place: 'Phuket', nights: 4 }];
    expect(draftView(answers, route, 'builtin', '').cover).toBe(art('phuket'));
    expect(buildPlan({ ownerId: 'u', answers, mode: 'self', route, items: [] }).plan.cover).toBe(art('phuket'));
    const template = { id: 't', country: 'Thailand', cover: 'krabi', stops: [], places: [], dayPlan: [] } as unknown as TripTemplate;
    expect(buildPlan({ ownerId: 'u', answers, mode: 'self', route, items: [], template }).plan.cover).toBe('krabi');
  });
});
