import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Story } from '../content/content.types.js';
import type { Profile } from '../people/people.types.js';
import type { ContentPurchase } from '../purchases/purchases.types.js';
import type { StoreService } from '../store/store.service.js';
import { TripAccessService } from './trip-access.service.js';
import { TripPlanningService } from './trip-planning.service.js';
import { TripsService } from './trips.service.js';
import { TripsStore } from './trips.store.js';
import { TransportLookup } from './transport-lookup.js';

const profile = (id: string, username: string, role: Profile['role'] = 'traveler'): Profile =>
  ({
    id,
    username,
    role,
    displayName: username,
    avatarUrl: '',
    disabled: false,
    deletedAt: null,
  }) as Profile;

const asha = { id: 'u-asha', username: 'asha' };
const ben = { id: 'u-ben', username: 'ben' };

const source = {
  slug: 'hampi-story',
  title: 'Hampi',
  ownerId: 'u-mira',
  destination: { name: 'Hampi', country: 'IN', lat: 15.33, lng: 76.46 },
  creator: { username: 'mira', displayName: 'Mira', bio: '', avatarUrl: '' },
  spots: [
    {
      id: 's1',
      type: 'sightseeing',
      title: 'Matanga Hill',
      description: 'Sunrise',
      images: [],
      lat: 15.3,
      lng: 76.4,
      address: '',
      avgMinutes: 90,
      avgCostThb: 0,
      tags: [],
    },
  ],
  itineraries: [
    {
      slug: 'slow',
      title: 'Slow Hampi',
      summary: 'Three quiet days',
      coverUrl: 'https://example.com/c.jpg',
      purchaseOnly: true,
      priceInr: 149,
      days: [
        {
          title: 'Arrive',
          blocks: [{ kind: 'spot', spotId: 's1', body: 'Matanga Hill', commute: { mode: 'walk', minutes: 25 } }],
        },
        { title: 'River', blocks: [{ kind: 'note', body: 'Coracle at dusk' }] },
        { title: 'Leave', blocks: [] },
      ],
      reservations: [{ id: 'r1', type: 'stay', title: 'Guest house', fromDay: 1, toDay: 3 }],
    },
  ],
  blogs: [],
  spotsArchived: false,
} as unknown as Story;

const trip = {
  slug: 'hampi-trip',
  title: 'Hampi trip',
  ownerId: asha.id,
  summary: '',
  coverUrl: '',
  destination: { name: 'Hampi', country: 'IN', lat: 15.33, lng: 76.46 },
  creator: { username: 'asha', displayName: 'asha', bio: '', avatarUrl: '' },
  spots: [],
  itineraries: [],
  blogs: [],
} as unknown as Story;

