import { describe, expect, it, vi } from 'vitest';
import { PeopleService } from './people.service.js';

/** Only what updateMe touches. */
function service(profile: Record<string, unknown>) {
  const draft = { profiles: [profile], stories: [] };
  const patchProfileHome = vi.fn(async () => undefined);
  const store = {
    getProfiles: () => draft.profiles,
    getStories: () => [],
    getEntitlements: () => new Set(),
    updateCommunity: async (change: (d: typeof draft) => void) => change(draft),
    patchProfileHome,
    refreshCreator: async () => [],
  };
  const auth = { syncProfile: async () => undefined };
  const people = Object.create(PeopleService.prototype) as PeopleService;
  Object.assign(people, { store, auth, replaced: { remove: async () => undefined }, present: (row: unknown) => row });
  return { people, patchProfileHome };
}
const row = () => ({ id: 'u1', role: 'traveler', username: 'asha', homeAirport: 'BLR', homeCity: 'Mysuru' });
const user = { id: 'u1' } as never;

describe('home city', () => {
  it('is kept with its airport', async () => {
    const { people, patchProfileHome } = service(row());
    expect(await people.updateMe(user, { homeCity: 'Udupi', homeAirport: 'IXE' })).toMatchObject({ homeCity: 'Udupi', homeAirport: 'IXE' });
    expect(patchProfileHome).toHaveBeenCalledWith('u1', 'IXE', 'Udupi');
  });

  it('goes when an older app changes only the airport', async () => {
    const { people } = service(row());
    expect(await people.updateMe(user, { homeAirport: 'DEL' })).toMatchObject({ homeCity: '', homeAirport: 'DEL' });
    const other = service(row());
    expect(await other.people.updateMe(user, { bio: '' })).toMatchObject({ homeCity: 'Mysuru' });
    expect(other.patchProfileHome).not.toHaveBeenCalled();
  });
});
