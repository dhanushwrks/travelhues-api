import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { noticeEmail } from './invite-template.js';
import { Mailer, MailProblem } from './mailer.js';

const lifeMs = 15 * 60_000;
const pauseMs = 60_000;
const maxTries = 5;
const hash = (salt: string, code: string) => createHash('sha256').update(`${salt}:${code}`).digest();

/** Six digits that show an address is theirs: another one than we invited, or that of a forgotten password. Held in memory: the API runs as one process. */
@Injectable()
export class EmailCodes {
  private readonly rows = new Map<string, { email: string; salt: string; code: Buffer; sentAt: number; tries: number }>();

  constructor(private readonly mailer: Mailer) {}

  /** `sent: false` while email is not switched on: an admin checks the person anyway. */
  async send(token: string, email: string, siteUrl: string, now = Date.now()) {
    if (!this.mailer.configured()) return { sent: false };
    const { code, salt } = this.make(token, email, now);
    const mail = await noticeEmail(siteUrl, { subject: `${code} is your Travelhues code`, label: 'CHECK YOUR EMAIL', heading: code, text: 'Type this code on the page you came from. It works for 15 minutes. If you did not ask for it, ignore this email.' });
    try {
      await this.mailer.send({ to: email, ...mail, key: `code:${salt}` });
    } catch (error) {
      this.rows.delete(token);
      if (error instanceof MailProblem) throw new BadRequestException('We could not email that address. Check it and try again');
      throw error;
    }
    return { sent: true };
  }

  /** A new code in place of the one before it. The caller sends it. */
  make(token: string, email: string, now = Date.now()) {
    for (const [key, row] of this.rows) if (now - row.sentAt > lifeMs) this.rows.delete(key);
    const before = this.rows.get(token);
    if (before && now - before.sentAt < pauseMs) throw new HttpException('We sent a code a moment ago. Wait a minute for a new one', HttpStatus.TOO_MANY_REQUESTS);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const salt = randomBytes(8).toString('hex');
    this.rows.set(token, { email, salt, code: hash(salt, code), sentAt: now, tries: 0 });
    return { code, salt };
  }

  /** Can be asked again with the same code: once on the page, once when the account is made. */
  check(token: string, email: string, code: unknown, now = Date.now()) {
    const row = this.rows.get(token);
    if (!row || row.email !== email || now - row.sentAt > lifeMs) return false;
    if (row.tries >= maxTries) throw new BadRequestException('Too many tries. Ask for a new code');
    const right = timingSafeEqual(row.code, hash(row.salt, typeof code === 'string' ? code.replace(/\D/g, '') : ''));
    if (!right) row.tries += 1;
    return right;
  }

  forget(token: string) {
    this.rows.delete(token);
  }
}
