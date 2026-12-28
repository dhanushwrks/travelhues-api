import { describe, expect, it } from 'vitest';
import { parseCheck, parseSavedLink, parseTraveler, passportLines, passportSummary } from './before-you-go.js';
import { entryGuide, passportNeededUntil, passportState, planChecks } from './entry-rules.js';
import { allLocalApps } from './local-apps.js';
import { areaNamed, areasFor, hopBetween, movesBetween } from './planner.areas.js';
import { packingIdeas, parsePackingItems } from './packing.js';
import { destinations, stockCovers, systemTemplates } from './planner.catalog.js';
import { dailySpending, tripBudget } from './trip-budget.js';
import { visaFree, visaFreeCard } from './visa-free.js';

const keys = (country: string, places: string[], landing = '2027-03-10') => planChecks(entryGuide(country, 'IN', landing), landing, 6, places).map((row) => row.key);

describe('entry rules by country', () => {
  it('knows the day Malaysia starts asking Indians for a visa', () => {
    expect(entryGuide('Malaysia', 'IN', '2026-12-31')).toMatchObject({ headline: 'No visa for up to 30 days', maxVisaFreeDays: 30 });
    const after = entryGuide('Malaysia', 'IN', '2027-01-01')!;
    expect(after).toMatchObject({ headline: 'eVISA needed from 1 January 2027', maxVisaFreeDays: null, specific: true });
    // Nothing to upload when no visa is needed; a longer trip needs one.
    const thai = entryGuide('Thailand', 'IN')!;
    expect(planChecks(thai, '2027-01-20', 5, ['Krabi'])[0].attach).toBe('');
    expect(planChecks(thai, '2027-01-20', 40, ['Krabi'])[0].attach).toBe('Visa or e-visa');
    expect(planChecks(after, '2027-01-20', 5, ['Penang'])[0]).toMatchObject({ key: 'visa', dueOn: '2027-01-06', urgent: true, attach: 'Visa or e-visa' });
    // Without a date, the rule that is about to be the only one.
    expect(entryGuide('Malaysia', 'IN')!.headline).toBe(after.headline);
  });

  it('asks for the Bali levy only on trips that go to Bali', () => {
    expect(keys('Indonesia', ['Ubud', 'Yogyakarta'])).toContain('bali-levy');
    expect(keys('Bali', ['Ubud'])).toContain('bali-levy');
    expect(keys('Indonesia', ['Yogyakarta', 'Labuan Bajo'])).not.toContain('bali-levy');
    // A place we do not know could be in Bali.
    expect(keys('Indonesia', ['Lovina'])).toContain('bali-levy');
  });

  it('gives every guide the lines people act on, with official links only', () => {
    for (const country of ['Thailand', 'Indonesia', 'Malaysia', 'Vietnam']) expect(keys(country, [])).toEqual(expect.arrayContaining(['visa', 'passport', 'flights', 'stay', 'insurance', 'money-sim', 'esim']));
    for (const country of ['Thailand', 'Indonesia', 'Malaysia']) {
      const links = [entryGuide(country, 'IN', '2027-03-10')!, entryGuide(country, 'GB')!].flatMap((guide) => [...guide.sources, ...guide.rules.flatMap((rule) => rule.links)]);
      for (const { url } of links) expect(new URL(url).hostname).toMatch(/(\.go\.th|thaiembassy\.org|\.go\.id|\.gov\.my|\.gov\.in)$/);
    }
    expect(entryGuide('Malaysia', 'GB')!.rules.map((rule) => rule.key)).toEqual(['visa', 'passport', 'arrival-card', 'flights', 'stay', 'insurance', 'money-sim', 'esim', 'apps']);
  });

  it('says what to do when the trip is longer than the visa', () => {
    expect(planChecks(entryGuide('Indonesia', 'IN'), '', 34, [])[0].sub).toContain('35 days, more than 30: extend the visa');
  });
});

