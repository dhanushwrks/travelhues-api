import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreService } from './store.service.js';

const story = {
  slug: 'ooty', title: 'Ooty', archived: false, deletedAt: null, ownerId: 'c1', destination: { country: 'India' },
  creator: { username: 'caro', displayName: 'Caro', avatarUrl: '' },
  itineraries: [{ slug: 'ride', title: 'Ride' }],
};
const caro = { id: 'c1', role: 'tcc', username: 'caro', displayName: 'Caro', avatarUrl: '' };

function start(database: boolean) {
  const store = new StoreService() as never as {
    data: { stories: unknown[]; profiles: unknown[]; glimpses: { username: string }[] };
    databaseReady: boolean;
    persistFile: () => Promise<void>;
    ensureDefaultGlimpses: () => Promise<void>;
  };
  store.data = { stories: [story], profiles: [caro], glimpses: [] };
  store.databaseReady = database;
  store.persistFile = vi.fn(async () => undefined);
  return store;
}

afterEach(() => vi.restoreAllMocks());

describe('sample videos', () => {
  it('are never put on a real creator', async () => {
    const store = start(true);
    await store.ensureDefaultGlimpses();
    expect(store.data.glimpses).toEqual([]);
  });

  it('are there on a laptop without a database', async () => {
    const store = start(false);
    await store.ensureDefaultGlimpses();
    expect(store.data.glimpses.length).toBe(5);
    expect(store.persistFile).toHaveBeenCalledOnce();
  });

  it('stay gone when the last video is deleted', async () => {
    const store = start(true) as unknown as { data: { glimpses: unknown[] }; supabase: unknown; persistDatabase: () => Promise<void> };
    const saved: number[] = [];
    const none = async () => ({ data: [], error: null });
    const table = { select: async () => ({ data: [{ id: 'old' }], error: null }), update: () => ({ eq: none }) };
    store.supabase = {
      from: () => table,
      rpc: async (_name: string, { payload }: { payload: { glimpses: unknown[] } }) => {
        saved.push(payload.glimpses.length);
        return { error: null };
      },
    };
    store.data = { settings: { app: {}, api: {} }, stories: [], profiles: [], glimpses: [], hueAds: [], listings: [], flightDeals: [] } as never;
    await store.persistDatabase();
    expect(saved).toEqual([0]);
  });
});
