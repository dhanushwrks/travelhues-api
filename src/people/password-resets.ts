import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { EmailCodes } from '../partner-invites/email-codes.js';
import { noticeEmail } from '../partner-invites/invite-template.js';
import { Mailer } from '../partner-invites/mailer.js';
import { asEmail } from '../partner-invites/partner-invites.parse.js';
import { StoreService } from '../store/store.service.js';
import { asPassword } from './people.parse.js';

const dayMs = 86_400_000;
const codesADay = 6;

/**
 * A new password for someone who forgot theirs, traveller or creator: a code by
 * email, then the code with the new password. An address without an account
 * gets the same answers, so nobody learns who has one.
 */
@Injectable()
export class PasswordResets {
  private readonly logger = new Logger(PasswordResets.name);
  /** By address: when codes were asked for, and whose account it is once that is known. */
  private readonly asked = new Map<string, { at: number[]; id: string | null }>();

  constructor(
    private readonly auth: AuthService,
    private readonly codes: EmailCodes,
    private readonly mailer: Mailer,
    private readonly store: StoreService,
  ) {}

  /** Answers before the email is out: waiting for it would show that there is an account. */
  ask(body: unknown, now = Date.now()) {
    const email = asEmail(record(body).email);
    if (!this.mailer.configured()) throw new ServiceUnavailableException('We cannot send emails yet. Write to Travelhues for a new password');
    for (const [key, row] of this.asked) if (now - (row.at.at(-1) ?? 0) > dayMs) this.asked.delete(key);
    const before = (this.asked.get(email)?.at ?? []).filter((at) => now - at < dayMs);
    if (before.length >= codesADay) throw new HttpException('You asked for several codes today. Try again tomorrow', HttpStatus.TOO_MANY_REQUESTS);
    const { code, salt } = this.codes.make(key(email), email, now);
    const row = { at: [...before, now], id: null as string | null };
    this.asked.set(email, row);
    void this.send(email, code, salt, row).catch((error) => this.logger.error(`Password code not sent: ${error instanceof Error ? error.message : 'unknown'}`));
    return { sent: true };
  }

  private async send(email: string, code: string, salt: string, row: { id: string | null }) {
    row.id = await this.auth.accountWith(email);
    if (!row.id) return;
    const siteUrl = this.store.getSettings().app.publicUrl.replace(/\/$/, '');
    const mail = await noticeEmail(siteUrl, {
      subject: `${code} is your code for a new password`,
      label: 'NEW PASSWORD',
      heading: code,
      text: 'Type this code in the Travelhues app to choose a new password. It works for 15 minutes. If you did not ask for it, ignore this email: your password stays as it is. We never ask you for this code.',
    });
    await this.mailer.send({ to: email, ...mail, key: `reset:${salt}`, from: process.env.ACCOUNT_MAIL_FROM || 'Travelhues <account@travelhues.in>' });
  }

  /** Signs them in with the new password, whichever kind of account it is. */
  async reset(body: unknown) {
    const input = record(body);
    const email = asEmail(input.email);
    // Before the code, which works once.
    const password = asPassword(input.password, 'Password');
    const id = this.asked.get(email)?.id;
    if (!this.codes.check(key(email), email, input.code) || !id) throw new BadRequestException('That code is not right, or it is too old');
    this.codes.forget(key(email));
    await this.auth.updatePassword(id, password);
    await this.store.updateCommunity((draft) => {
      const profile = draft.profiles.find((row) => row.id === id);
      if (profile) profile.hasPassword = true;
    });
    return this.auth.login({ email, password });
  }
}

const key = (email: string) => `password:${email}`;
const record = (body: unknown) => (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
