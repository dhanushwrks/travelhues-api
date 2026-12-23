import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { PlannerStore } from '../planner/planner.store.js';
import { ViatorDeals } from './viator.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-partners-')), 'store.json');
process.env.ADMIN_TOKEN = 'desk-token-for-tests';
process.env.GETYOURGUIDE_PARTNER_ID = 'GYG1';
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

const dev = '00000000-0000-4000-8000-0000000000b1';
const other = '00000000-0000-4000-8000-0000000000b2';
const creator = '00000000-0000-4000-8000-0000000000a1';

describe('partner links over HTTP', () => {
  let app: INestApplication;
  let base = '';
  const saved = () => JSON.parse(readFileSync(join(dirname(process.env.STORE_PATH!), 'partners.json'), 'utf8'));
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, location: response.headers.get('location') ?? '', robots: response.headers.get('x-robots-tag'), body: (text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text) as any };
  };
  const desk = { authorization: 'Bearer desk-token-for-tests' };

  beforeAll(async () => {
    const guard = (needed: boolean) => ({
      canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest();
        const id = request.header('x-user');
        if (id) request.user = { id, username: 'u', displayName: 'U', email: 'u@x.test', role: 'traveler' };
        return !needed || !!id;
      },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideGuard(UserGuard).useValue(guard(true)).overrideGuard(OptionalUserGuard).useValue(guard(false)).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterAll(async () => {
    await app.close();
    delete process.env.GETYOURGUIDE_PARTNER_ID;
  });

  it('shows priced tours and opens the one that was tapped', async () => {
    expect((await call('POST', '/planner/deals', { want: 'do', destination: 'Thailand', place: 'Krabi' })).body).toMatchObject({ affiliate: false, items: [] });
    const viator = app.get(ViatorDeals, { strict: false });
    const deal = { product: 'A1', title: 'Hong Islands', photo: '', price: 2100, priceBefore: null, currency: 'INR', rating: null, ratingCount: 0, duration: '', earns: true };
    vi.spyOn(viator, 'on', 'get').mockReturnValue(true);
    const search = vi.spyOn(viator, 'search').mockResolvedValue([deal]);
    const link = vi.spyOn(viator, 'linkFor').mockImplementation(async (product, click) => `https://www.viator.com/tours/K/H/d1-${product}?pid=P1&campaign=${click}`);
    try {
      const found = (await call('POST', '/planner/deals', { want: 'do', destination: 'Thailand', place: 'Krabi', name: 'Hong islands by speedboat', start: '2027-03-06', end: '2027-03-08' })).body;
      expect(search).toHaveBeenCalledWith('Krabi Hong islands speedboat', expect.objectContaining({ start: '2027-03-06' }));
      expect(found).toMatchObject({ partner: 'Viator', affiliate: true, items: [{ price: 2100, go: { partner: 'viator', product: 'A1' } }] });
      expect(found.items[0].earns).toBeUndefined();
      const opened = (await call('POST', '/bookings/redirect', { ...found.items[0].go, surface: 'deal' })).body;
      expect(opened).toMatchObject({ url: `https://www.viator.com/tours/K/H/d1-A1?pid=P1&campaign=${opened.clickId}`, affiliate: true });
      // The tour is gone or Viator is down: a search still opens.
      link.mockRejectedValue(new Error('down'));
      expect((await call('POST', '/bookings/redirect', { ...found.items[0].go, surface: 'deal' })).body).toMatchObject({ url: expect.stringContaining('/searchResults/all?text=Krabi'), affiliate: false });
      // Beside a stay it is the town that is searched, not the hotel.
      await call('POST', '/planner/deals', { want: 'stay', destination: 'Thailand', place: 'Krabi', name: 'Centara' });
      expect(search).toHaveBeenLastCalledWith('Krabi Thailand', expect.anything());
      search.mockRejectedValue(new Error('down'));
      expect((await call('POST', '/planner/deals', { want: 'do', destination: 'Thailand', place: 'Krabi' })).body.items).toEqual([]);
    } finally {
      vi.restoreAllMocks();
    }
    const page = await call('GET', '/partners/price-card/843710');
    expect(page.body).toContain('data-gyg-partner-id="GYG1"');
    expect((await call('GET', '/partners/price-card/5')).status).toBe(404);
    for (const click of saved().clicks) expect(click.surface).toBe('deal');
    writeFileSync(join(dirname(process.env.STORE_PATH!), 'partners.json'), JSON.stringify({ ...saved(), clicks: [] }));
  });

  it('counts a tap, ties it to the trip and its creator, and imports what it earned', async () => {
    const answers = { destination: 'Thailand', areas: ['Krabi'], dateMode: 'specific', startDate: '2027-03-09', endDate: '2027-03-15', who: 'Couple', budget: 'Comfort' };
    const plan = (await call('POST', '/plans', { mode: 'self', answers, items: [] }, { 'x-user': dev })).body;
    const store = app.get(PlannerStore);
    const row = store.find('plans', (item) => item.id === plan.id)!;
    await store.put('templates', { id: 'tpl-1', creatorId: creator } as any);
    await store.put('plans', { ...row, templateId: 'tpl-1' });

    const checks = Object.fromEntries(plan.checks.map((check: any) => [check.key, check]));
    expect(checks.esim.partners[0]).toMatchObject({ partner: 'Airalo', affiliate: false });
    expect(checks['money-sim']).toMatchObject({ partners: [{ partner: 'BookMyForex' }], spending: { perDay: 4000, days: 7, people: 2 } });
    expect(checks.insurance).toMatchObject({ partners: [{ partner: 'Policybazaar', affiliate: false }], partnersTitle: 'Get it now' });

    const options = (await call('POST', '/planner/flight-options', { answers, from: 'BLR' })).body;
    expect(options).toMatchObject({ to: 'KBV', options: [] });
    const flight = await call('POST', '/bookings/redirect', { ...options.links[0].go, surface: 'flights', tripId: plan.id }, { 'x-user': dev });
    expect(flight.body).toMatchObject({ url: 'https://www.aviasales.com/search/BLR0903KBV15032', affiliate: false, disclosure: '' });

    const tour = await call('POST', '/bookings/redirect', { partner: 'getyourguide', place: 'Krabi', surface: 'item', tripId: plan.id }, { 'x-user': dev });
    expect(tour.body.clickId).toMatch(/^th[a-z0-9]{20}$/);
    expect(tour.body.url).toBe(`https://www.getyourguide.com/krabi-l2174/?partner_id=GYG1&cmp=${tour.body.clickId}`);
    expect(tour.body.disclosure).toContain('commission');
    expect(tour.body.url).not.toContain(dev);

    // Someone else's trip is not theirs to earn from.
    await call('POST', '/bookings/redirect', { partner: 'klook', words: 'Krabi kayak', tripId: plan.id }, { 'x-user': other });
    expect(saved().clicks.map((click: any) => [click.partner, click.userId, click.planId, click.creatorId])).toEqual([
      ['aviasales', dev, plan.id, creator],
      ['getyourguide', dev, plan.id, creator],
      ['klook', other, null, null],
    ]);

    const rows = [
      { bookingRef: 'B1', clickRef: tour.body.clickId, status: 'pending', amount: 210.5, currency: 'INR' },
      { bookingRef: 'B2', status: 'confirmed', amount: 3, currency: 'USD' },
      { bookingRef: 'B3', status: 'soon', amount: 3, currency: 'USD' },
    ];
    expect((await call('POST', '/admin/partners/commissions', { partner: 'getyourguide', rows })).status).toBe(401);
    expect((await call('POST', '/admin/partners/commissions', { partner: 'getyourguide', rows }, desk)).body).toMatchObject({ created: 2, updated: 0, matched: 1, errors: [{ row: 3 }] });
    // The same report later, now confirmed and without our click number.
    expect((await call('POST', '/admin/partners/commissions', { partner: 'getyourguide', rows: [{ bookingRef: 'B1', status: 'confirmed', amount: 200, currency: 'INR' }] }, desk)).body).toMatchObject({ created: 0, updated: 1 });
    const list = (await call('GET', '/admin/partners/commissions', undefined, desk)).body;
    expect(list.find((item: any) => item.bookingRef === 'B1')).toMatchObject({ amount: 200, status: 'confirmed', creatorId: creator, clickRef: tour.body.clickId });
    const overview = (await call('GET', '/admin/partners?days=7', undefined, desk)).body;
    expect(overview.totals).toMatchObject({ clicks: 3 });
    expect(overview.partners.find((item: any) => item.key === 'getyourguide')).toMatchObject({ connected: true, clicks: 1, commissions: expect.arrayContaining([{ currency: 'INR', bookings: 1, pending: 0, confirmed: 200, cancelled: 0 }]) });
    expect(JSON.stringify(overview)).not.toContain('GYG1');
  });

  it('sends website visitors on, without counting robots', async () => {
    const before = saved().clicks.length;
    const link = await call('GET', '/r/go/viator?words=Krabi%20kayak&surface=guide-krabi');
    expect(link).toMatchObject({ status: 302, location: 'https://www.viator.com/searchResults/all?text=Krabi%20kayak', robots: 'noindex, nofollow' });
    expect(saved().clicks.length).toBe(before + 1);
    await call('GET', '/r/go/viator?words=Krabi', undefined, { 'user-agent': 'Googlebot/2.1' });
    expect(saved().clicks.length).toBe(before + 1);
    expect((await call('GET', '/r/go/evil?u=https://evil.test')).status).toBe(400);
    expect((await call('GET', '/r/go/airalo?destination=Kerala')).status).toBe(400);
  });
});