describe('Japan, Korea and Vietnam', () => {
  const line = (country: string, key: string, landing = '2027-04-10') => planChecks(entryGuide(country, 'IN', landing), landing, 6, []).find((row) => row.key === key)!;

  it('says a visa is needed, from official pages only', () => {
    for (const country of ['Japan', 'Korea', 'South Korea', 'Vietnam']) {
      const guide = entryGuide(country, 'IN', '2027-04-10')!;
      expect(guide).toMatchObject({ specific: true, maxVisaFreeDays: null, stay: { days: 90 } });
      expect(line(country, 'visa')).toMatchObject({ urgent: true });
      expect(line(country, 'visa').attach).not.toBe('');
      for (const { url } of [...guide.sources, ...guide.rules.flatMap((rule) => rule.links)]) expect(new URL(url).hostname).toMatch(/(\.go\.jp|\.go\.kr|\.gov\.vn|\.gov\.in|^evisa\.gov\.vn|^vietnam\.travel)$/);
      // We hold nothing for other passports.
      expect(entryGuide(country, 'GB')).toMatchObject({ specific: false, headline: 'Check visa rules' });
    }
    expect(line('Japan', 'visa')).toMatchObject({ opensOn: '2027-01-10', dueOn: '2027-03-11' });
  });

  it('knows the Korean arrival card is on paper while its site is closed', () => {
    expect(line('Korea', 'arrival-card', '2027-01-06')).toMatchObject({ title: 'Arrival card, on paper', urgent: false, opensOn: null });
    expect(line('Korea', 'arrival-card', '2027-01-07')).toMatchObject({ title: 'Korea e-Arrival card', opensOn: '2027-01-04' });
  });
});

describe('the UAE, Turkey and Singapore', () => {
  const visaOf = (name: string) => entryGuide(name, 'IN')!.rules.find((rule) => rule.key === 'visa')!;

  it('says a visa is needed, from government pages only', () => {
    for (const name of ['Dubai', 'Abu Dhabi', 'United Arab Emirates', 'Turkey', 'Türkiye', 'Singapore']) {
      const guide = entryGuide(name, 'IN')!;
      expect(guide.specific, name).toBe(true);
      expect(guide.headline).toBe('Visa needed before you fly');
      expect(visaOf(name)).toMatchObject({ urgent: true, attach: expect.stringContaining('Visa') });
      for (const { url } of [...guide.sources, ...guide.rules.flatMap((rule) => rule.links)]) expect(url).toMatch(/^https:\/\/([a-z-]+\.)*(u\.ae|gdrfad\.gov\.ae|mfa\.gov\.tr|evisa\.gov\.tr|ica\.gov\.sg|passportindia\.gov\.in)(\/|$)/);
    }
    expect(entryGuide('Dubai', 'IN')!.countryName).toBe('United Arab Emirates');
  });

  it('asks for the arrival card only in Singapore, and says nothing about other passports', () => {
    expect(['Dubai', 'Turkey', 'Singapore'].filter((name) => entryGuide(name, 'IN')!.rules.some((rule) => rule.key === 'arrival-card'))).toEqual(['Singapore']);
    for (const name of ['Dubai', 'Turkey', 'Singapore']) expect(entryGuide(name, 'US')!.specific).toBe(false);
  });

  it('warns when the trip is longer than the visa', () => {
    const line = (nights: number) => planChecks(entryGuide('Turkey', 'IN'), '2027-04-01', nights, []).find((row) => row.key === 'visa')!;
    expect(line(6)).toMatchObject({ sub: visaOf('Turkey').sub, dueOn: '2027-03-02' });
    expect(line(40).sub).toContain('more than 30');
  });
});

