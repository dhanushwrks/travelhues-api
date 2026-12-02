import { BadRequestException } from '@nestjs/common';
import { toPaise } from './expense-split.js';
import {
  expenseCategories,
  reservationKinds,
  splitModes,
  type ExpenseCategory,
  type InviteRole,
  type ReservationKind,
  type SplitMode,
} from './trips.types.js';

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const isoMoment = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export function record(body: unknown, label = 'Request'): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(`${label} must be an object`);
  }
  return body as Record<string, unknown>;
}

export function text(value: unknown, label: string, options: { max: number; required?: boolean }) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw new BadRequestException(`${label} must be text`);
  const trimmed = value.trim();
  if (options.required && !trimmed) throw new BadRequestException(`${label} is required`);
  if (trimmed.length > options.max) {
    throw new BadRequestException(`${label} must be ${options.max} characters or fewer`);
  }
  return trimmed;
}

export function rupees(value: unknown, label: string, options: { allowZero?: boolean; max?: number } = {}) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) {
    throw new BadRequestException(`${label} must be a number`);
  }
  if (options.allowZero ? number < 0 : number <= 0) {
    throw new BadRequestException(
      options.allowZero ? `${label} cannot be negative` : `${label} must be more than zero`,
    );
  }
  if (number > (options.max ?? 100_000_000)) throw new BadRequestException(`${label} is too large`);
  return toPaise(number);
}

export function pick<T extends string>(value: unknown, allowed: readonly T[], label: string, fallback?: T): T {
  if ((value === undefined || value === null || value === '') && fallback) return fallback;
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new BadRequestException(`${label} must be one of: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function dayOrToday(value: unknown, label: string) {
  if (value === undefined || value === null || value === '') return new Date().toISOString().slice(0, 10);
  if (typeof value !== 'string') throw new BadRequestException(`${label} must be a date`);
  const day = value.trim().slice(0, 10);
  if (!isoDate.test(day) || Number.isNaN(Date.parse(day))) {
    throw new BadRequestException(`${label} must be a date like 2026-12-31`);
  }
  return day;
}

function moment(value: unknown, label: string) {
  const raw = text(value, label, { max: 40 });
  if (!raw) return '';
  if (!isoMoment.test(raw) || Number.isNaN(Date.parse(raw))) {
    throw new BadRequestException(`${label} must be a date or date and time`);
  }
  return raw;
}

export type ReservationDraft = {
  kind: ReservationKind;
  title: string;
  provider: string;
  confirmationCode: string;
  startAt: string;
  endAt: string;
  fromPlace: string;
  toPlace: string;
  location: string;
  costPaise: number | null;
  notes: string;
};

export function parseReservation(body: unknown): ReservationDraft {
  const input = record(body, 'Reservation');
  const startAt = moment(input.startAt, 'Start');
  const endAt = moment(input.endAt, 'End');
  if (startAt && endAt && Date.parse(endAt) < Date.parse(startAt)) {
    throw new BadRequestException('End cannot be before the start');
  }
  const kind = pick(input.kind, reservationKinds, 'Type');
  const costGiven = input.costInr !== undefined && input.costInr !== null && input.costInr !== '';
  return {
    kind,
    title: text(input.title, 'Title', { max: 120, required: true }),
    provider: text(input.provider, 'Provider', { max: 80 }),
    confirmationCode: text(input.confirmationCode, 'Confirmation code', { max: 60 }),
    startAt,
    endAt,
    fromPlace: kind === 'flight' ? text(input.fromPlace, 'From', { max: 80 }) : '',
    toPlace: kind === 'flight' ? text(input.toPlace, 'To', { max: 80 }) : '',
    location: kind === 'flight' ? '' : text(input.location, 'Location', { max: 160 }),
    costPaise: costGiven ? rupees(input.costInr, 'Cost', { allowZero: true }) : null,
    notes: text(input.notes, 'Notes', { max: 1000 }),
  };
}

export type MemberDraft = { username: string; role: InviteRole };

export function parseMember(body: unknown): MemberDraft {
  const input = record(body, 'Traveller');
  const username = text(input.username, 'Username', { max: 40, required: true })
    .replace(/^@/, '')
    .toLowerCase();
  return { username, role: pick(input.role, ['editor', 'viewer'] as const, 'Role', 'viewer') };
}

export type ExpenseDraft = {
  title: string;
  amountPaise: number;
  paidBy: string | null;
  splitMode: SplitMode;
  shares: { userId: string; value?: number }[] | null;
  category: ExpenseCategory;
  spentOn: string;
  notes: string;
};

export function parseExpense(body: unknown): ExpenseDraft {
  const input = record(body, 'Expense');
  const splitMode = pick(input.splitMode, splitModes, 'Split', 'equal');
  let shares: ExpenseDraft['shares'] = null;
  if (input.shares !== undefined && input.shares !== null) {
    if (!Array.isArray(input.shares)) throw new BadRequestException('Shares must be a list');
    if (input.shares.length > 10) throw new BadRequestException('Too many shares');
    shares = input.shares.map((item) => {
      const share = record(item, 'Share');
      if (typeof share.userId !== 'string' || !share.userId) {
        throw new BadRequestException('Each share needs a traveller');
      }
      const raw = share.value;
      const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
      if (value !== undefined && value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
        throw new BadRequestException('Share values must be numbers');
      }
      return { userId: share.userId, value: typeof value === 'number' ? value : undefined };
    });
  }
  return {
    title: text(input.title, 'Title', { max: 80, required: true }),
    amountPaise: rupees(input.amountInr, 'Amount'),
    paidBy: typeof input.paidBy === 'string' && input.paidBy ? input.paidBy : null,
    splitMode,
    shares,
    category: pick(input.category, expenseCategories, 'Category', 'other'),
    spentOn: dayOrToday(input.spentOn, 'Date'),
    notes: text(input.notes, 'Notes', { max: 300 }),
  };
}

export type SettlementDraft = {
  fromUserId: string;
  toUserId: string;
  amountPaise: number;
  note: string;
  settledOn: string;
};

export function parseSettlement(body: unknown): SettlementDraft {
  const input = record(body, 'Payment');
  if (typeof input.fromUserId !== 'string' || typeof input.toUserId !== 'string') {
    throw new BadRequestException('Choose who paid and who received');
  }
  return {
    fromUserId: input.fromUserId,
    toUserId: input.toUserId,
    amountPaise: rupees(input.amountInr, 'Amount'),
    note: text(input.note, 'Note', { max: 120 }),
    settledOn: dayOrToday(input.settledOn, 'Date'),
  };
}
