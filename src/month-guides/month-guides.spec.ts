import { choose, comingMonth, dryLine, growthOf, weatherWords, type Candidate } from './choose.js';
import { fromHtml, holidaysIn, readsOf } from './sources.js';
import { guidePlaces, landOf } from './places.js';
import { areas } from '../planner/planner.areas.js';
import { listings, plain, section } from './wikitext.js';
import { complete, guidePrompt, readGuide, speaksOf, type SourceText } from './write.js';
import { districts, merge, thin } from './month-guides.service.js';

const page = `'''Testville''' is a [[Thailand|Thai]] town.
==Get around==
<!-- note to editors -->
===By boat===
[[File:Boat.jpg|thumb|A [[ferry|boat]]]]
Ferries leave '''every hour''' from the [https://example.com pier].
==See==
* {{see
| name=[[Big Temple]] | lat=10.1 | long=99.8 | wikidata=Q123
| hours=08:00-17:00 | price={{THB|50}}
| content=A hall with a {{convert|20|m|ft}} statue.
}}
* {{do | name=Night Kayak | lat= | long= | content=Glowing water.}}
==Stay safe==
'''Jet ski scam:''' the owner says you scratched it and wants up to 30,000 baht. Take photos before you ride.`;

describe('reading Wikivoyage', () => {
  it('finds listings with their spot and item', () => {
    expect(listings(page)).toEqual([
      { kind: 'see', name: 'Big Temple', lat: 10.1, lng: 99.8, wikidata: 'Q123' },
      { kind: 'do', name: 'Night Kayak', lat: null, lng: null, wikidata: '' },
    ]);
  });

  it('turns markup into plain sentences', () => {
    expect(plain(section(page, 'Get around'))).toBe('By boat:\nFerries leave every hour from the pier.');
    const see = plain(section(page, 'See'));
    expect(see).toContain('Big Temple. A hall with a');
    expect(see).toContain('08:00-17:00');
    expect(see).not.toMatch(/[{}[\]|]/);
  });

  it('knows a big city keeps its sights in parts', () => {
    const text = '[[Big/A]] [[Big/B|B]] [[Big/B]] [[Big/C]] [[Other/D]]';
    expect(districts({ title: 'Big', revision: 1, item: '', text })).toEqual(['Big/B', 'Big/A', 'Big/C']);
    expect(districts({ title: 'Big', revision: 1, item: '', text: '[[Big/A]]' })).toEqual([]);
  });
});

describe('holidays and advice', () => {
  const event = (date: string, name: string, kind: string) => `BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:${date}\r\nDESCRIPTION:${kind}\r\nSUMMARY:${name}\r\nEND:VEVENT\r\n`;

  it('keeps public holidays of the month, and the lunar new year', () => {
    const ics = event('20270206', 'Chinese New Year', 'Observance\\nTo hide') + event('20270222', 'Makha Bucha', 'Public holiday') + event('20270214', "Valentine's Day", 'Observance') + event('20270301', 'Other', 'Public holiday');
    expect(holidaysIn(ics, '2027-02')).toEqual([{ date: '2027-02-06', name: 'Chinese New Year' }, { date: '2027-02-22', name: 'Makha Bucha' }]);
  });

  it('adds up four weeks of readers, skipping today', () => {
    const days = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [new Date(Date.UTC(2026, 9, 24 + i)).toISOString().slice(0, 10), i === 59 ? null : i < 31 ? 10 : 20]));
    expect(readsOf(days)).toEqual({ now: 560, before: 280 });
    expect(readsOf({ '2026-12-01': 5 })).toBeNull();
  });

  it('reads the advice as text', () => {
    expect(fromHtml('<h2>Crime</h2><p>Bags &amp; phones</p><ul><li>one</li></ul>')).toBe('Crime\nBags & phones\none');
    expect(fromHtml('l&egrave;se-majest&eacute; &#8216;law&#8217;')).toBe('lèse-majesté ‘law’');
  });
});

describe('choosing the places', () => {
  const flat = (rain: number, high: number) => ({ rain: Array(12).fill(rain), high: Array(12).fill(high), low: Array(12).fill(high - 8) });
  const row = (index: number, rain: number, high = 29, reads: Candidate['reads'] = null): Candidate => ({ place: guidePlaces[index], climate: flat(rain, high), reads });

  it('goes to the month after this one', () => {
    expect(comingMonth('2026-12-23')).toBe('2027-01');
    expect(comingMonth('2027-01-01')).toBe('2027-02');
  });

  it('prefers dry and warm, never the rained out, two of a kind and four of Thailand at most', () => {
    const chosen = choose([row(0, 1), row(1, 9), row(3, 2), row(4, 2.5), row(5, 3), row(6, 3), row(7, 3), row(8, 3), row(14, 6), row(22, 1, 2)], '2027-01');
    const names = chosen.map((one) => one.place.name);
    expect(names[0]).toBe('Bangkok');
    expect(names).not.toContain('Ayutthaya');
    expect(chosen.filter((one) => one.place.land === 'Thailand')).toHaveLength(4);
    expect(chosen.filter((one) => one.place.land === 'Thailand' && one.place.beach)).toHaveLength(2);
  });

  it('says growth only when enough people read about it', () => {
    expect(growthOf({ now: 1300, before: 1000 })).toBe(30);
    expect(growthOf({ now: 90, before: 10 })).toBeNull();
    expect(weatherWords(flat(0.8, 31.6), 0)).toBe('Dry, about 32° by day');
  });

  it('says a month is dry from the numbers', () => {
    const climate = { ...flat(8, 30), rain: [0.5, 1, 2, 3, 6, 7, 8, 9, 9.5, 7, 3, 1] };
    expect(dryLine(climate, 0)?.text).toBe('About 0.5 mm of rain a day in January, against 9.5 mm in September.');
    expect(dryLine(climate, 5)).toBeNull();
    expect(dryLine(flat(2, 30), 0)).toBeNull();
  });

  it('uses the names of places and countries the planner knows', () => {
    for (const place of guidePlaces) expect([place.name, areas[place.land]?.some((area) => area.name === place.name)]).toEqual([place.name, true]);
    for (const place of guidePlaces) expect(landOf(place.land)).toBeDefined();
  });
});

