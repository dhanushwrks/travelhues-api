import { BadRequestException } from '@nestjs/common';
import { toPaise } from './expense-split.js';
import {
  expenseCategories,
  inboxTypes,
  isRoutedKind,
  reservationDirections,
  reservationKinds,
  reservationStatuses,
  setupSteps,
  splitModes,
  type ExpenseCategory,
  type InboxType,
  type InviteRole,
  type ReservationDirection,
  type ReservationKind,
  type ReservationSource,
  type ReservationStatus,
  type SplitMode,
  type TripSetupStep,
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
  if ((value === undefined || value === null || value === '') && fallback !== undefined) return fallback;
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
  direction: ReservationDirection;
  status: ReservationStatus;
  details: Record<string, string | number | boolean>;
  source: ReservationSource;
};

export function parseReservation(body: unknown): ReservationDraft {
  const input = record(body, 'Reservation');
  const startAt = moment(input.startAt, 'Start');
  const endAt = moment(input.endAt, 'End');
  if (startAt && endAt && Date.parse(endAt) < Date.parse(startAt)) {
    throw new BadRequestException('End cannot be before the start');
  }
  const kind = pick(input.kind, reservationKinds, 'Type');
  const routed = isRoutedKind(kind);
  const costGiven = input.costInr !== undefined && input.costInr !== null && input.costInr !== '';
  let source: ReservationSource = input.source === 'simulated_lookup' ? 'simulated_lookup' : 'manual';
  if (source === 'simulated_lookup' && (process.env.TRANSPORT_LOOKUP ?? 'off') === 'off') source = 'manual';
  return {
    kind,
    title: text(input.title, 'Title', { max: 120, required: true }),
    provider: text(input.provider, 'Provider', { max: 80 }),
    confirmationCode: text(input.confirmationCode, 'Confirmation code', { max: 60 }),
    startAt,
    endAt,
    fromPlace: routed ? text(input.fromPlace, 'From', { max: 80 }) : '',
    toPlace: routed ? text(input.toPlace, 'To', { max: 80 }) : '',
    location: kind === 'flight' ? '' : text(input.location, 'Location', { max: 160 }),
    costPaise: costGiven ? rupees(input.costInr, 'Cost', { allowZero: true }) : null,
    notes: text(input.notes, 'Notes', { max: 1000 }),
    direction: pick(input.direction, reservationDirections, 'Direction', ''),
    status: pick(input.status, reservationStatuses, 'Status', 'booked'),
    details: flatDetails(input.details),
    source,
  };
}

function flatDetails(value: unknown) {
  const out: Record<string, string | number | boolean> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,32}$/.test(key)) continue;
    if (typeof raw === 'string') out[key] = raw.trim().slice(0, 200);
    else if (typeof raw === 'boolean') out[key] = raw;
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw;
  }
  return out;
}

export type DetailsDraft = {
  startDate: string;
  days: number;
  origin: string;
  setupStep: TripSetupStep;
  allowPast: boolean;
};

export function parseDetails(body: unknown): DetailsDraft {
  const input = record(body, 'Trip');
  const startDate = text(input.startDate, 'Start date', { max: 10, required: true });
  if (!isoDate.test(startDate) || Number.isNaN(Date.parse(startDate))) {
    throw new BadRequestException('Start date must be a date like 2026-12-31');
  }
  const daysRaw = typeof input.days === 'string' ? Number(input.days) : input.days;
  if (typeof daysRaw !== 'number' || !Number.isInteger(daysRaw) || daysRaw < 1 || daysRaw > 30) {
    throw new BadRequestException('Days must be a whole number from 1 to 30');
  }
  const today = new Date().toISOString().slice(0, 10);
  const allowPast = input.allowPast === true;
  if (!allowPast && startDate < today) {
    throw new BadRequestException('Start date cannot be in the past');
  }
  return {
    startDate,
    days: daysRaw,
    origin: text(input.origin, 'Origin', { max: 80 }),
    setupStep: pick(input.setupStep, setupSteps, 'Step', 'getting-there'),
    allowPast,
  };
}

export function parseInvite(body: unknown): { role: InviteRole } {
  const input = record(body, 'Invite');
  return { role: pick(input.role, ['editor', 'viewer'] as const, 'Role', 'viewer') };
}

export function parseInbox(body: unknown): { url: string; note: string; type: InboxType | '' } {
  const input = record(body, 'Link');
  const url = text(input.url, 'Link', { max: 2000, required: true });
  const type = input.type === undefined || input.type === '' ? '' : pick(input.type, inboxTypes, 'Type');
  return { url, note: text(input.note, 'Note', { max: 300 }), type };
}

export function parseInboxPlace(body: unknown): { day: number } {
  const input = record(body, 'Day');
  const day = typeof input.day === 'string' ? Number(input.day) : input.day;
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 29) {
    throw new BadRequestException('Choose a day on the trip');
  }
  return { day };
}

export function parseMessage(body: unknown): {
  body: string;
  kind: 'text' | 'link' | 'image' | 'file';
  attachmentId: string;
} {
  const input = record(body, 'Message');
  const kind =
    input.kind === 'link' || input.kind === 'image' || input.kind === 'file' ? input.kind : 'text';
  const attachmentId = typeof input.attachmentId === 'string' ? input.attachmentId.trim() : '';
  if ((kind === 'image' || kind === 'file') && !attachmentId) {
    throw new BadRequestException('Attach the file before sending it');
  }
  return {
    body: text(input.body, 'Message', { max: 2000, required: true }),
    kind,
    attachmentId,
  };
}

export function parseDevice(body: unknown): {
  token: string;
  platform: 'ios' | 'android' | 'other';
  provider: 'fcm' | 'install';
} {
  const input = record(body, 'Device');
  const platform = input.platform === 'ios' || input.platform === 'android' ? input.platform : 'other';
  const provider = input.provider === 'fcm' ? 'fcm' : 'install';
  return {
    token: text(input.token, 'Token', { max: 512, required: true }),
    platform,
    provider,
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
