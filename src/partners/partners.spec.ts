import { afterEach, describe, expect, it, vi } from 'vitest';
import { earns, isSampleLink, partnerKeys, partnerLink, partners, partnerUrl, verticals } from './partner-links.js';
import { parseCommission, parseOpen } from './partners.parse.js';

afterEach(() => vi.unstubAllEnvs());

const flight = { from: 'BLR', to: 'BKK', start: '2027-03-09', end: '2027-03-15', adults: 2, destination: 'Thailand' };

describe('partner links', () => {
  it('fills in the search on each partner page', () => {
    expect(partnerUrl('aviasales', flight, 'c')).toBe('https://www.aviasales.com/search/BLR0903BKK15032');
    expect(partnerUrl('aviasales', { ...flight, infants: 1 }, 'c')).toBe('https://www.aviasales.com/search/BLR0903BKK1503201');
    expect(partnerUrl('aviasales', { ...flight, end: undefined }, 'c')).toBe('https://www.aviasales.com/search/BLR0903BKK2');
    expect(partnerUrl('aviasales', { from: 'BLR', to: 'BKK', adults: 2, month: '2027-03' }, 'c')).toBe('https://www.aviasales.com/?params=BLRBKK2');
    expect(partnerUrl('skyscanner', flight, 'c')).toContain('/flights/blr/bkk/270309/270315/?adultsv2=2');
    expect(partnerUrl('skyscanner', { from: 'BLR', to: 'BKK', month: '2027-03' }, 'c')).toContain('oym=2703&iym=2703');
    expect(partnerUrl('booking', { place: 'Krabi', destination: 'Thailand', start: '2027-03-09', end: '2027-03-12', adults: 4 }, 'c')).toBe(
      'https://www.booking.com/searchresults.html?ss=Krabi+Thailand&group_adults=4&group_children=0&no_rooms=2&checkin=2027-03-09&checkout=2027-03-12',
    );
    expect(partnerUrl('airalo', { destination: 'Bali' }, 'c')).toBe('https://www.airalo.com/indonesia-esim');
    expect(partnerUrl('airalo', { destination: 'Kerala' }, 'c')).toBe('');
  });

  it('earns only when a usable link or tag is set, and then carries the click', () => {
    expect(partnerKeys.filter(earns)).toEqual([]);
    vi.stubEnv('AVIASALES_AFFILIATE_LINK', 'https://tp.test/r?marker=1.{click}&u={url}');
    expect(partnerUrl('aviasales', flight, 'th_1')).toBe('https://tp.test/r?marker=1.th_1&u=https%3A%2F%2Fwww.aviasales.com%2Fsearch%2FBLR0903BKK15032');
    vi.stubEnv('VIATOR_AFFILIATE_PARAMS', '?pid=P1&campaign={click}');
    expect(partnerUrl('viator', { words: 'Krabi kayak' }, 'th_2')).toBe('https://www.viator.com/searchResults/all?text=Krabi%20kayak&pid=P1&campaign=th_2');
    vi.stubEnv('GETYOURGUIDE_PARTNER_ID', 'ABC');
    expect(partnerUrl('getyourguide', { place: 'Krabi' }, 'th_3')).toBe('https://www.getyourguide.com/krabi-l2174/?partner_id=ABC&cmp=th_3');
    // No place for our page: nothing is earned, so the plain page opens and nothing is claimed.
    vi.stubEnv('KLOOK_AFFILIATE_LINK', 'https://klook.test/home');
    expect(earns('klook')).toBe(false);
    expect(partnerUrl('klook', { words: 'Krabi' }, 'c')).toContain('https://www.klook.com/');
  });

  it('builds the tracking links our partner accounts give', () => {
    vi.stubEnv('KLOOK_AFFILIATE_LINK', 'https://affiliate.klook.com/redirect?aid=11&aff_adid=22&k_site={url}');
    vi.stubEnv('VIATOR_AFFILIATE_PARAMS', 'pid=P00&mcid=33&medium=link&campaign={click}');
    vi.stubEnv('SKYSCANNER_AFFILIATE_LINK', 'https://sky.test/c/1/2/3?subId1={click}&u={url}');
    const target = (link: string, name: string) => new URL(new URL(link).searchParams.get(name)!);
    expect(target(partnerUrl('klook', { words: 'Krabi kayak' }, 'th1'), 'k_site').href).toBe('https://www.klook.com/en-IN/search/result/?query=Krabi%20kayak');
    expect(Object.fromEntries(new URL(partnerUrl('viator', { words: 'Krabi kayak' }, 'th1')).searchParams)).toEqual({ text: 'Krabi kayak', pid: 'P00', mcid: '33', medium: 'link', campaign: 'th1' });
    const sky = partnerUrl('skyscanner', { from: 'BLR', to: 'BKK', start: '2027-03-06', end: '2027-03-11', adults: 2 }, 'th1');
    expect(new URL(sky).searchParams.get('subId1')).toBe('th1');
    expect(target(sky, 'u').pathname).toBe('/transport/flights/blr/bkk/270306/270311/');
    expect(target(sky, 'u').searchParams.get('adultsv2')).toBe('2');
  });

  it('opens Trip.com only where it can fill in the search', () => {
    vi.stubEnv('TRIPCOM_AFFILIATE_PARAMS', 'Allianceid=1&SID=2&trip_sub1={click}');
    const flight = new URL(partnerUrl('tripcom', { from: 'BLR', to: 'BKK', start: '2027-03-06', end: '2027-03-11', adults: 2, children: 1, business: true }, 'th1'));
    expect(flight.pathname).toBe('/flights/showfarefirst');
    expect(Object.fromEntries(flight.searchParams)).toMatchObject({ dcity: 'blr', acity: 'bkk', ddate: '2027-03-06', rdate: '2027-03-11', triptype: 'rt', class: 'c', quantity: '2', childqty: '1', trip_sub1: 'th1' });
    const stay = new URL(partnerUrl('tripcom', { place: 'Phi Phi', start: '2027-03-06', end: '2027-03-08', adults: 4 }, 'th1'));
    expect(Object.fromEntries(stay.searchParams)).toMatchObject({ city: '1228', checkin: '2027-03-06', checkout: '2027-03-08', adult: '4', crn: '2', SID: '2' });
    expect(partnerUrl('tripcom', { place: 'Pai', start: '2027-03-06', end: '2027-03-08' }, 'th1')).toBe('');
    expect(partnerUrl('tripcom', { from: 'BLR', to: 'BKK', month: '2027-03' }, 'th1')).toBe('');
  });

  it('opens an ordinary insurance page until there is a partner', () => {
    expect(partnerLink('insurance', 'insurance', '', { destination: 'Thailand' })[0]).toMatchObject({ partner: 'Policybazaar', affiliate: false });
    expect(partnerUrl('insurance', {}, 'th_4')).toBe('https://www.policybazaar.com/travel-insurance/');
    vi.stubEnv('INSURANCE_AFFILIATE_LINK', 'https://cover.test/plans?ref={click}');
    vi.stubEnv('INSURANCE_NAME', 'Cover Co');
    expect(partnerLink('insurance', 'insurance', '', { destination: 'Thailand' })[0]).toMatchObject({ partner: 'Cover Co', affiliate: true });
    expect(partnerUrl('insurance', {}, 'th_4')).toBe('https://cover.test/plans?ref=th_4');
  });

  it('opens the Atlys page of a country until we have a link', () => {
    expect(partnerLink('atlys', 'visa', '', { destination: 'Korea' })[0]).toMatchObject({ partner: 'Atlys', affiliate: false });
    expect(partnerUrl('atlys', { destination: 'Bali' }, 'th_5')).toBe('https://www.atlys.com/en-IN/visa/indonesia-visa');
    expect(partnerLink('atlys', 'visa', '', { destination: 'Nepal' })).toEqual([]);
    vi.stubEnv('ATLYS_AFFILIATE_LINK', 'https://atlys.test/go?ref={click}');
    expect(partnerUrl('atlys', { destination: 'Japan' }, 'th_5')).toBe('https://atlys.test/go?ref=th_5');
  });

  it('sends back only what the search needs, and reads it as sent', () => {
    const [link] = partnerLink('booking', 'stay', 'Hotels', { place: 'Krabi', destination: 'Thailand', adults: 2, children: 0, start: '' });
    expect(link.go).toEqual({ partner: 'booking', vertical: 'stay', place: 'Krabi', destination: 'Thailand', adults: 2 });
    expect(partnerUrl('booking', parseOpen(link.go).search, 'c')).toBe(partnerUrl('booking', { place: 'Krabi', destination: 'Thailand', adults: 2 }, 'c'));
  });

  it('knows the made-up offers', () => {
    expect(isSampleLink('https://example.com/book/x')).toBe(true);
    expect(isSampleLink('https://www.example.com/')).toBe(true);
    expect(isSampleLink('https://notexample.com/')).toBe(false);
    expect(isSampleLink('https://www.klook.com/?u=example.com')).toBe(false);
  });

  it('sells each kind of thing somewhere', () => {
    for (const vertical of verticals) expect(Object.values(partners).some((row) => row.verticals.includes(vertical))).toBe(true);
  });
});

