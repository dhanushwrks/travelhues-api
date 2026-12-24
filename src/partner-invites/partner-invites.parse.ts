import { BadRequestException } from '@nestjs/common';
import { callbackSlots, callbackStatuses, type CallbackStatus } from './partner-invites.types.js';

const maxDaysAhead = 14;

const words = (value: unknown, label: string, max: number, required = false) => {
  const text = typeof value === 'string' ? value.replace(/[\p{C}\s]+/gu, ' ').trim() : '';
  if (required && !text) throw new BadRequestException(`${label} is required`);
  if (text.length > max) throw new BadRequestException(`${label} is too long`);
  return text;
};

export function asEmail(value: unknown) {
  const email = words(value, 'Email', 200, true).toLowerCase();
  if (!/^[^\s@<>",;:]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email)) throw new BadRequestException('Check the email address');
  return email;
}

/** "98765 43210" is an Indian number; every other one needs its country code. */
export function asPhone(value: unknown) {
  const typed = words(value, 'Phone number', 40, true);
  const digits = typed.replace(/\D/g, '');
  if (/^\+?[\d\s().-]+$/.test(typed)) {
    if (/^(\+|00)/.test(typed)) {
      const full = digits.replace(/^00/, '');
      if (/^[1-9]\d{7,14}$/.test(full)) return `+${full}`;
    } else {
      const local = digits.replace(/^(0|91)(?=\d{10}$)/, '');
      if (/^[6-9]\d{9}$/.test(local)) return `+91${local}`;
    }
  }
  throw new BadRequestException('Check the phone number. Outside India, start with + and your country code');
}

const dayIn = (timeZone: string, at: number) => new Date(at).toLocaleDateString('en-CA', { timeZone });

export function parseCallback(body: unknown, now = Date.now()) {
  const row = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = words(row.name, 'Your name', 80, true);
  const phone = asPhone(row.phone);
  const email = asEmail(row.email);
  const slot = callbackSlots.find((item) => item === row.slot);
  if (!slot) throw new BadRequestException('Choose a time of day');
  let timeZone = words(row.timeZone, 'Time zone', 60) || 'Asia/Kolkata';
  try {
    dayIn(timeZone, now);
  } catch {
    timeZone = 'Asia/Kolkata';
  }
  const day = typeof row.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.day) ? row.day : '';
  if (!day || day < dayIn(timeZone, now) || day > dayIn(timeZone, now + maxDaysAhead * 86_400_000)) throw new BadRequestException('Choose a day in the next two weeks');
  if (row.consent !== true) throw new BadRequestException('Say that we may call you');
  return { name, phone, email, day, slot, timeZone, note: words(row.note, 'The note', 300) };
}

export function parseCallbackStatus(body: unknown): CallbackStatus {
  const status = callbackStatuses.find((item) => item === (body as { status?: unknown } | null)?.status);
  if (!status) throw new BadRequestException('Choose new, called or closed');
  return status;
}
