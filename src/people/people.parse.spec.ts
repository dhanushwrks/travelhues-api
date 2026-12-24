import { parseProfilePatch } from './people.parse.js';

describe('parseProfilePatch', () => {
  it('lets a bio be emptied, but not cut to a word', () => {
    expect(parseProfilePatch({ bio: '' })).toEqual({ bio: '' });
    expect(parseProfilePatch({ headline: 'Slow trips' })).toEqual({ headline: 'Slow trips' });
    expect(() => parseProfilePatch({ bio: 'short' })).toThrow('at least a sentence');
  });

  it('takes any airport and any town as home', () => {
    expect(parseProfilePatch({ homeAirport: 'myq', homeCity: ' Mysuru ' })).toEqual({ homeAirport: 'MYQ', homeCity: 'Mysuru' });
    expect(parseProfilePatch({ homeAirport: '', homeCity: '' })).toEqual({ homeAirport: '', homeCity: '' });
    expect(() => parseProfilePatch({ homeAirport: 'Mysuru' })).toThrow();
    expect(() => parseProfilePatch({ homeAirport: '12A' })).toThrow();
    expect(() => parseProfilePatch({ homeCity: 'x'.repeat(81) })).toThrow('too long');
  });
});
