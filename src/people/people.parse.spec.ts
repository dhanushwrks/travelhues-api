import { parseProfilePatch } from './people.parse.js';

describe('parseProfilePatch', () => {
  it('lets a bio be emptied, but not cut to a word', () => {
    expect(parseProfilePatch({ bio: '' })).toEqual({ bio: '' });
    expect(parseProfilePatch({ headline: 'Slow trips' })).toEqual({ headline: 'Slow trips' });
    expect(() => parseProfilePatch({ bio: 'short' })).toThrow('at least a sentence');
  });
});
