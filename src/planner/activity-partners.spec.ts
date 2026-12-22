import { activityLinks, searchWords } from './activity-partners.js';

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

  it('links to both, on the page of the place', () => {
    const [klook, guide] = activityLinks('Floating market morning trip', 'Bangkok', 'Thailand');
    expect(klook).toMatchObject({ partner: 'Klook', affiliate: false, url: 'https://www.klook.com/en-IN/search/result/?query=Bangkok%20floating%20market' });
    expect(guide).toMatchObject({ partner: 'GetYourGuide', affiliate: false, url: 'https://www.getyourguide.com/bangkok-l169/' });
  });

  it('falls back to the country page, and leaves GetYourGuide out where it has none', () => {
    expect(activityLinks('Temple visit', 'Chiang Rai', 'Thailand')[1].url).toBe('https://www.getyourguide.com/thailand-l169040/');
    expect(activityLinks('Kayak', 'Havelock', 'Andaman').map((row) => row.partner)).toEqual(['Klook']);
  });

  it('uses the partner accounts once they are set', () => {
    process.env.KLOOK_AFFILIATE_LINK = 'https://affiliate.example/go?aid=1&to={url}';
    process.env.GETYOURGUIDE_PARTNER_ID = 'ABC 1';
    const [klook, guide] = activityLinks('Kayak', 'Krabi', 'Thailand');
    expect(klook).toMatchObject({ affiliate: true, url: `https://affiliate.example/go?aid=1&to=${encodeURIComponent('https://www.klook.com/en-IN/search/result/?query=Krabi%20Kayak')}` });
    expect(guide).toMatchObject({ affiliate: true, url: 'https://www.getyourguide.com/krabi-l2174/?partner_id=ABC%201' });
  });

  it('ignores a Klook link that has no place for the page', () => {
    process.env.KLOOK_AFFILIATE_LINK = 'https://affiliate.example/go?aid=1';
    expect(activityLinks('Kayak', 'Krabi', 'Thailand')[0]).toMatchObject({ affiliate: false, url: expect.stringContaining('klook.com') });
  });
});