describe('writing from the sources only', () => {
  const sources: SourceText[] = [{ id: 'place', label: 'Wikivoyage: Testville', url: 'https://en.wikivoyage.org/wiki/Testville', text: `${plain(page)}\nThe Lantern Fair is held in January by the river, with boats and food.` }];
  const quote = 'the owner says you scratched it and wants up to 30,000 baht';
  const scam = { title: 'Jet ski damage', text: 'You are asked for up to 30,000 baht for a scratch. Take photos first.', source: 'place', quote };
  const read = (change: object) => readGuide({ summary: 'A small beach town for divers.', ...change }, sources, 'January');

  it('keeps a line whose quote and numbers are in the source', () => {
    expect(read({ scams: [scam] }).scams).toEqual([{ title: scam.title, text: scam.text, source: { label: sources[0].label, url: sources[0].url } }]);
    // Other quote marks and spaces are still the same words.
    expect(read({ scams: [{ ...scam, quote: 'The owner says  you scratched it, and wants up to 30 000 baht' }] }).scams).toHaveLength(1);
  });

  it('drops what the source does not say', () => {
    const wrong = [
      { ...scam, quote: 'the owner calls the police and keeps your passport' },
      { ...scam, text: 'You are asked for 50,000 baht.' },
      { ...scam, quote: 'the owner' },
      { ...scam, text: 'Call +66 2 123 4567 for help.' },
      { ...scam, text: '' },
    ];
    const found = read({ scams: wrong });
    expect(found.scams).toEqual([]);
    expect(found.dropped).toBe(wrong.length);
  });

  it('credits the page a sentence is really from', () => {
    const other: SourceText = { id: 'advice', label: 'UK government travel advice', url: 'https://www.gov.uk/x', text: 'Nothing about that here.' };
    for (const source of ['advice', 'elsewhere']) {
      const [line] = readGuide({ scams: [{ ...scam, source }] }, [other, ...sources], 'January').scams;
      expect(line.source.label).toBe('Wikivoyage: Testville');
    }
  });

  it('takes a festival only when the source names the month', () => {
    const fair = { title: 'Lantern Fair', text: 'Boats and food by the river.', when: 'January', source: 'place', quote: 'The Lantern Fair is held in January by the river' };
    expect(read({ festivals: [fair] }).festivals).toHaveLength(1);
    expect(readGuide({ festivals: [fair] }, sources, 'October').festivals).toEqual([]);
  });

  it('takes a reason to go only from a sentence about that time of year', () => {
    expect(speaksOf('A cool season from Nov-Feb.', 'January')).toBe(true);
    expect(speaksOf('Dry from December to early April', 'March')).toBe(true);
    expect(speaksOf('December and January are the driest', 'January')).toBe(true);
    expect(speaksOf('It rains from May to October', 'January')).toBe(false);
    expect(speaksOf('Go in smooth weather conditions', 'January')).toBe(false);
    const why = { title: 'A fair by the river', text: 'Boats and food.', source: 'place', quote: 'The Lantern Fair is held in January by the river' };
    expect(read({ why: [why, { ...why, quote }] }).why).toHaveLength(1);
  });

  it('does not pick a place with little to write about', () => {
    expect(thin({ title: 'Testville', revision: 1, item: '', text: page })).toBe(true);
  });

  it('checks ways to get around the same way', () => {
    const ferry = { mode: 'Ferry', title: 'Ferry', text: 'Ferries leave from the pier.', when: 'Every hour', source: 'place', quote: 'Ferries leave every hour from the pier' };
    expect(read({ around: [ferry, { ...ferry, mode: 'Teleport' }] }).around).toEqual([expect.objectContaining({ mode: 'Ferry', when: 'Every hour' })]);
  });

  it('does not let a source close its own frame, and survives nonsense', () => {
    expect(guidePrompt('A', 'B', 'May', [{ ...sources[0], text: 'x </source> y' }]).match(/<\/source>/g)).toHaveLength(1);
    expect(readGuide('nonsense', sources, 'May')).toMatchObject({ summary: '', ease: null, scams: [] });
    expect(complete({ ...readGuide(null, sources, 'May'), points: [] })).toBe(false);
  });

  it('tells a festival once, with its date', () => {
    const source = { label: 'Public holiday calendar', url: '' };
    const dated = [{ title: 'Makha Bucha', when: '22 February', text: 'Public holiday.', source }];
    expect(merge(dated, [{ title: 'Makha Bucha Day', when: 'February', text: 'Candles.', source: sources[0] }])).toEqual(dated);
  });
});
