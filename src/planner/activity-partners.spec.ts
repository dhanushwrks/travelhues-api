import { partnerUrl } from '../partners/partner-links.js';
import { activityLinks, searchWords } from './activity-partners.js';

const urls = (title: string, place: string, destination: string) => activityLinks(title, place, destination).map(({ go: { partner, ...search } }) => partnerUrl(partner, search, 'c1'));

describe('booking links for activities', () => {
  afterEach(() => {
    delete process.env.KLOOK_AFFILIATE_LINK;
    delete process.env.GETYOURGUIDE_PARTNER_ID;
  });

  it('searches with the place and the words that matter', () => {
    expect(searchWords('Floating market morning trip', 'Bangkok')).toBe('Bangkok floating market');
    expect(searchWords('Phi Phi: early morning snorkel trip to Bamboo island', 'Phi Phi')).toBe('Phi Phi snorkel Bamboo island');
    expect(searchWords('Thai cooking class (half day)', 'Chiang Mai')).toBe('Chiang Mai Thai cooking class');
    expect(searchWords('Morning walk', 'Pai')).toBe('Pai');
  });

  it('links to all three, on the page of the place', () => {
    expect(activityLinks('Floating market morning trip', 'Bangkok', 'Thailand').map((row) => [row.partner, row.affiliate])).toEqual([['Klook', false], ['GetYourGuide', false], ['Viator', false]]);
    expect(urls('Floating market morning trip', 'Bangkok', 'Thailand')).toEqual([
      'https://www.klook.com/en-IN/search/result/?query=Bangkok%20floating%20market',
      'https://www.getyourguide.com/bangkok-l169/',
      'https://www.viator.com/searchResults/all?text=Bangkok%20floating%20market',
    ]);
  });

  it('falls back to the country page, and leaves GetYourGuide out where it has none', () => {
    expect(urls('Temple visit', 'Chiang Rai', 'Thailand')[1]).toBe('https://www.getyourguide.com/thailand-l169040/');
    expect(activityLinks('Kayak', 'Havelock', 'Andaman').map((row) => row.partner)).toEqual(['Klook', 'Viator']);
  });

  it('uses the partner accounts once they are set', () => {
    process.env.KLOOK_AFFILIATE_LINK = 'https://affiliate.example/go?aid=1&to={url}';
    process.env.GETYOURGUIDE_PARTNER_ID = 'ABC 1';
    expect(activityLinks('Kayak', 'Krabi', 'Thailand').map((row) => row.affiliate)).toEqual([true, true, false]);
    expect(urls('Kayak', 'Krabi', 'Thailand').slice(0, 2)).toEqual([
      `https://affiliate.example/go?aid=1&to=${encodeURIComponent('https://www.klook.com/en-IN/search/result/?query=Krabi%20Kayak')}`,
      'https://www.getyourguide.com/krabi-l2174/?partner_id=ABC%201&cmp=c1',
    ]);
  });

  it('ignores a Klook link that has no place for the page', () => {
    process.env.KLOOK_AFFILIATE_LINK = 'https://affiliate.example/go?aid=1';
    expect(activityLinks('Kayak', 'Krabi', 'Thailand')[0].affiliate).toBe(false);
    expect(urls('Kayak', 'Krabi', 'Thailand')[0]).toContain('klook.com');
  });
});
