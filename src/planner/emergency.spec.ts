import { describe, expect, it } from 'vitest';
import { everyHelp, helpFor } from './emergency.js';

describe('who to call', () => {
  it('has numbers a phone can dial, and says where they are from', () => {
    for (const row of everyHelp) {
      expect(row.numbers.length, row.country).toBeGreaterThan(0);
      for (const { number, label } of row.numbers) {
        expect(number, row.country).toMatch(/^\d{3,11}$/);
        expect(label).toBeTruthy();
      }
      for (const post of row.missions) {
        expect(post.phones[0].label).toBe('Emergency');
        for (const phone of post.phones) expect(phone.number, post.name).toMatch(/^\+\d{9,14}$/);
        expect(post.mapUrl).toMatch(/^https:\/\/www\.google\.com\/maps\/search\//);
      }
      expect(row.sources.every((source) => source.url.startsWith('https://'))).toBe(true);
      expect(row.sources.length).toBeGreaterThan(0);
    }
  });

  it('does not make up what it does not know', () => {
    expect(helpFor('MN', 'Mongolia', 'IN', false)).toMatchObject({ numbers: [], missions: [], sources: [{ url: 'https://www.mea.gov.in/emergency-no-missionspost' }] });
    expect(helpFor('FR', 'France', 'IN', true).numbers).toEqual([{ label: 'Ambulance, fire and police', number: '112' }]);
  });

  it('shows Indian missions only to Indian passports, and not at home', () => {
    expect(helpFor('JP', 'Japan', 'IN', false).missions).toHaveLength(2);
    expect(helpFor('JP', 'Japan', 'GB', false)).toMatchObject({ missions: [], numbers: [{ number: '119' }, { number: '110' }] });
    expect(helpFor('IN', 'India', 'IN', false).missions).toEqual([]);
  });
});
