import { linkKey, parseReferral } from './referrals.parse.js';

describe('referring a creator', () => {
  it('knows the same creator in different copies of the link', () => {
    const same = ['https://www.Instagram.com/Mina.Travels/?hl=en', 'https://instagram.com/mina.travels', 'https://m.instagram.com/mina.travels/reels/'];
    expect(new Set(same.map(linkKey))).toEqual(new Set(['instagram.com/mina.travels']));
    expect(linkKey('https://twitter.com/Mina')).toBe('x.com/mina');
    expect(linkKey('https://www.youtube.com/@Mina')).toBe('youtube.com/mina');
    expect(linkKey('https://www.youtube.com/channel/UC1')).toBe('youtube.com/channel/uc1');
  });

  it('takes a handle or a link and leaves one tidy address', () => {
    const url = (platform: string, link: string) => parseReferral({ name: 'Mina', platform, link }).url;
    expect(url('instagram', '@mina.travels')).toBe('https://www.instagram.com/mina.travels');
    expect(url('instagram', 'instagram.com/mina?igsh=tracking')).toBe('https://instagram.com/mina');
    expect(url('youtube', 'mina')).toBe('https://www.youtube.com/@mina');
    expect(url('website', 'mina.example')).toBe('https://mina.example/');
  });

  it('says what is wrong', () => {
    const add = (body: object) => () => parseReferral({ name: 'Mina', platform: 'instagram', link: '@mina', ...body });
    expect(add({ name: ' ' })).toThrow('Their name is required');
    expect(add({ platform: 'myspace' })).toThrow('Choose where they post');
    expect(add({ link: 'https://youtube.com/@mina' })).toThrow('not an Instagram link');
    expect(add({ link: 'https://instagram.com.evil.test/mina' })).toThrow('not an Instagram link');
    expect(add({ link: 'instagram.com' })).toThrow('Add their Instagram name');
    expect(add({ platform: 'website', link: 'javascript:alert(1)' })).toThrow();
  });
});
