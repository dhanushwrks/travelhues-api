import type { CreatorShare } from './commerce.types.js';
import { addMonths, founding, holdsPlace, keepPercent, shareAt, shareState, shareWindow, splitSale, tripNetPaise } from './shares.js';

const row = (extra: Partial<CreatorShare>): CreatorShare => ({ id: 'a', creatorId: 'c', shareBps: 9000, reason: 'founding', startsAt: null, endsAt: null, months: 12, endedAt: null, createdAt: '2027-01-01T00:00:00.000Z', ...extra });
const at = (value: string) => new Date(value);

describe('splitSale', () => {
  const inRupees = (price: number, fee: number, share: number) => {
    const { paymentFeePaise, feePaise } = splitSale(price * 100, fee, share);
    return [paymentFeePaise, price * 100 - feePaise, feePaise - paymentFeePaise].map((paise) => Math.round(paise / 100));
  };

  it('gives the amounts of the build plan', () => {
    expect(inRupees(299, 1500, 8500)).toEqual([45, 216, 38]);
    expect(inRupees(499, 1500, 8500)).toEqual([75, 361, 64]);
    expect(inRupees(1999, 1500, 8500)).toEqual([300, 1444, 255]);
    expect(inRupees(999, 236, 8500)).toEqual([24, 829, 146]);
  });

  it('gives a founding creator 90% of what is left', () => {
    // 299.00 - 44.85 = 254.15, and 90% of that is 228.735.
    expect(splitSale(29_900, 1500, 9000)).toEqual({ paymentFeePaise: 4485, shareBps: 9000, feePaise: 29_900 - 22_874 });
  });

  it('always adds up in whole paise, and never takes more than there is', () => {
    for (let price = 0; price <= 3000; price++) {
      for (const fee of [0, 236, 1500, 5000]) {
        for (const share of [5000, 8500, 9000, 10_000]) {
          const { paymentFeePaise, feePaise } = splitSale(price, fee, share);
          expect(Number.isInteger(paymentFeePaise) && Number.isInteger(feePaise)).toBe(true);
          expect(feePaise).toBeGreaterThanOrEqual(paymentFeePaise);
          expect(feePaise).toBeLessThanOrEqual(price);
        }
      }
    }
    expect(splitSale(1, 0, 5000).feePaise).toBe(0);
  });

  it('says what is kept of the full price', () => {
    expect(keepPercent(0, 8500)).toBe(85);
    expect(keepPercent(1500, 8500)).toBe(72.25);
  });

  it('leaves trips from before the split was kept at 80%', () => {
    expect(tripNetPaise({ pricePaise: 49_900 })).toBe(39_920);
    expect(tripNetPaise({ pricePaise: 49_900, feePaise: 7485 })).toBe(42_415);
  });
});

describe('when a share runs', () => {
  const opened = '2027-02-01T18:30:00.000Z';

  it('applies a founding share before payments open, with no end yet', () => {
    expect(shareWindow(row({}), null)).toEqual({ startsAt: null, endsAt: null });
    expect(shareAt([row({})], null, at('2030-01-01'))?.shareBps).toBe(9000);
    // The day is known and still to come.
    expect(shareState(row({}), opened, at('2027-01-15'))).toBe('active');
  });

  it('ends a founding share 12 months after payments opened, whenever it was given', () => {
    const late = row({ createdAt: '2027-09-01T00:00:00.000Z' });
    for (const share of [row({}), late]) {
      expect(shareWindow(share, opened)).toEqual({ startsAt: opened, endsAt: '2028-02-01T18:30:00.000Z' });
      expect(shareAt([share], opened, at('2028-02-01T18:29:59.999Z'))).toBe(share);
      expect(shareAt([share], opened, at('2028-02-01T18:30:00.000Z'))).toBeUndefined();
    }
  });

  it('starts and ends a share with its own dates', () => {
    const share = row({ reason: 'campaign', months: null, startsAt: '2027-03-01T00:00:00.000Z', endsAt: '2027-04-01T00:00:00.000Z' });
    expect(shareState(share, null, at('2027-02-28T23:59:59Z'))).toBe('waiting');
    expect(shareState(share, null, at('2027-03-01T00:00:00Z'))).toBe('active');
    expect(shareState(share, null, at('2027-04-01T00:00:00Z'))).toBe('over');
  });

  it('keeps a founding place when its months are over, and frees it when an admin ends it', () => {
    const now = at('2029-01-01');
    expect(shareState(row({}), opened, now)).toBe('over');
    expect(holdsPlace(row({}), now)).toBe(true);
    expect(holdsPlace(row({ endedAt: '2027-01-02T00:00:00.000Z' }), now)).toBe(false);
    expect(holdsPlace(row({ reason: 'campaign' }), now)).toBe(false);
  });

  it('counts months to the last day of a shorter month', () => {
    expect(addMonths('2028-02-29T10:00:00.000Z', founding.months)).toBe('2029-02-28T10:00:00.000Z');
    expect(addMonths('2027-01-31T10:00:00.000Z', 1)).toBe('2027-02-28T10:00:00.000Z');
  });
});
