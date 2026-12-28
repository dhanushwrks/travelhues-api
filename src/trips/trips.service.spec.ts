import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Story } from '../content/content.types.js';
import type { Profile } from '../people/people.types.js';
import type { StoreService } from '../store/store.service.js';
import { AdminService } from '../admin/admin.service.js';
import { TripAccessService } from './trip-access.service.js';
import { TripsService } from './trips.service.js';
import { TripsStore } from './trips.store.js';

const profile = (id: string, username: string, role: Profile['role'] = 'traveler'): Profile =>
  ({
    id,
    username,
    role,
    displayName: username.toUpperCase(),
    avatarUrl: '',
    disabled: false,
    deletedAt: null,
  }) as Profile;

const asha = { id: 'u-asha', username: 'asha' };
const ben = { id: 'u-ben', username: 'ben' };
const cara = { id: 'u-cara', username: 'cara' };
const dev = { id: 'u-dev', username: 'dev' };
const stranger = { id: 'u-eli', username: 'eli' };

const trip = {
  slug: 'goa-trip',
  title: 'Goa',
  ownerId: asha.id,
  creator: { username: 'asha', displayName: 'ASHA', bio: '', avatarUrl: '' },
} as unknown as Story;

const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString('base64')}`;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'travelhues-trips-'));
  process.env.STORE_PATH = join(dir, 'store.json');
  const fake = {
    getStories: () => [trip],
    getProfiles: () => [
      profile(asha.id, 'asha'),
      profile(ben.id, 'ben'),
      profile(cara.id, 'cara'),
      profile(dev.id, 'dev'),
      profile(stranger.id, 'eli'),
      profile('u-pro', 'pro', 'tcc'),
    ],
  } as unknown as StoreService;
  const store = new TripsStore();
  await store.onModuleInit();
  const access = new TripAccessService(fake, store);
  return Object.assign(new TripsService(fake, store, access), { access });
}

describe('trip travellers', () => {
  it('lets the owner add two friends and no more', async () => {
    const service = await setup();
    await service.addMember(asha, trip.slug, { username: '@Ben', role: 'editor' });
    const view = await service.addMember(asha, trip.slug, { username: 'cara', role: 'viewer' });
    expect(view.members.map((m) => [m.username, m.role])).toEqual([
      ['asha', 'owner'],
      ['ben', 'editor'],
      ['cara', 'viewer'],
    ]);
    expect(view.canInvite).toBe(false);
    await expect(service.addMember(asha, trip.slug, { username: 'dev' })).rejects.toThrow(/owner plus 2/);
  });

  it('rejects unknown users, duplicates and non-owners', async () => {
    const service = await setup();
    await expect(service.addMember(asha, trip.slug, { username: 'nobody' })).rejects.toThrow(/No traveller/);
    await expect(service.addMember(asha, trip.slug, { username: 'asha' })).rejects.toThrow(/already/);
    await service.addMember(asha, trip.slug, { username: 'ben', role: 'editor' });
    await expect(service.addMember(asha, trip.slug, { username: 'ben' })).rejects.toThrow(/already/);
    await expect(service.addMember(ben, trip.slug, { username: 'cara' })).rejects.toThrow(/Only the trip owner/);
    expect(() => service.trip(stranger, trip.slug)).toThrow(/not on this trip/);
  });

  it('lets a creator come along on a friend\'s trip', async () => {
    const service = await setup();
    expect((await service.addMember(asha, trip.slug, { username: 'pro' })).members).toHaveLength(2);
  });

  it('changes roles, and lets a traveller leave', async () => {
    const service = await setup();
    await service.addMember(asha, trip.slug, { username: 'ben', role: 'viewer' });
    const view = await service.updateMember(asha, trip.slug, ben.id, { role: 'editor' });
    expect(view.members[1].role).toBe('editor');
    expect(service.roleFor(trip, ben)).toBe('editor');
    await service.removeMember(ben, trip.slug, ben.id);
    expect(service.roleFor(trip, ben)).toBeNull();
    await expect(service.removeMember(asha, trip.slug, asha.id)).rejects.toThrow(/cannot leave/);
  });
});

describe('reservations and attachments', () => {
  it('lets editors write and viewers only read', async () => {
    const service = await setup();
    await service.addMember(asha, trip.slug, { username: 'ben', role: 'editor' });
    await service.addMember(asha, trip.slug, { username: 'cara', role: 'viewer' });

    const flight = await service.createReservation(ben, trip.slug, {
      kind: 'flight',
      title: 'AI 301 DEL to GOI',
      fromPlace: 'DEL',
      toPlace: 'GOI',
      startAt: '2026-12-20T06:30',
      costInr: 5400.5,
      location: 'ignored for flights',
    });
    expect(flight.costInr).toBe(5400.5);
    expect(flight).toMatchObject({ fromPlace: 'DEL', location: '' });

    await expect(service.createReservation(cara, trip.slug, { kind: 'stay', title: 'Hotel' })).rejects.toThrow(
      /view-only/,
    );
    expect(service.reservations(cara, trip.slug)).toHaveLength(1);
    await expect(service.removeReservation(cara, trip.slug, flight.id)).rejects.toThrow(/view-only/);
    expect(() => service.reservations(stranger, trip.slug)).toThrow(/not on this trip/);
  });

  it('validates reservation fields', async () => {
    const service = await setup();
    await expect(service.createReservation(asha, trip.slug, { kind: 'rocket', title: 'x' })).rejects.toThrow(/Type/);
    await expect(service.createReservation(asha, trip.slug, { kind: 'stay' })).rejects.toThrow(/Title/);
    await expect(
      service.createReservation(asha, trip.slug, {
        kind: 'stay',
        title: 'Hotel',
        startAt: '2026-12-22',
        endAt: '2026-12-20',
      }),
    ).rejects.toThrow(/before the start/);
  });

  it('stores private attachments behind signed, expiring links', async () => {
    const service = await setup();
    await service.addMember(asha, trip.slug, { username: 'cara', role: 'viewer' });
    const booking = await service.createReservation(asha, trip.slug, { kind: 'stay', title: 'Hotel' });

    await expect(
      service.addAttachment(cara, trip.slug, booking.id, { fileName: 'a.png', dataUrl: png }),
    ).rejects.toThrow(/view-only/);
    await expect(
      service.addAttachment(asha, trip.slug, booking.id, {
        fileName: 'evil.png',
        dataUrl: `data:image/png;base64,${Buffer.from('not a picture').toString('base64')}`,
      }),
    ).rejects.toThrow(/real PNG/);
    await expect(
      service.addAttachment(asha, trip.slug, booking.id, {
        fileName: 'x.html',
        dataUrl: `data:text/html;base64,${Buffer.from('<script>').toString('base64')}`,
      }),
    ).rejects.toThrow(/PDF/);

    const file = await service.addAttachment(asha, trip.slug, booking.id, {
      fileName: '../../voucher.png',
      dataUrl: png,
    });
    expect(file.fileName).toBe('_.._voucher.png');
    expect(service.reservations(cara, trip.slug)[0].attachments).toHaveLength(1);

    const link = service.attachmentLink(cara, trip.slug, file.id);
    const url = new URL(link.url, 'http://x');
    const exp = url.searchParams.get('exp') ?? '';
    const sig = url.searchParams.get('sig') ?? '';
    expect((await service.openAttachment(file.id, exp, sig)).mimeType).toBe('image/png');
    await expect(service.openAttachment(file.id, exp, 'bad')).rejects.toThrow(/expired/);
    await expect(service.openAttachment(file.id, '1', sig)).rejects.toThrow(/expired/);
    expect(() => service.attachmentLink(stranger, trip.slug, file.id)).toThrow(/not on this trip/);

    await service.removeAttachment(asha, trip.slug, booking.id, file.id);
    expect(service.reservations(asha, trip.slug)[0].attachments).toHaveLength(0);
    await expect(service.openAttachment(file.id, exp, sig)).rejects.toThrow();
  });
});

describe('expenses', () => {
  async function shared() {
    const service = await setup();
    await service.addMember(asha, trip.slug, { username: 'ben', role: 'editor' });
    await service.addMember(asha, trip.slug, { username: 'cara', role: 'viewer' });
    return service;
  }

  const net = (ledger: { balances: { userId: string; netInr: number }[] }) =>
    Object.fromEntries(ledger.balances.map((item) => [item.userId, item.netInr]));

  it('lets every traveller, even a viewer, add an expense', async () => {
    const service = await shared();
    const ledger = await service.createExpense(cara, trip.slug, {
      title: 'Dinner',
      amountInr: 900,
      category: 'food',
    });
    expect(ledger.expenses[0]).toMatchObject({ paidBy: cara.id, splitMode: 'equal', amountInr: 900 });
    expect(ledger.expenses[0].shares).toHaveLength(3);
    expect(net(ledger)).toEqual({ [asha.id]: -300, [ben.id]: -300, [cara.id]: 600 });
    expect(ledger.transfers).toHaveLength(2);
  });

  it('splits by quantity, percent and custom amount', async () => {
    const service = await shared();
    await service.createExpense(asha, trip.slug, {
      title: 'Villa',
      amountInr: 9000,
      paidBy: asha.id,
      splitMode: 'quantity',
      shares: [
        { userId: asha.id, value: 2 },
        { userId: ben.id, value: 1 },
      ],
    });
    await service.createExpense(ben, trip.slug, {
      title: 'Boat',
      amountInr: 1000,
      splitMode: 'percent',
      shares: [
        { userId: asha.id, value: 50 },
        { userId: cara.id, value: 50 },
      ],
    });
    const ledger = await service.createExpense(ben, trip.slug, {
      title: 'Taxi',
      amountInr: 500,
      splitMode: 'amount',
      shares: [
        { userId: asha.id, value: 100 },
        { userId: ben.id, value: 150 },
        { userId: cara.id, value: 250 },
      ],
    });
    const result = net(ledger);
    // asha: paid 9000; owes 6000 + 500 + 100.   ben: paid 1500; owes 3000 + 150.   cara: owes 500 + 250.
    expect(result[asha.id]).toBe(9000 - 6600);
    expect(result[ben.id]).toBe(1500 - 3150);
    expect(result[cara.id]).toBe(-750);
    expect(Object.values(result).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('refuses bad splits and outsiders', async () => {
    const service = await shared();
    const base = { title: 'X', amountInr: 100 };
    await expect(
      service.createExpense(asha, trip.slug, {
        ...base,
        splitMode: 'percent',
        shares: [{ userId: asha.id, value: 40 }],
      }),
    ).rejects.toThrow(/100%/);
    await expect(
      service.createExpense(asha, trip.slug, { ...base, splitMode: 'amount', shares: [{ userId: asha.id, value: 40 }] }),
    ).rejects.toThrow(/short/);
    await expect(
      service.createExpense(asha, trip.slug, { ...base, shares: [{ userId: stranger.id }] }),
    ).rejects.toThrow(/on this trip/);
    await expect(service.createExpense(asha, trip.slug, { ...base, paidBy: stranger.id })).rejects.toThrow(
      /payer/,
    );
    await expect(service.createExpense(asha, trip.slug, { ...base, amountInr: 0 })).rejects.toThrow(/more than zero/);
    await expect(service.createExpense(stranger, trip.slug, base)).rejects.toThrow(/not on this trip/);
  });

  it('lets only the author or the owner change an expense', async () => {
    const service = await shared();
    const { expenses } = await service.createExpense(ben, trip.slug, { title: 'Fuel', amountInr: 300 });
    const id = expenses[0].id;
    await expect(service.updateExpense(cara, trip.slug, id, { title: 'Fuel', amountInr: 1 })).rejects.toThrow(
      /Only the person/,
    );
    await expect(service.removeExpense(cara, trip.slug, id)).rejects.toThrow(/Only the person/);
    const edited = await service.updateExpense(ben, trip.slug, id, { title: 'Fuel', amountInr: 600 });
    expect(edited.expenses[0].amountInr).toBe(600);
    expect(edited.expenses[0].paidBy).toBe(ben.id);
    const removed = await service.removeExpense(asha, trip.slug, id);
    expect(removed.expenses).toHaveLength(0);
  });

  it('records settlements and blocks leaving while in the books', async () => {
    const service = await shared();
    await service.createExpense(cara, trip.slug, { title: 'Dinner', amountInr: 900 });
    await expect(service.removeMember(cara, trip.slug, cara.id)).rejects.toThrow(/expenses/);

    const ledger = await service.createSettlement(asha, trip.slug, {
      fromUserId: asha.id,
      toUserId: cara.id,
      amountInr: 300,
    });
    expect(net(ledger)[asha.id]).toBe(0);
    expect(ledger.transfers.map((t) => t.fromUserId)).toEqual([ben.id]);
    await expect(
      service.createSettlement(asha, trip.slug, { fromUserId: asha.id, toUserId: stranger.id, amountInr: 5 }),
    ).rejects.toThrow(/on this trip/);

    const cleared = await service.removeSettlement(asha, trip.slug, ledger.settlements[0].id);
    expect(net(cleared)[asha.id]).toBe(-300);
  });
});

describe('story permissions', () => {
  it('lets owners and editors edit, shows viewers a read-only trip, and hides it from strangers', async () => {
    const service = await setup();
    await service.addMember(asha, trip.slug, { username: 'ben', role: 'editor' });
    await service.addMember(asha, trip.slug, { username: 'cara', role: 'viewer' });
    const fake = { getStories: () => [trip] } as unknown as StoreService;
    const admin = new AdminService(fake, service.access);

    expect(admin.requireEditable(asha, trip.slug).slug).toBe(trip.slug);
    expect(admin.requireEditable(ben, trip.slug).slug).toBe(trip.slug);
    expect(() => admin.requireEditable(cara, trip.slug)).toThrow(/view-only/);
    expect(() => admin.requireEditable(stranger, trip.slug)).toThrow(/belongs to someone else/);

    expect(() => admin.requireOwned(ben, trip.slug)).toThrow(/Only the trip owner/);
    expect(admin.requireOwned(asha, trip.slug).slug).toBe(trip.slug);

    expect(admin.storiesFor(ben)).toHaveLength(1);
    expect(admin.storiesFor(cara)[0]).toMatchObject({ collab: { role: 'viewer', members: 3 } });
    expect(admin.storiesFor(asha)[0]).toMatchObject({ collab: { role: 'owner', members: 3 } });
    expect(admin.storiesFor(stranger)).toHaveLength(0);
  });
});