describe('China, Georgia, Armenia and Azerbaijan', () => {
  const four = ['China', 'Georgia', 'Armenia', 'Azerbaijan'];
  const line = (name: string, key: string, nights = 6) => planChecks(entryGuide(name, 'IN'), '2027-04-10', nights, []).find((row) => row.key === key)!;

  it('says a visa is needed, from government pages only', () => {
    for (const name of four) {
      const guide = entryGuide(name, 'IN')!;
      expect(guide, name).toMatchObject({ specific: true, countryName: name, maxVisaFreeDays: null, headline: expect.stringMatching(/isa needed before you fly$/) });
      expect(line(name, 'visa')).toMatchObject({ urgent: true, attach: expect.stringMatching(/visa/i) });
      for (const { url } of [...guide.sources, ...guide.rules.flatMap((rule) => rule.links)]) expect(url).toMatch(/^https:\/\/([a-z-]+\.)*(china-embassy\.gov\.cn|mfa\.gov\.cn|nia\.gov\.cn|mfa\.gov\.ge|evisa\.gov\.ge|gnta\.ge|mfa\.am|gov\.az|mea\.gov\.in|passportindia\.gov\.in)(\/|$)/);
      expect(entryGuide(name, 'GB')!.specific).toBe(false);
    }
  });

  it('asks for an arrival card only in China, and insurance where it is a must', () => {
    expect(four.filter((name) => entryGuide(name, 'IN')!.rules.some((rule) => rule.key === 'arrival-card'))).toEqual(['China']);
    expect(four.filter((name) => !line(name, 'insurance').optional)).toEqual(['Georgia', 'Armenia']);
  });

  it('warns when the trip is longer than the visa', () => {
    expect(line('Azerbaijan', 'visa', 29).sub).toContain('US$20');
    expect(line('Azerbaijan', 'visa', 35).sub).toContain('more than 30');
  });

  it('never sends anyone over a closed border', () => {
    expect(movesBetween('Baku', 'Tbilisi', 'Azerbaijan', 'Georgia').map((row) => row.kind)).toEqual(['Flight']);
    expect(movesBetween('Yerevan', 'Baku', 'Armenia', 'Azerbaijan').map((row) => row.kind)).toEqual(['Flight']);
    expect(movesBetween('Tbilisi', 'Yerevan', 'Georgia', 'Armenia').map((row) => row.kind)).toEqual(['Commute', 'Train']);
  });

  it('names no app that people in India cannot get', () => {
    expect(line('China', 'apps').apps.map((row) => row.name)).not.toEqual(expect.arrayContaining(['Alipay']));
    expect(line('China', 'money-sim').steps.join(' ')).toContain('Neither is in the app stores in India');
  });
});

describe('Sri Lanka', () => {
  it('asks Indians for the free ETA, from official pages only', () => {
    const guide = entryGuide('Sri Lanka', 'IN')!;
    expect(guide).toMatchObject({ specific: true, country: 'LK', maxVisaFreeDays: 30, headline: 'Free ETA needed before you fly' });
    for (const { url } of [...guide.sources, ...guide.rules.flatMap((rule) => rule.links)]) expect(url).toMatch(/^https:\/\/([a-z-]+\.)*(gov\.lk|mea\.gov\.in|passportindia\.gov\.in)(\/|$)/);
    expect(guide.rules.some((rule) => rule.key === 'arrival-card')).toBe(false);
    const visa = (nights: number) => planChecks(guide, '2027-04-10', nights, []).find((row) => row.key === 'visa')!;
    expect(visa(6)).toMatchObject({ urgent: true, attach: 'ETA approval' });
    expect(visa(35).sub).toContain('more than 30');
    // Two arrivals on one ETA.
    expect(entryGuide('Sri Lanka', 'IN')!.rules[0]).toMatchObject({ key: 'visa', everyVisit: true, attach: 'ETA approval' });
    expect(visaFreeCard('Sri Lanka')).toMatchObject({ label: 'Free ETA online', days: 30, checkedOn: '2026-12-28' });
  });

  it('sends other passports to the official ETA site, without an arrival card nobody confirmed', () => {
    for (const pass of ['NP', 'US']) {
      const guide = entryGuide('Sri Lanka', pass)!;
      expect(guide).toMatchObject({ specific: false, maxVisaFreeDays: null, sources: [{ url: 'https://www.eta.gov.lk/slvisa/' }, {}, {}, {}] });
      expect(guide.summary).not.toContain('arrival card');
      expect(guide.rules[0].links[0].url).toBe('https://www.eta.gov.lk/slvisa/');
    }
    expect(entryGuide('Thailand', 'US')!.summary).toContain('arrival card');
  });

  it('puts every place on the island, with a train only where one runs', () => {
    const rows = areasFor('srilanka');
    expect(rows).toHaveLength(13);
    for (const row of rows) expect(row.lat > 5.9 && row.lat < 9.9 && row.lng > 79.6 && row.lng < 81.95, row.name).toBe(true);
    const ways = (from: string, to: string) => movesBetween(from, to, 'Sri Lanka').map((row) => row.kind);
    expect(ways('Colombo', 'Kandy')).not.toContain('Train');
    expect(movesBetween('Kandy', 'Ella', 'Sri Lanka')[0].title).toBe('Kandy to Ella: car to Nanu Oya, then the train');
    expect(ways('Nuwara Eliya', 'Ella')[0]).toBe('Train');
    expect(movesBetween('Kochi', 'Colombo', 'Kerala', 'Sri Lanka').map((row) => row.kind)).toEqual(['Flight']);
  });
});

