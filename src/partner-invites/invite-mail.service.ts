import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { asEmail } from './partner-invites.parse.js';
import { maskEmail } from '../controls/masking.js';
import type { CreatorInvite } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import { inviteEmail } from './invite-template.js';
import { Mailer, MailProblem } from './mailer.js';
import { PartnerInvitesStore } from './partner-invites.store.js';
import type { InviteMail } from './partner-invites.types.js';

const pauseMs = 60_000;
const maxSends = 5;

/** Emails a creator their invite, and remembers how that went. */
@Injectable()
export class InviteMailService {
  /** Invites being emailed right now, so two quick clicks send one email. */
  private readonly busy = new Set<string>();

  constructor(
    private readonly rows: PartnerInvitesStore,
    private readonly store: StoreService,
    private readonly mailer: Mailer,
  ) {}

  /** Null without an address: an invite can also be only a link. Fails before the invite exists when it could not be kept. */
  async readRecipient(body: Record<string, unknown>) {
    if (body.email === undefined || body.email === '') return null;
    const recipient = { email: asEmail(body.email), name: firstName(body.name) };
    await this.rows.list('mails');
    return recipient;
  }

  /** Never fails because of the mail service: the invite works either way, and `state` says what happened. */
  async send(invite: CreatorInvite, recipient: { email: string; name: string }, before?: InviteMail) {
    if (this.busy.has(invite.token)) throw new ConflictException('This invite is being sent right now');
    this.busy.add(invite.token);
    try {
      const now = new Date().toISOString();
      const row: InviteMail = { token: invite.token, ...recipient, state: 'off', problem: 'Email is not switched on yet. Copy the link and send it yourself', sends: before?.sends ?? 0, sentAt: before?.sentAt ?? null, createdAt: before?.createdAt ?? now, updatedAt: now };
      if (this.mailer.configured()) {
        const mail = await inviteEmail({ name: recipient.name, siteUrl: this.siteUrl(), token: invite.token, expiresAt: invite.expiresAt });
        const key = createHash('sha256').update(`${invite.token}:${recipient.email}:${row.sends}`).digest('hex');
        try {
          await this.mailer.send({ to: recipient.email, ...mail, key });
          Object.assign(row, { state: 'sent', problem: '', sends: row.sends + 1, sentAt: now });
        } catch (error) {
          if (!(error instanceof MailProblem)) throw error;
          Object.assign(row, { state: 'failed', problem: error.message });
        }
      }
      await this.rows.put('mails', row);
      return shown(row);
    } finally {
      this.busy.delete(invite.token);
    }
  }

  /** Again, or to a corrected address. */
  async sendAgain(token: string, body: unknown) {
    const invite = this.store.getInvites().find((row) => row.token === token);
    if (!invite) throw new NotFoundException('That link was not found');
    if (invite.usedAt) throw new BadRequestException('That link has already been used');
    if (Date.parse(invite.expiresAt) <= Date.now()) throw new BadRequestException('That link has expired. Create a new one');
    const before = (await this.rows.list('mails')).find((row) => row.token === token);
    const typed = await this.readRecipient((body && typeof body === 'object' ? body : {}) as Record<string, unknown>);
    const recipient = typed ? { email: typed.email, name: typed.name || before?.name || '' } : before && { email: before.email, name: before.name };
    if (!recipient) throw new BadRequestException('Add an email address');
    if (before?.sentAt && Date.now() - Date.parse(before.sentAt) < pauseMs) throw new HttpException('Sent a moment ago. Wait a minute before you send it again', HttpStatus.TOO_MANY_REQUESTS);
    if ((before?.sends ?? 0) >= maxSends) throw new BadRequestException(`This invite went out ${maxSends} times. Create a new one`);
    return this.send(invite, recipient, before);
  }

  /** By invite, with the address hidden. Nothing before its table exists. */
  async shownByToken() {
    const rows = await this.rows.list('mails').catch(() => []);
    return new Map(rows.map((row) => [row.token, shown(row)]));
  }

  preview(name: unknown) {
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    return inviteEmail({ name: firstName(name), siteUrl: this.siteUrl(), token: 'example', expiresAt });
  }

  /** Where the invite went. `proven`: they opened the link we emailed there. */
  async addressOf(token: string) {
    const row = (await this.rows.list('mails').catch(() => [])).find((item) => item.token === token);
    return row ? { email: row.email, proven: row.state === 'sent' } : null;
  }

  /** The address and what the admin filled in are only kept while the invite can be used. */
  async forget(token: string) {
    await this.rows.remove('mails', [token]).catch(() => undefined);
    await this.rows.remove('details', [token]).catch(() => undefined);
  }

  async clean(now = Date.now()) {
    const open = new Set(this.store.getInvites().filter((row) => !row.usedAt && Date.parse(row.expiresAt) > now).map((row) => row.token));
    for (const kind of ['mails', 'details'] as const) {
      await this.rows.remove(kind, (await this.rows.list(kind)).filter((row) => !open.has(row.token)).map((row) => row.token));
    }
  }

  private siteUrl() {
    return this.store.getSettings().app.publicUrl.replace(/\/$/, '');
  }
}

const shown = ({ email, state, problem, sends, sentAt }: InviteMail) => ({ to: maskEmail(email), state, problem, sends, sentAt });

/** "Asha Kumar" is greeted as "Asha". */
function firstName(value: unknown) {
  const name = typeof value === 'string' ? (value.replace(/\p{C}/gu, ' ').trim().split(/\s+/)[0] ?? '') : '';
  if (name.length > 40) throw new BadRequestException('Name is too long');
  return name;
}
