import type { ExpenseShare, SplitMode, TripExpense, TripSettlement } from './trips.types.js';

export class SplitError extends Error {}

export type ShareInput = { userId: string; value?: number };

/**
 * Splits `totalPaise` among people. Everything is whole paise: each person's
 * piece is rounded down, then the leftover paise go one at a time to the
 * people with the biggest remainders, so the pieces always add up to the total.
 *
 * - equal: everyone listed pays the same.
 * - quantity: weighted by units (2 portions vs 1).
 * - percent: values must add up to 100.
 * - amount: values are rupees and must add up to the total.
 */
export function splitExpense(
  totalPaise: number,
  mode: SplitMode,
  inputs: ShareInput[],
): ExpenseShare[] {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) {
    throw new SplitError('Amount must be more than zero');
  }
  if (inputs.length === 0) throw new SplitError('Choose who shares this expense');
  const seen = new Set<string>();
  for (const input of inputs) {
    if (seen.has(input.userId)) throw new SplitError('A traveller is listed twice');
    seen.add(input.userId);
  }

  if (mode === 'amount') {
    const shares = inputs.map((input) => {
      const value = input.value;
      if (value === undefined || !Number.isFinite(value) || value < 0) {
        throw new SplitError('Enter an amount for each traveller');
      }
      return { userId: input.userId, value, amountPaise: toPaise(value) };
    });
    const sum = shares.reduce((total, share) => total + share.amountPaise, 0);
    if (sum !== totalPaise) {
      const diff = (totalPaise - sum) / 100;
      throw new SplitError(
        diff > 0
          ? `Amounts are ₹${diff.toFixed(2)} short of the total`
          : `Amounts are ₹${Math.abs(diff).toFixed(2)} over the total`,
      );
    }
    return shares.filter((share) => share.amountPaise > 0);
  }

  const weights = inputs.map((input) => {
    if (mode === 'equal') return 1;
    const value = input.value;
    if (value === undefined || !Number.isFinite(value) || value < 0) {
      throw new SplitError(
        mode === 'percent' ? 'Enter a percentage for each traveller' : 'Enter a quantity for each traveller',
      );
    }
    return value;
  });
  const weightTotal = weights.reduce((total, weight) => total + weight, 0);
  if (mode === 'percent' && Math.abs(weightTotal - 100) > 0.001) {
    throw new SplitError(`Percentages add up to ${trimNumber(weightTotal)}%, not 100%`);
  }
  if (weightTotal <= 0) throw new SplitError('Quantities must add up to more than zero');

  // Work in integer "weight units" (4 decimals) so fractional weights stay exact.
  const scaled = weights.map((weight) => Math.round(weight * 10_000));
  const scaledTotal = scaled.reduce((total, weight) => total + weight, 0);
  const exact = scaled.map((weight) => (totalPaise * weight) / scaledTotal);
  const floors = exact.map((piece) => Math.floor(piece));
  let leftover = totalPaise - floors.reduce((total, piece) => total + piece, 0);
  const order = exact
    .map((piece, index) => ({ index, remainder: piece - Math.floor(piece) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (leftover <= 0) break;
    if (scaled[index] <= 0) continue;
    floors[index] += 1;
    leftover -= 1;
  }

  return inputs
    .map((input, index) => ({
      userId: input.userId,
      value: mode === 'equal' ? 1 : (input.value ?? 0),
      amountPaise: floors[index],
    }))
    .filter((share) => share.amountPaise > 0 || mode === 'equal');
}

export type Balance = {
  userId: string;
  paidPaise: number;
  owedPaise: number;
  /** Paid minus owed, after recorded settlements. Positive = is owed money. */
  netPaise: number;
};

export type Transfer = { fromUserId: string; toUserId: string; amountPaise: number };

/**
 * Net position per traveller: positive means they are owed money, negative
 * means they owe. Recorded settlements count as money already moved.
 */
export function computeBalances(
  memberIds: string[],
  expenses: Pick<TripExpense, 'amountPaise' | 'paidBy' | 'shares'>[],
  settlements: Pick<TripSettlement, 'fromUserId' | 'toUserId' | 'amountPaise'>[],
): Balance[] {
  const table = new Map<string, Balance>();
  const row = (userId: string) => {
    let entry = table.get(userId);
    if (!entry) {
      entry = { userId, paidPaise: 0, owedPaise: 0, netPaise: 0 };
      table.set(userId, entry);
    }
    return entry;
  };
  for (const id of memberIds) row(id);
  for (const expense of expenses) {
    row(expense.paidBy).paidPaise += expense.amountPaise;
    for (const share of expense.shares) row(share.userId).owedPaise += share.amountPaise;
  }
  for (const entry of table.values()) entry.netPaise = entry.paidPaise - entry.owedPaise;
  for (const settlement of settlements) {
    row(settlement.fromUserId).netPaise += settlement.amountPaise;
    row(settlement.toUserId).netPaise -= settlement.amountPaise;
  }
  return [...table.values()];
}

/** The fewest simple payments that clear every balance. */
export function suggestTransfers(balances: Balance[]): Transfer[] {
  const creditors = balances
    .filter((balance) => balance.netPaise > 0)
    .map((balance) => ({ userId: balance.userId, left: balance.netPaise }))
    .sort((a, b) => b.left - a.left);
  const debtors = balances
    .filter((balance) => balance.netPaise < 0)
    .map((balance) => ({ userId: balance.userId, left: -balance.netPaise }))
    .sort((a, b) => b.left - a.left);
  const transfers: Transfer[] = [];
  let c = 0;
  let d = 0;
  while (c < creditors.length && d < debtors.length) {
    const amount = Math.min(creditors[c].left, debtors[d].left);
    if (amount > 0) {
      transfers.push({ fromUserId: debtors[d].userId, toUserId: creditors[c].userId, amountPaise: amount });
    }
    creditors[c].left -= amount;
    debtors[d].left -= amount;
    if (creditors[c].left === 0) c += 1;
    if (debtors[d].left === 0) d += 1;
  }
  return transfers;
}

export function toPaise(rupees: number) {
  return Math.round(rupees * 100);
}

function trimNumber(value: number) {
  return Number(value.toFixed(2)).toString();
}
