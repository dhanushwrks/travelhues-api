import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { OrdersService } from './orders.service.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-commerce-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-token';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

type Person = { id: string; username: string; displayName: string; email: string; role: 'traveler' | 'tcc' };
const people: Record<string, Person> = {
  aarav: { id: '00000000-0000-4000-8000-00000000000a', username: 'aarav', displayName: 'Aarav', email: 'a@x.test', role: 'tcc' },
  tara: { id: '00000000-0000-4000-8000-00000000000b', username: 'tara', displayName: 'Tara', email: 't@x.test', role: 'traveler' },
  vik: { id: '00000000-0000-4000-8000-00000000000c', username: 'vik', displayName: 'Vik', email: 'v@x.test', role: 'traveler' },
};

const allDay = { start: '00:00', end: '23:30' };

describe('creator commerce over HTTP', () => {
  let app: INestApplication;
  let base = '';

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who === 'admin') headers.authorization = 'Bearer test-token';
    else if (who) headers['x-user'] = who;
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      redirect: 'manual',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: response.status, body: parsed as any, location: response.headers.get('location') };
  };

  /** What the bell says, newest first. */
  const told = async (who: string) => (await call(who, 'GET', '/me/notifications')).body.items.map((row: any) => row.title) as string[];

  beforeAll(async () => {
    const userFrom = (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      return { request, user: people[request.header('x-user') ?? ''] };
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const { request, user } = userFrom(context);
          if (!user) return false;
          request.user = user;
          return true;
        },
      })
      .overrideGuard(OptionalUserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const { request, user } = userFrom(context);
          if (user) request.user = user;
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');

    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) {
        draft.profiles.push({
          ...person,
          headline: '',
          bio: '',
          country: 'IN',
          countriesTraveled: ['TH', 'VN'],
          socials: [],
          avatarUrl: '',
          coverUrl: '',
          hidden: false,
          disabled: false,
          deletedAt: null,
        } as unknown as Profile);
      }
      draft.stories.push(
        {
          slug: 'krabi',
          title: 'Krabi',
          summary: 'Islands',
          coverUrl: 'https://example.com/c.jpg',
          ownerId: people.aarav.id,
          destination: { name: 'Krabi', country: 'TH', lat: 8, lng: 98.9 },
          creator: { username: 'aarav', displayName: 'Aarav', bio: '', avatarUrl: '' },
          spots: [],
          itineraries: [
            { slug: 'five-days', title: 'Five days', summary: 's', coverUrl: 'https://example.com/c.jpg', days: [], purchaseOnly: true, priceInr: 299 },
          ],
          blogs: [],
        } as never,
        {
          slug: 'tara-trip',
          title: 'Tara in Krabi',
          summary: '',
          coverUrl: 'https://example.com/c.jpg',
          ownerId: people.tara.id,
          destination: { name: 'Krabi', country: 'TH', lat: 8, lng: 98.9 },
          creator: { username: 'tara', displayName: 'Tara', bio: '', avatarUrl: '' },
          spots: [],
          itineraries: [],
          blogs: [],
        } as never,
      );
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('runs onboarding, services, booking, refunds, kits and extraction', async () => {
    // Admin: fee, price bands, follower band
    expect((await call('admin', 'PUT', '/admin/commerce/settings', { platformFeeBps: 1500 })).body.platformFeePercent).toBe(15);
    const bands = await call('admin', 'PUT', '/admin/price-bands', [
      { kind: 'dm', followerBand: 'default', lowInr: 299, highInr: 699 },
      { kind: 'dm', followerBand: '100k-250k', lowInr: 399, highInr: 899 },
    ]);
    expect(bands.status).toBe(200);
    expect(bands.body.find((b: any) => b.kind === 'call')).toMatchObject({ lowInr: 799 }); // fallback default
    expect((await call('admin', 'PUT', `/admin/creators/${people.aarav.id}/follower-band`, { followerBand: '100k-250k' })).status).toBe(200);

    // Travelers cannot use creator studio
    expect((await call('tara', 'GET', '/me/services')).status).toBe(403);

    // Creator: services with suggestion and take-home
    const services = await call('aarav', 'GET', '/me/services');
    expect(services.body.find((s: any) => s.kind === 'dm').suggestion).toMatchObject({ lowInr: 399, highInr: 899 });
    const dm = await call('aarav', 'PUT', '/me/services/dm', { enabled: true, priceInr: 499 });
    expect(dm.body).toMatchObject({ priceInr: 499, youGetInr: 424.15, enabled: true });
    expect((await call('aarav', 'PUT', '/me/services/call', { enabled: true, priceInr: 999, durationMin: 30 })).status).toBe(200);
    expect((await call('aarav', 'PUT', '/me/services/custom_plan', { enabled: true, priceInr: 2999, slaHours: 120 })).status).toBe(200);
    expect((await call('aarav', 'PUT', '/me/services/dm', { priceInr: 10 })).status).toBe(400);

    // Availability → slots
    const weekly = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [allDay]]));
    const availability = await call('aarav', 'PUT', '/me/availability', { timezone: 'Asia/Kolkata', weekly, maxPerDay: 3 });
    expect(availability.status).toBe(200);
    expect(availability.body.weeklyCallEstimate).toBe(21);
    expect((await call('aarav', 'PUT', '/me/availability', { weekly: { mon: [{ start: '10:00', end: '09:00' }] } })).status).toBe(400);
    expect((await call('aarav', 'PATCH', '/me/creator/settings', { status: 'live', livesIn: 'in' })).body).toMatchObject({ status: 'live', livesIn: 'IN' });

    const slots = await call('', 'GET', '/creators/aarav/slots');
    expect(slots.body.length).toBeGreaterThan(10);
    const slot = slots.body[0];

    // Storefront
    const store = await call('tara', 'GET', '/creators/aarav/storefront');
    expect(store.body.services.map((s: any) => s.kind).sort()).toEqual(['call', 'custom_plan', 'dm']);
    expect(store.body.stories[0].itineraries[0]).toMatchObject({ slug: 'five-days', priceInr: 299 });

    // Book a call: hold, double-booking refused, mock pay
    const booking = await call('tara', 'POST', '/orders', { kind: 'call', creator: 'aarav', details: { startsAt: slot.startsAt, topic: 'Islands' } });
    expect(booking.status).toBe(201);
    expect(booking.body.checkout).toMatchObject({ provider: 'mock', amountInr: 999 });
    expect((await call('vik', 'POST', '/orders', { kind: 'call', creator: 'aarav', details: { startsAt: slot.startsAt } })).status).toBe(409);
    expect((await call('', 'GET', '/creators/aarav/slots')).body[0].startsAt).not.toBe(slot.startsAt);
    expect((await call('vik', 'POST', `/payments/mock/${booking.body.order.id}/confirm`, { outcome: 'success' })).status).toBe(404);
    const failed = await call('tara', 'POST', `/payments/mock/${booking.body.order.id}/confirm`, { outcome: 'failure' });
    expect(failed.body).toMatchObject({ status: 'pending_payment', paymentFailed: true });
    const paid = await call('tara', 'POST', `/payments/mock/${booking.body.order.id}/confirm`, { outcome: 'success' });
    // Nothing is agreed before the creator says yes, but nobody else gets the time.
    expect(paid.body).toMatchObject({ status: 'paid', call: { status: 'held' } });
    expect(Date.parse(paid.body.dueAt)).toBeLessThanOrEqual(Date.parse(slot.startsAt) - 60 * 60 * 1000);
    expect((await call('', 'GET', '/creators/aarav/slots')).body[0].startsAt).not.toBe(slot.startsAt);
    expect((await call('aarav', 'PUT', `/me/creator/orders/${paid.body.id}/meeting-link`, { meetingUrl: 'https://meet.google.com/abc-defg-hij' })).status).toBe(400);
    expect((await call('aarav', 'GET', '/me/creator/earnings')).body.pendingInr).toBe(0);
    expect((await call('aarav', 'GET', '/me/studio')).body.todos).toContainEqual(expect.objectContaining({ mark: 'CALL', title: '1 call to accept' }));
    expect((await call('tara', 'POST', `/me/creator/orders/${paid.body.id}/accept`)).status).toBe(403);
    expect((await call('aarav', 'POST', `/me/creator/orders/${paid.body.id}/accept`)).body).toMatchObject({ status: 'in_progress', dueAt: slot.startsAt, call: { status: 'booked' } });
    expect((await call('aarav', 'POST', `/me/creator/orders/${paid.body.id}/accept`)).status).toBe(400);
    expect((await told('tara'))[0]).toBe('Aarav accepted your call');
    expect((await call('aarav', 'PUT', `/me/creator/orders/${paid.body.id}/meeting-link`, { meetingUrl: 'https://meet.google.com/abc-defg-hij' })).status).toBe(200);
    expect((await call('tara', 'GET', `/orders/${paid.body.id}`)).body.call.meetingUrl).toContain('meet.google.com');
    expect(await told('aarav')).toEqual(['Tara wants a call with you']);
    expect(await told('tara')).toEqual(['The link for your call with Aarav is ready', 'Aarav accepted your call']);
    // Both hear about it an hour before, once.
    for (let i = 0; i < 2; i++) await app.get(OrdersService).sweep(new Date(Date.parse(slot.startsAt) - 30 * 60 * 1000));
    expect(await told('aarav')).toEqual(['Your call with Tara starts soon', 'Tara wants a call with you']);
    expect((await told('tara'))[0]).toBe('Your call with Aarav starts soon');
    // Creator cancels → 100% refund, slot frees up
    const cancelled = await call('aarav', 'POST', `/me/creator/orders/${paid.body.id}/decline`, { reason: 'Travelling' });
    expect(cancelled.body).toMatchObject({ status: 'refunded', refundReason: 'creator_cancelled' });
    expect((await told('tara'))[0]).toBe('Aarav cannot do your call');
    // Nothing is left to do for the creator.
    expect((await call('aarav', 'GET', '/me/notifications')).body.unread).toBe(0);
    expect((await call('', 'GET', '/creators/aarav/slots')).body[0].startsAt).toBe(slot.startsAt);

    // Priority DM: paid, creator reply answers it
    const dmOrder = await call('tara', 'POST', '/orders', { kind: 'dm', creator: 'aarav', details: { question: 'Best time for Phi Phi?' } });
    expect((await call('tara', 'POST', `/orders/${dmOrder.body.order.id}/messages`, { body: 'hi' })).status).toBe(400);
    await call('tara', 'POST', `/payments/mock/${dmOrder.body.order.id}/confirm`, {});
    const inbox = await call('aarav', 'GET', '/me/creator/orders?kind=dm');
    expect(inbox.body[0]).toMatchObject({ status: 'in_progress', youGetInr: 424.15, role: 'creator' });
    // It needs no yes, only an answer in time.
    expect((await call('aarav', 'POST', `/me/creator/orders/${dmOrder.body.order.id}/accept`)).status).toBe(400);
    expect(Date.parse(inbox.body[0].dueAt) - Date.parse(inbox.body[0].paidAt)).toBe(24 * 60 * 60 * 1000);
    expect((await told('aarav'))[0]).toBe('Tara sent you a Priority DM');
    await app.get(OrdersService).sweep(new Date(Date.parse(inbox.body[0].dueAt) - 60 * 60 * 1000));
    expect((await told('aarav'))[0]).toBe('Tara is waiting for your answer');
    expect((await call('aarav', 'POST', `/orders/${dmOrder.body.order.id}/messages`, { body: 'Go early morning.' })).status).toBe(201);
    const answered = (await call('tara', 'GET', '/me/notifications')).body.items[0];
    // What was written stays in the order.
    expect(answered).toMatchObject({ kind: 'order_message', title: 'Aarav answered your Priority DM', body: '', go: `/orders/${dmOrder.body.order.id}` });
    await call('aarav', 'POST', `/orders/${dmOrder.body.order.id}/messages`, { body: 'And bring water.' });
    expect((await told('tara'))[0]).toBe('Aarav sent you 2 messages');
    expect((await call('aarav', 'GET', '/me/notifications')).body.unread).toBe(0);
    expect((await call('tara', 'GET', `/orders/${dmOrder.body.order.id}`)).body.status).toBe('delivered');
    expect((await call('tara', 'POST', `/orders/${dmOrder.body.order.id}/complete`)).body.status).toBe('completed');

    // Custom plan: missed deadline → automatic full refund
    const plan = await call('tara', 'POST', '/orders', {
      kind: 'custom_plan',
      creator: 'aarav',
      details: { tripSlug: 'tara-trip', brief: { destination: 'Krabi', days: 5, travellers: 2, vibe: ['islands'] } },
    });
    await call('tara', 'POST', `/payments/mock/${plan.body.order.id}/confirm`, {});
    expect((await call('aarav', 'POST', `/me/creator/orders/${plan.body.order.id}/deliver`, {})).body.message).toBe('Accept it first');
    const agreed = (await call('aarav', 'POST', `/me/creator/orders/${plan.body.order.id}/accept`)).body;
    expect(agreed.status).toBe('in_progress');
    // The delivery time counts from the yes, not from the payment.
    expect(Date.parse(agreed.dueAt) - Date.now()).toBeGreaterThan(119 * 60 * 60 * 1000);
    expect((await call('aarav', 'POST', `/me/creator/orders/${plan.body.order.id}/deliver`, {})).status).toBe(400);
    await app.get(OrdersService).sweep(new Date(Date.now() + 121 * 60 * 60 * 1000));
    expect((await call('tara', 'GET', `/orders/${plan.body.order.id}`)).body).toMatchObject({ status: 'refunded', refundReason: 'missed_deadline' });
    expect((await told('tara'))[0]).toBe('Aarav did not answer in time');
    expect((await told('aarav'))[0]).toBe('You missed the deadline for Tara');

    // Nobody accepts in time → full refund, and a call's time is free again
    const later = (await call('', 'GET', '/creators/aarav/slots')).body.at(-1);
    const asked = [
      await call('tara', 'POST', '/orders', { kind: 'call', creator: 'aarav', details: { startsAt: later.startsAt } }),
      await call('tara', 'POST', '/orders', { kind: 'custom_plan', creator: 'aarav', details: { brief: { destination: 'Krabi' } } }),
    ].map((row) => row.body.order.id);
    for (const id of asked) await call('tara', 'POST', `/payments/mock/${id}/confirm`, {});
    const before = await told('aarav');
    await app.get(OrdersService).sweep(new Date(Date.now() + 17 * 60 * 60 * 1000));
    expect(await told('aarav')).toEqual(before);
    await app.get(OrdersService).sweep(new Date(Date.now() + 19 * 60 * 60 * 1000));
    expect((await call('aarav', 'GET', '/me/notifications')).body.items[0]).toMatchObject({ title: 'Tara is waiting for your answer', body: expect.stringContaining('Accept by') });
    await app.get(OrdersService).sweep(new Date(Date.now() + 25 * 60 * 60 * 1000));
    for (const id of asked) {
      expect((await call('tara', 'GET', `/orders/${id}`)).body).toMatchObject({ status: 'refunded', refundReason: 'not_accepted' });
      expect((await call('aarav', 'POST', `/me/creator/orders/${id}/accept`)).status).toBe(400);
    }
    expect((await told('tara'))[0]).toBe('Aarav did not accept in time');
    expect((await call('', 'GET', '/creators/aarav/slots')).body.at(-1).startsAt).toBe(later.startsAt);

    // Unpaid holds expire
    const abandoned = await call('vik', 'POST', '/orders', { kind: 'dm', creator: 'aarav', details: { question: 'Visa?' } });
    await app.get(OrdersService).sweep(new Date(Date.now() + 31 * 60 * 1000));
    expect((await call('vik', 'GET', `/orders/${abandoned.body.order.id}`)).body.status).toBe('expired');

    // Content order unlocks the itinerary through the existing purchase list
    const content = await call('vik', 'POST', '/orders', { kind: 'content', ref: { storySlug: 'krabi', itemKind: 'itinerary', itemId: 'five-days' } });
    expect(content.body.checkout.amountInr).toBe(299);
    expect((await call('vik', 'POST', `/payments/mock/${content.body.order.id}/confirm`, {})).body.status).toBe('completed');
    expect((await call('vik', 'GET', '/me/purchases')).body.map((p: any) => p.itemId)).toEqual(['five-days']);
    expect((await call('vik', 'POST', '/orders', { kind: 'content', ref: { storySlug: 'krabi', itemKind: 'itinerary', itemId: 'five-days' } })).status).toBe(409);

    // Earnings and payouts
    const earnings = await call('aarav', 'GET', '/me/creator/earnings');
    expect(earnings.body.availableInr).toBeCloseTo(424.15 + 254.15, 2);
    expect(earnings.body.refundedCount).toBe(4);
    const payouts = await call('admin', 'POST', '/admin/payouts/run');
    expect(payouts.body).toHaveLength(1);
    expect((await call('aarav', 'GET', '/me/creator/earnings')).body.availableInr).toBe(0);

    // Kits: build, publish, traveler view, redirect, add all to packing list
    const kit = await call('aarav', 'POST', '/me/kits', { title: 'Krabi island kit', destination: 'Krabi' });
    const item = await call('aarav', 'POST', `/me/kits/${kit.body.id}/items`, {
      url: 'https://www.amazon.in/dp/B000TEST?tag=aarav-21',
      title: 'Dry bag 20L',
      category: 'pack',
      priceInr: 899,
    });
    expect(item.body).toMatchObject({ store: 'Amazon', priceInr: 899, buyPath: `/r/kits/items/${item.body.id}` });
    await call('aarav', 'POST', `/me/kits/${kit.body.id}/items`, { url: 'https://www.klook.com/activity/1', title: 'Four islands tour', category: 'book', priceInr: 1499 });
    expect((await call('tara', 'GET', `/kits/${kit.body.id}`)).status).toBe(404);
    expect((await call('aarav', 'POST', `/me/kits/${kit.body.id}/publish`, { disclosureAccepted: false })).status).toBe(400);
    expect((await call('aarav', 'POST', `/me/kits/${kit.body.id}/publish`, { disclosureAccepted: true })).body.status).toBe('published');
    const publicKit = await call('tara', 'GET', `/kits/${kit.body.id}`);
    expect(publicKit.body.totalInr).toBe(2398);
    expect(publicKit.body.categories[0].items[0].url).toBeUndefined();
    const redirect = await call('tara', 'GET', `/r/kits/items/${item.body.id}`);
    expect(redirect.status).toBe(302);
    expect(redirect.location).toContain('tag=aarav-21');
    const packing = await call('tara', 'POST', `/trips/tara-trip/packing/from-kit/${kit.body.id}`);
    expect(packing.body.added).toBe(1); // books are not packing items
    expect((await call('tara', 'POST', `/trips/tara-trip/packing/from-kit/${kit.body.id}`)).body.added).toBe(0);
    expect((await call('vik', 'GET', '/trips/tara-trip/packing')).status).toBe(403);
    const mine = await call('aarav', 'GET', '/me/kits');
    expect(mine.body[0].stats).toMatchObject({ views: 1, clicks: 1, addedToLists: 1 });

    // Extraction: queue → worker claims → draft → creator marks published
    const job = await call('aarav', 'POST', '/me/extractions', { urls: ['https://www.instagram.com/reel/ABC123/'] });
    expect(job.body.status).toBe('queued');
    expect((await call('aarav', 'POST', '/me/extractions', { urls: ['https://example.com/x'] })).status).toBe(400);
    const claimed = await call('admin', 'POST', '/internal/extractions/claim');
    expect(claimed.body.job.id).toBe(job.body.id);
    expect((await call('aarav', 'POST', `/me/extractions/${job.body.id}/story`, {})).status).toBe(400); // still running
    expect((await call('admin', 'POST', `/internal/extractions/${job.body.id}/report`, { status: 'needs_review', draft: { schema: 'reel_extraction/1.1', places: [] } })).status).toBe(200);
    expect((await call('aarav', 'GET', '/me/creator/dashboard')).body.drafts).toHaveLength(1);
    expect((await call('aarav', 'POST', `/me/extractions/${job.body.id}/published`, { storySlug: 'krabi', itinerarySlug: 'five-days' })).body.status).toBe('published');

    // Extraction → a new story, spots and itinerary built from the draft
    const second = await call('aarav', 'POST', '/me/extractions', { urls: ['https://www.instagram.com/reel/DEF456/'] });
    await call('admin', 'POST', '/internal/extractions/claim');
    const place = (id: string, name: string, lat: number, category: string, day: number) => ({
      id,
      name: { as_said: name, normalized: name },
      category,
      day,
      evidence: [{ quote: `Go to ${name}` }],
      resolution: { status: 'resolved', location: { lat, lng: 98.9 }, formatted_address: `${name}, Krabi` },
    });
    const draft = {
      schema_version: 'reel_extraction/1.1',
      title: '2 days in Krabi',
      destination: { name: 'Krabi', country_code: 'TH', resolution: { location: { lat: 8.05, lng: 98.9 } } },
      places: [
        place('p1', 'Railay Beach', 8.01, 'sightseeing', 1),
        place('p2', 'Night Market', 8.06, 'not-a-category', 1),
        place('p3', 'Tiger Cave Temple', 8.12, 'sightseeing', 2),
        { id: 'p4', name: { normalized: 'Somewhere vague' }, day: 2 },
      ],
      itinerary: {
        days: [
          { day: 1, title: 'Beaches', summary: 'Railay by longtail, market at night.', blocks: [{ place_id: 'p1', time_hint: 'Go early' }, { place_id: 'p2', note: 'Try the mango sticky rice' }] },
          { day: 2, title: 'Temple', blocks: [{ place_id: 'p3', time_of_day: 'morning' }, { place_id: 'p4', note: 'Lunch nearby' }] },
        ],
      },
    };
    await call('admin', 'POST', `/internal/extractions/${second.body.id}/report`, { status: 'needs_review', draft });
    expect((await call('vik', 'POST', `/me/extractions/${second.body.id}/story`, {})).status).toBe(403); // creators only
    const built = await call('aarav', 'POST', `/me/extractions/${second.body.id}/story`, { placeIds: ['p1', 'p2', 'p3', 'p4'] });
    expect(built.status).toBe(201);
    expect(built.body).toMatchObject({ status: 'published', storySlug: '2-days-in-krabi', itinerarySlug: 'from-reels' });
    const story = (await call('aarav', 'GET', '/stories/2-days-in-krabi')).body;
    const builtStory = story.story ?? story;
    expect(builtStory.spots.map((spot: { id: string; type: string }) => [spot.id, spot.type])).toEqual([
      ['railay-beach', 'sightseeing'],
      ['night-market', 'sightseeing'],
      ['tiger-cave-temple', 'sightseeing'],
    ]);
    const fromReels = builtStory.itineraries.find((item: { slug: string }) => item.slug === 'from-reels');
    expect(fromReels.days).toHaveLength(2);
    expect(fromReels.days[1].blocks).toEqual([
      { kind: 'spot', spotId: 'tiger-cave-temple', body: 'morning' },
      { kind: 'note', body: 'Lunch nearby' },
    ]);
    expect((await call('aarav', 'POST', `/me/extractions/${second.body.id}/story`, {})).status).toBe(400); // already published

    // Storefront trust stats
    const stats = (await call('', 'GET', '/creators/aarav/storefront')).body.stats;
    expect(stats.completedOrders).toBeGreaterThan(0);
    expect(stats).toHaveProperty('replyHours');

    // Invite prefill shows on the invite preview
    const invite = await call('admin', 'POST', '/admin/invites', { expiresInDays: 7 });
    expect(
      (await call('admin', 'PUT', `/admin/invites/${invite.body.token}/prefill`, {
        displayName: 'Aarav Menon',
        handle: '@aarav.wanders',
        platform: 'instagram',
        socialUrl: 'https://instagram.com/aarav.wanders',
      })).status,
    ).toBe(200);
    expect((await call('', 'GET', `/invites/${invite.body.token}`)).body.creator).toMatchObject({ handle: 'aarav.wanders' });
    // One long story: a busy computer needs more than the usual 5 seconds.
  }, 30_000);
});