describe('apps to download', () => {
  it('has a list for every country we offer', () => {
    for (const { name } of destinations) {
      const line = planChecks(entryGuide(name, 'IN'), '', 5, []).find((row) => row.key === 'apps');
      expect(line, name).toMatchObject({ optional: true, urgent: false, attach: '' });
      expect(line!.apps.length, name).toBeGreaterThan(1);
      // Apps from before this only show the steps.
      expect(line!.steps).toHaveLength(line!.apps.length);
    }
    expect(planChecks(entryGuide('Kerala', 'IN'), '', 5, []).find((row) => row.key === 'apps')!.apps.map((row) => row.name)).toContain('Kerala Savaari');
  });

  it('opens each app in its own store', () => {
    for (const [, apps] of allLocalApps) {
      for (const app of apps) {
        expect(app.android || app.ios).toBeTruthy();
        if (app.android) expect(app.android).toMatch(/^[A-Za-z]\w*(\.\w+)+$/);
        expect(app.why.length).toBeLessThan(60);
      }
    }
    const suica = planChecks(entryGuide('Japan', 'IN'), '', 5, []).find((row) => row.key === 'apps')!.apps[0];
    expect(suica).toEqual({ name: 'Welcome Suica Mobile', why: 'Tap in on trains, buses and at shops', android: '', ios: 'https://apps.apple.com/app/id6738336566' });
  });
});

describe('passports', () => {
  it('needs six months from landing, also at the end of a month', () => {
    expect(passportNeededUntil('2027-03-10')).toBe('2027-09-10');
    expect(passportNeededUntil('2026-08-31')).toBe('2027-02-28');
    expect(passportNeededUntil('2026-12-31')).toBe('2027-06-30');
    expect([passportState('2027-09-10', '2027-03-10'), passportState('2027-09-09', '2027-03-10'), passportState(null, '2027-03-10')]).toEqual(['ok', 'renew', 'missing']);
  });

  it('is done only when everyone is fine, and hides other people\'s dates', () => {
    const person = (id: string, ownerId: string, passportExpiry: string | null) => ({ id, ownerId, name: id, isMe: false, passportCountry: 'IN', passportExpiry, createdAt: '', updatedAt: '' });
    const lines = passportLines([person('Asha', 'a', '2031-01-01'), person('Ravi', 'b', '2031-01-01')], '2027-03-10', 'a');
    expect(lines.map((row) => row.passportExpiry)).toEqual(['2031-01-01', null]);
    expect(passportSummary(lines, 2, false)).toMatchObject({ done: true, auto: true });
    expect(passportSummary(lines, 3, false)).toEqual({ done: false, auto: false, sub: '2 of 3 travellers checked' });
    expect(passportSummary(lines, 3, true).done).toBe(true);
    const soon = passportLines([person('Asha', 'a', '2027-05-01')], '2027-03-10', 'a');
    expect(passportSummary(soon, 1, true)).toEqual({ done: false, auto: false, sub: "Asha's passport runs out too soon" });
  });

  it('reads a traveller, and refuses dates that do not exist', () => {
    expect(parseTraveler({ name: '  Asha  Rao ', passportCountry: 'in', passportExpiry: '2031-02-28' })).toEqual({ name: 'Asha Rao', passportCountry: 'IN', passportExpiry: '2031-02-28', isMe: false });
    expect(parseTraveler({ name: 'A', passportCountry: 'IN' }).passportExpiry).toBeNull();
    for (const bad of [{ name: '', passportCountry: 'IN' }, { name: 'A', passportCountry: 'India' }, { name: 'A', passportCountry: 'IN', passportExpiry: '2031-02-30' }, { name: 'A', passportCountry: 'IN', passportExpiry: 'soon' }, null]) expect(() => parseTraveler(bad)).toThrow();
  });
});