describe('what people send', () => {
  it('refuses unknown partners and drops odd searches', () => {
    expect(() => parseOpen({ partner: 'https://evil.test' })).toThrow('not one we work with');
    expect(() => parseOpen({ partner: 'toString' })).toThrow('not one we work with');
    expect(() => parseOpen({ partner: 'klook', vertical: 'flight' })).toThrow('does not sell that');
    expect(parseOpen({ partner: 'aviasales', from: 'blr', to: '../x', start: '2027-02-31', end: '2027-03-01', adults: '99', tripId: 'x' })).toMatchObject({
      vertical: 'flight',
      search: { from: 'BLR', to: undefined, start: undefined, end: undefined, adults: 12 },
      planId: null,
      surface: 'unknown',
    });
  });

  it('reads one row of a partner report', () => {
    expect(parseCommission({ bookingRef: 4821, clickRef: 'th_1', status: 'Confirmed', amount: '125.50', currency: 'inr', bookedOn: '2027-03-09' })).toEqual({
      bookingRef: '4821',
      clickRef: 'th_1',
      status: 'confirmed',
      amountMinor: 12550,
      currency: 'INR',
      bookedOn: '2027-03-09',
    });
    expect(parseCommission({ bookingRef: 'A', status: 'pending', amount: 500, currency: 'JPY' }).amountMinor).toBe(500);
    for (const bad of [{ amount: '' }, { amount: 'ten' }, { amount: -1 }, { status: 'paid' }, { currency: '₹' }, { bookedOn: '09/03/2027' }, { bookingRef: '' }]) {
      expect(() => parseCommission({ bookingRef: 'A', status: 'pending', amount: 1, currency: 'INR', ...bad })).toThrow();
    }
  });
});
