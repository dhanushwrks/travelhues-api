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

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-planner-')), 'store.json');
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

type Person = { id: string; username: string; displayName: string; email: string; role: 'traveler' | 'tcc' };
const people: Record<string, Person> = {
  aarav: { id: '00000000-0000-4000-8000-0000000000a1', username: 'aarav', displayName: 'Aarav', email: 'a@x.test', role: 'tcc' },
  dev: { id: '00000000-0000-4000-8000-0000000000b1', username: 'dev', displayName: 'Dev', email: 'd@x.test', role: 'traveler' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', username: 'meera', displayName: 'Meera', email: 'm@x.test', role: 'traveler' },
};

const answers = { destination: 'Vietnam', month: 'Mar 2027', lengthLabel: '5 to 7 days', who: 'Couple', travellers: 2, budget: 'Comfort', pace: 'Balanced', interests: ['Food'] };

describe('trip planner over HTTP', () => {
  let app: INestApplication;
  let base = '';

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who) headers['x-user'] = who;
    const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };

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
        draft.profiles.push({ ...person, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
      }
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('plans a trip myself: bookings first, then the days', async () => {
    const created = await call('dev', 'POST', '/plans', { answers, mode: 'self', flights: 'attached', nights: [2, 1, 3] });
    expect(created.status).toBe(201);
    const plan = created.body;
    expect(plan.nights).toBe(6);
    expect(plan.days).toHaveLength(7);
    expect(plan.days[0].stay).toBe('Old quarter boutique hotel');
    expect(plan.checks).toHaveLength(3);

    // Someone else cannot read it.
    expect((await call('meera', 'GET', `/plans/${plan.id}`)).status).toBe(403);

    // One more night in Hanoi pushes the later stays and the flight home by a day.
    const longer = await call('dev', 'PATCH', `/plans/${plan.id}/stops/${plan.stops[0].id}`, { nights: 3 });
    expect(longer.body.days).toHaveLength(8);
    const home = longer.body.days[7].items.find((i: any) => i.title === 'Flight home');
    expect(home).toBeTruthy();

    // Add a place, then book a stay through a partner.
    const added = await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Sight', title: 'Temple of Literature', source: 'search' });
    expect(added.body.days[1].items.some((i: any) => i.title === 'Temple of Literature')).toBe(true);
    const stay = longer.body.stops[1];
    const quotes = await call('dev', 'GET', `/plans/${plan.id}/items/${stay.itemId}/quotes`);
    expect(quotes.body.quotes).toHaveLength(3);
    const booked = await call('dev', 'PATCH', `/plans/${plan.id}/items/${stay.itemId}`, { booking: 'booked', partner: quotes.body.quotes[1].partner });
    expect(booked.body.stops[1].booking).toBe('booked');
    expect(booked.body.bookings.done).toBeGreaterThan(2);

    const offers = await call('dev', 'GET', `/plans/${plan.id}/days/2/offers`);
    expect(offers.body.picks).toHaveLength(4);

    const list = await call('dev', 'GET', '/me/plans');
    expect(list.body).toHaveLength(1);
  });

  it('lets a creator build a trip that travelers unlock and plan from', async () => {
    expect((await call('dev', 'GET', '/me/studio')).status).toBe(403);
    const built = await call('aarav', 'POST', '/me/studio/trips', {
      title: 'Vietnam, my way',
      country: 'Vietnam',
      price: 499,
      freeDays: 1,
      stops: [
        { place: 'Hanoi', nights: 2, stayName: 'Old Quarter boutique hotel', stayPick: 'a', nightly: 3200 },
        { place: 'Sapa', nights: 1, stayName: 'My linked stay', stayPick: 'own', affiliateUrl: 'https://example.com/stay' },
      ],
      days: [
        { title: 'Hanoi', place: 'Hanoi', items: [{ name: 'Street food lane', sub: 'Your pick', kind: 'Food' }] },
        { title: 'Hanoi', place: 'Hanoi', items: [] },
        { title: 'Sapa', place: 'Sapa', items: [{ name: 'eSIM', sub: 'Data partner A', kind: 'Buy' }] },
      ],
    });
    expect(built.status).toBe(201);
    expect(built.body.tally.ownLinks).toBe(1);

    const catalog = await call('', 'GET', '/planner/catalog?country=Vietnam&source=Creators');
    expect(catalog.body.map((t: any) => t.title)).toContain('Vietnam, my way');

    const locked = await call('dev', 'GET', `/planner/templates/${built.body.id}`);
    expect(locked.body.unlocked).toBe(false);
    expect(locked.body.days[1].locked).toBe(true);
    expect((await call('dev', 'POST', '/plans', { answers, mode: 'creator', templateId: built.body.id })).status).toBe(403);

    // Mock payments stay off in production unless switched on.
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    expect((await call('dev', 'POST', `/planner/templates/${built.body.id}/unlock`)).status).toBe(403);
    process.env.NODE_ENV = env;

    const open = await call('dev', 'POST', `/planner/templates/${built.body.id}/unlock`);
    expect(open.body.unlocked).toBe(true);
    const plan = await call('dev', 'POST', '/plans', { answers, mode: 'creator', templateId: built.body.id });
    expect(plan.status).toBe(201);
    expect(plan.body.days).toHaveLength(4);

    // Host it as a group trip; a traveler pays a deposit.
    const group = await call('aarav', 'POST', '/me/studio/groups', {
      templateId: built.body.id,
      title: 'Vietnam group',
      startsOn: '2027-03-07',
      endsOn: '2027-03-10',
      seats: 4,
      price: 32000,
      depositPct: 30,
      included: ['Stays for every night'],
    });
    expect(group.status).toBe(201);
    const joined = await call('meera', 'POST', `/group-trips/${group.body.slug}/join`, { seats: 2 });
    expect(joined.body.filled).toBe(2);
    const mine = await call('aarav', 'GET', `/me/studio/groups/${group.body.id}`);
    expect(mine.body.collected).toBe(19200);
    expect(mine.body.balancesDue).toBe(1);
    expect((await call('dev', 'POST', `/group-trips/${group.body.slug}/join`, { seats: 3 })).status).toBe(400);

    // Marketplace and storefront.
    const products = await call('aarav', 'POST', '/me/studio/products', { url: 'https://shop.example.com/cubes', category: 'Gear' });
    const boosted = await call('aarav', 'PATCH', `/me/studio/products/${products.body[0].id}`, { boost: true });
    expect(boosted.body[0].boosted).toBe(true);
    const offers = await call('aarav', 'GET', '/me/studio/offers');
    expect(offers.body).toHaveLength(2);
    await call('aarav', 'POST', `/me/studio/offers/${offers.body[0].id}/accept`);
    const layout = await call('aarav', 'PUT', '/me/studio/storefront', {
      sections: ['trips', 'feat', 'group', 'gear', 'help', 'reels'],
      hidden: ['reels'],
      featuredTemplateId: built.body.id,
      reelLinks: { 'reel-1': built.body.id },
    });
    expect(layout.status).toBe(200);
    const page = await call('', 'GET', '/creators/aarav/page');
    expect(page.body.sections).toEqual(['trips', 'feat', 'group', 'gear', 'help']);
    expect(page.body.featured.id).toBe(built.body.id);

    const home = await call('aarav', 'GET', '/me/studio');
    expect(home.body.stats.unlocks).toBe(1);
    expect(home.body.todos.some((t: any) => t.mark === 'GROUP')).toBe(true);
    expect(home.body.earnings.rows.find((r: any) => r.key === 'unlocks').amount).toBeCloseTo(399.2);
  });
});
