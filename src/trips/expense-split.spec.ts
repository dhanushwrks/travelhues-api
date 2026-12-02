import { computeBalances, splitExpense, suggestTransfers, SplitError } from './expense-split.js';

const sum = (shares: { amountPaise: number }[]) =>
  shares.reduce((total, share) => total + share.amountPaise, 0);

describe('splitExpense', () => {
  it('splits equally and hands the odd paise out so the total holds', () => {
    const shares = splitExpense(10_000, 'equal', [{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }]);
    expect(shares.map((share) => share.amountPaise).sort()).toEqual([3333, 3333, 3334]);
    expect(sum(shares)).toBe(10_000);
  });

  it('weights by quantity', () => {
    const shares = splitExpense(90_000, 'quantity', [
      { userId: 'a', value: 2 },
      { userId: 'b', value: 1 },
    ]);
    expect(shares).toEqual([
      { userId: 'a', value: 2, amountPaise: 60_000 },
      { userId: 'b', value: 1, amountPaise: 30_000 },
    ]);
  });

  it('accepts fractional quantities', () => {
    const shares = splitExpense(30_000, 'quantity', [
      { userId: 'a', value: 0.5 },
      { userId: 'b', value: 1 },
    ]);
    expect(sum(shares)).toBe(30_000);
    expect(shares[0].amountPaise).toBe(10_000);
  });

  it('splits by percent and keeps the total exact', () => {
    const shares = splitExpense(100_001, 'percent', [
      { userId: 'a', value: 33.33 },
      { userId: 'b', value: 33.33 },
      { userId: 'c', value: 33.34 },
    ]);
    expect(sum(shares)).toBe(100_001);
  });

  it('rejects percentages that do not add up to 100', () => {
    expect(() =>
      splitExpense(1000, 'percent', [
        { userId: 'a', value: 60 },
        { userId: 'b', value: 30 },
      ]),
    ).toThrow(/90%/);
  });

  it('takes custom amounts in rupees and requires them to match the total', () => {
    const shares = splitExpense(150_050, 'amount', [
      { userId: 'a', value: 1000.5 },
      { userId: 'b', value: 500 },
    ]);
    expect(sum(shares)).toBe(150_050);
    expect(() =>
      splitExpense(150_050, 'amount', [
        { userId: 'a', value: 1000 },
        { userId: 'b', value: 500 },
      ]),
    ).toThrow(/short/);
    expect(() =>
      splitExpense(150_050, 'amount', [
        { userId: 'a', value: 1200 },
        { userId: 'b', value: 500 },
      ]),
    ).toThrow(/over/);
  });

  it('rejects empty and duplicate participants', () => {
    expect(() => splitExpense(100, 'equal', [])).toThrow(SplitError);
    expect(() => splitExpense(100, 'equal', [{ userId: 'a' }, { userId: 'a' }])).toThrow(SplitError);
  });

  it('drops people whose weight is zero', () => {
    const shares = splitExpense(1000, 'quantity', [
      { userId: 'a', value: 0 },
      { userId: 'b', value: 3 },
    ]);
    expect(shares).toEqual([{ userId: 'b', value: 3, amountPaise: 1000 }]);
  });
});

describe('balances', () => {
  const expenses = [
    {
      amountPaise: 30_000,
      paidBy: 'a',
      shares: [
        { userId: 'a', value: 1, amountPaise: 10_000 },
        { userId: 'b', value: 1, amountPaise: 10_000 },
        { userId: 'c', value: 1, amountPaise: 10_000 },
      ],
    },
    {
      amountPaise: 6_000,
      paidBy: 'b',
      shares: [
        { userId: 'a', value: 1, amountPaise: 3_000 },
        { userId: 'b', value: 1, amountPaise: 3_000 },
      ],
    },
  ];

  it('nets what each person paid against what they owe', () => {
    const balances = computeBalances(['a', 'b', 'c'], expenses, []);
    const net = Object.fromEntries(balances.map((item) => [item.userId, item.netPaise]));
    expect(net).toEqual({ a: 30_000 - 13_000, b: 6_000 - 13_000, c: -10_000 });
    expect(balances.reduce((total, item) => total + item.netPaise, 0)).toBe(0);
  });

  it('suggests payments that clear everyone', () => {
    const balances = computeBalances(['a', 'b', 'c'], expenses, []);
    const transfers = suggestTransfers(balances);
    const after = new Map(balances.map((item) => [item.userId, item.netPaise]));
    for (const transfer of transfers) {
      after.set(transfer.fromUserId, (after.get(transfer.fromUserId) ?? 0) + transfer.amountPaise);
      after.set(transfer.toUserId, (after.get(transfer.toUserId) ?? 0) - transfer.amountPaise);
    }
    expect([...after.values()].every((value) => value === 0)).toBe(true);
    expect(transfers.length).toBeLessThanOrEqual(2);
  });

  it('counts recorded settlements as money already moved', () => {
    const balances = computeBalances(['a', 'b', 'c'], expenses, [
      { fromUserId: 'c', toUserId: 'a', amountPaise: 10_000 },
    ]);
    const c = balances.find((item) => item.userId === 'c');
    expect(c?.netPaise).toBe(0);
    expect(suggestTransfers(balances).some((transfer) => transfer.fromUserId === 'c')).toBe(false);
  });
});