describe('links and choices', () => {
  it('keeps https links and names them', () => {
    expect(parseSavedLink({ url: 'www.insurer.in/policy/1' })).toEqual({ url: 'https://www.insurer.in/policy/1', label: 'insurer.in' });
    expect(parseSavedLink({ url: 'https://a.in/x', label: ' My  policy ' }).label).toBe('My policy');
    for (const url of ['http://a.in/x', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:pw@a.in/', 'https://localhost/x', '', `https://a.in/${'x'.repeat(1100)}`]) expect(() => parseSavedLink({ url })).toThrow();
  });

  it('settles a line with one of its choices', () => {
    const rule = { choices: [{ key: 'airport', label: '', sub: '' }] };
    expect(parseCheck({ choice: 'airport' }, rule)).toEqual({ done: true, choice: 'airport' });
    expect(parseCheck({ choice: '' }, rule)).toEqual({ done: false, choice: '' });
    expect(parseCheck({ done: true }, rule)).toEqual({ done: true, choice: '' });
    expect(() => parseCheck({ choice: 'nope' }, rule)).toThrow();
    expect(() => parseCheck({}, rule)).toThrow();
  });
});

describe('Indonesia and Malaysia places', () => {
  it('has every stop of a starter trip on the map', () => {
    for (const country of ['Indonesia', 'Malaysia']) {
      const names = areasFor(country).map((row) => row.name);
      expect(new Set(names).size).toBe(names.length);
      for (const st of destinations.find((row) => row.name === country)!.stops) expect(names).toContain(st.place);
      for (const st of systemTemplates.filter((row) => row.country === country).flatMap((row) => row.places)) expect(names).toContain(st);
    }
    for (const row of destinations) expect(stockCovers).toContain(row.cover);
    expect(areaNamed('Ubud')!.airport).toBe('DPS');
    // Same place, nearly: a slip in a sign or a digit would put a stop in the sea.
    for (const row of areasFor('Malaysia')) expect(row.lat > 1 && row.lat < 7.5 && row.lng > 99 && row.lng < 119).toBe(true);
    for (const row of areasFor('Indonesia')) expect(row.lat < -6 && row.lat > -9 && row.lng > 106 && row.lng < 120).toBe(true);
  });

  it('knows how people get between them', () => {
    expect(movesBetween('Kuala Lumpur', 'Penang', 'Malaysia').map((row) => row.kind)).toEqual(['Flight', 'Train', 'Commute']);
    const [walk, taxi] = hopBetween({ name: 'A', lat: 3.15, lng: 101.7 }, { name: 'B', lat: 3.14, lng: 101.7 }, 'Malaysia');
    expect([walk.mode, taxi.mode]).toEqual(['Walk', 'Taxi']);
  });
});

describe('visa-free countries', () => {
  it('has a card, a guide, places and a drawing for each', () => {
    for (const row of visaFree) {
      const preset = destinations.find((item) => item.name === row.name)!;
      expect(visaFreeCard(row.name)!.sources.length).toBeGreaterThan(0);
      const names = areasFor(row.name).map((area) => area.name);
      for (const st of preset.stops) expect(names).toContain(st.place);
      const guide = entryGuide(row.name, 'IN', '2027-03-10')!;
      expect(guide).toMatchObject({ country: row.country, specific: true, maxVisaFreeDays: row.days });
      for (const { url } of [...row.sources, ...(row.arrival ? [row.arrival.link] : [])]) {
        expect(new URL(url).hostname).toMatch(/(\.go\.th|thaiembassy\.org|\.gov\.(in|np|mv|fj|ph|mo|hk|lk)|govmu\.org|bhutan\.travel)$/);
      }
    }
    expect(['Malaysia', 'Indonesia', 'Japan'].map(visaFreeCard)).toEqual([null, null, null]);
  });

  it('asks for a document only when there is one to keep', () => {
    const visa = (country: string, nights: number) => planChecks(entryGuide(country, 'IN'), '', nights, [])[0];
    expect(visa('Nepal', 40)).toMatchObject({ title: 'No visa needed', attach: '' });
    expect(visa('Philippines', 6).attach).toBe('');
    expect(visa('Philippines', 20)).toMatchObject({ attach: 'Visa or e-visa' });
    expect(visa('Bhutan', 6)).toMatchObject({ title: 'Entry permit', attach: 'Entry permit', urgent: true });
    expect(keys('Nepal', [])).toEqual(['visa', 'id', 'flights', 'stay', 'insurance', 'money-sim', 'esim', 'apps']);
  });

  it('says nothing about other passports', () => {
    expect(entryGuide('Nepal', 'GB')).toMatchObject({ headline: 'Check visa rules', specific: false });
  });
});

describe('what a trip costs', () => {
  it('has a guide for every country we offer, dearer with each step', () => {
    for (const { name, within } of destinations) {
      if (within) continue;
      const [low, mid, high] = tripBudget(name)!.levels.map((row) => row.total);
      expect(low < mid && mid < high).toBe(true);
    }
    expect(tripBudget('Thailand')).toEqual({ days: 8, levels: [{ level: 'Budget', perDay: 3500, total: 28000 }, { level: 'Comfort', perDay: 8000, total: 64000 }, { level: 'Luxury', perDay: 20000, total: 160000 }] });
    expect(tripBudget('Atlantis')).toBeNull();
  });

  it('counts about half a day for food, transport and tickets', () => {
    expect([dailySpending('Thailand', 'Comfort'), dailySpending('Bali', 'Comfort'), dailySpending('Atlantis', 'Comfort')]).toEqual([4000, 3500, 4000]);
  });
});

describe('packing ideas', () => {
  const trip = { country: 'TH', days: 5, month: 3, infants: 0, children: 0, interests: [] };
  const titles = (more: Partial<typeof trip>) => packingIdeas({ ...trip, ...more }).map((row) => row.title);
  it('follows the trip', () => {
    expect(titles({})).toEqual(expect.arrayContaining(['Passport', 'Tops (5)', 'Swimwear', 'Plug adapter']));
    expect(titles({ days: 21 })).toContain('Tops (7)');
    expect(titles({ country: 'NP', month: 1 })).toEqual(expect.arrayContaining(['Passport or original voter ID', 'Warm jacket, gloves and cap']));
    expect(titles({ country: 'NP', month: 6 })).not.toContain('Warm jacket, gloves and cap');
    expect(titles({ country: 'IN' })).not.toContain('Plug adapter');
    expect(titles({}).join()).not.toContain('Nappies');
    expect(titles({ infants: 1 })).toContain('Nappies, wipes and baby food');
  });
  it('gives only lines a list accepts', () => {
    expect(() => parsePackingItems({ items: packingIdeas({ ...trip, infants: 1, country: 'NP', month: 1 }) })).not.toThrow();
    for (const items of [[], [{ title: ' ' }], [{ title: 'x'.repeat(61) }], [{ title: 'Hat', group: 'Hats' }], 'Hat', [null]]) expect(() => parsePackingItems({ items })).toThrow();
  });
});