const stories = [source, trip];
const purchases: ContentPurchase[] = [
  {
    id: 'p1',
    buyerId: asha.id,
    storySlug: 'hampi-story',
    kind: 'itinerary',
    itemId: 'slow',
    priceInr: 149,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

async function setup() {
  trip.spots = [];
  trip.itineraries = [];
  const dir = mkdtempSync(join(tmpdir(), 'travelhues-setup-'));
  process.env.STORE_PATH = join(dir, 'store.json');
  process.env.TRANSPORT_LOOKUP = 'simulated';
  const fake = {
    getStories: () => stories,
    getPurchases: () => purchases,
    getProfiles: () => [profile(asha.id, 'asha'), profile(ben.id, 'ben'), profile('u-mira', 'mira', 'tcc')],
    getSettings: () => ({ app: { publicUrl: 'http://localhost:3001' } }),
    update: async (fn: (draft: { stories: Story[] }) => void) => {
      fn({ stories });
    },
  } as unknown as StoreService;
  const store = new TripsStore();
  await store.onModuleInit();
  const access = new TripAccessService(fake, store);
  const planning = new TripPlanningService(fake, store, access, new TransportLookup());
  const trips = new TripsService(fake, store, access);
  return { planning, trips, store };
}

describe('trip setup', () => {
  it('saves dates and refuses a start in the past', async () => {
    const { planning, trips } = await setup();
    const saved = await planning.saveDetails(asha, trip.slug, {
      startDate: '2027-06-01',
      days: 4,
      origin: 'Bengaluru',
      setupStep: 'getting-there',
    });
    expect(saved).toMatchObject({ startDate: '2027-06-01', endDate: '2027-06-04', days: 4, nights: 3, origin: 'Bengaluru' });
    expect(trips.trip(asha, trip.slug).details).toMatchObject({ setupStep: 'getting-there', days: 4 });
    await expect(
      planning.saveDetails(asha, trip.slug, { startDate: '2020-01-01', days: 2 }),
    ).rejects.toThrow(/past/);
  });

  it('clones a purchased itinerary and refuses one that is not unlocked', async () => {
    const { planning, trips } = await setup();
    await planning.saveDetails(asha, trip.slug, { startDate: '2027-06-01', days: 2, setupStep: 'getting-there' });
    const applied = await planning.applyItinerary(asha, trip.slug, {
      sourceStorySlug: 'hampi-story',
      itinerarySlug: 'slow',
      days: 2,
    });
    expect(applied.spots).toBe(1);
    expect(applied.days).toBe(2);
    expect(applied.suggestedBookings).toBe(1);
    expect(trip.itineraries).toHaveLength(1);
    expect(trip.itineraries[0].purchaseOnly).toBe(false);
    expect(trip.spots[0].title).toBe('Matanga Hill');
    expect(trip.spots[0].id).not.toBe('s1');
    const block = trip.itineraries[0].days[0].blocks[0];
    expect(block.kind === 'spot' && block.spotId).toBe(trip.spots[0].id);
    await trips.addMember(asha, trip.slug, { username: 'ben', role: 'editor' });
    await expect(
      planning.applyItinerary(ben, trip.slug, { sourceStorySlug: 'hampi-story', itinerarySlug: 'slow' }),
    ).rejects.toThrow(/Unlock/);
  });

  it('returns sample train details only when lookup is on', async () => {
    const { planning } = await setup();
    const on = planning.lookupTransport({ mode: 'train', pnr: '1234567890', date: '2026-12-12' });
    expect(on.available).toBe(true);
    expect(on.simulated).toBe(true);
    expect(on.leg?.source).toBe('simulated_lookup');
    expect(on.leg?.fromPlace).toBeTruthy();
    process.env.TRANSPORT_LOOKUP = 'off';
    const off = planning.lookupTransport({ mode: 'flight', pnr: 'ABCDE1' });
    expect(off).toEqual({ available: false, simulated: false, leg: null });
    process.env.TRANSPORT_LOOKUP = 'simulated';
  });

  it('invites by link once, within the traveller cap', async () => {
    const { planning } = await setup();
    const invite = await planning.createInvite(asha, trip.slug, { role: 'editor' });
    expect(invite.url).toBe(`http://localhost:3001/trip-invite/${invite.token}`);
    expect(planning.publicCard(invite.token)).toMatchObject({
      title: 'Hampi trip',
      role: 'editor',
      expired: false,
      url: invite.url,
    });
    expect(planning.previewInvite(ben, invite.token)).toMatchObject({ role: 'editor', expired: false, title: 'Hampi trip' });
    const joined = await planning.acceptInvite(ben, invite.token);
    expect(joined).toEqual({ slug: trip.slug, role: 'editor' });
    await expect(planning.acceptInvite(ben, invite.token)).rejects.toThrow(/already/);
  });

  it('keeps a shared link, a vault file is separate, and chat is members only', async () => {
    const { planning, trips } = await setup();
    const item = await planning.addInbox(asha, trip.slug, { url: 'https://example.com/post/1', note: 'Look' });
    expect(item.url).toBe('https://example.com/post/1');
    expect(item.type).toBe('link');
    const message = await planning.postMessage(asha, trip.slug, { body: 'See you at the station' });
    expect(planning.messages(asha, trip.slug).map((row) => row.body)).toContain(message.body);
    expect(() => planning.messages(ben, trip.slug)).toThrow(/not on this trip/);
    const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString('base64')}`;
    const file = await trips.addDocument(asha, trip.slug, { fileName: 'id.png', dataUrl: png });
    expect(trips.documents(asha, trip.slug)).toEqual([expect.objectContaining({ id: file.id, fileName: 'id.png' })]);
    const device = await planning.registerDevice(asha, { token: 'install-asha', platform: 'android', provider: 'install' });
    expect(device.provider).toBe('install');
    const again = await planning.registerDevice(asha, { token: 'install-asha', platform: 'android', provider: 'fcm' });
    expect(again.id).toBe(device.id);
    expect(again.provider).toBe('fcm');
  });
});
