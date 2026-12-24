import { randomUUID } from 'node:crypto';
import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ControlsService } from '../controls/controls.service.js';
import { maskEmail, maskName, maskPhone } from '../controls/masking.js';
import { StoreService } from '../store/store.service.js';
import { InviteMailService } from './invite-mail.service.js';
import { parseCallback, parseCallbackStatus } from './partner-invites.parse.js';
import { PartnerInvitesStore } from './partner-invites.store.js';
import type { CallbackRequest } from './partner-invites.types.js';

const dayMs = 86_400_000;
/** Whoever fills the table with made-up requests stops here. */
const maxADay = 200;
/** Days a request is kept after we dealt with it, and when nobody ever did. */
const keep = { done: 30, open: 90 };

/** People who asked us to phone them, from the partner page. */
@Injectable()
export class CallbacksService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CallbacksService.name);
  private timer?: NodeJS.Timeout;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly rows: PartnerInvitesStore,
    private readonly store: StoreService,
    private readonly controls: ControlsService,
    private readonly mails: InviteMailService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.clean().catch((error: Error) => this.logger.warn(`Not cleaned: ${error.message}`)), dayMs / 2);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async add(body: unknown) {
    const row = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    // People never see this field, so whoever filled it in is not a person.
    if (row.website) return { ok: true };
    const input = parseCallback(body);
    const invited = typeof row.invite === 'string' && this.store.getInvites().some((item) => item.token === row.invite);
    const run = this.queue.then(async () => {
      const rows = await this.rows.list('callbacks');
      const now = new Date().toISOString();
      if (rows.filter((item) => Date.now() - Date.parse(item.createdAt) < dayMs).length >= maxADay) {
        throw new HttpException('We have many requests today. Please try again tomorrow', HttpStatus.TOO_MANY_REQUESTS);
      }
      // Asking again with another time changes the request instead of making a second one.
      const open = rows.find((item) => item.status === 'new' && item.phone === input.phone && item.email === input.email);
      await this.rows.put('callbacks', { id: open?.id ?? randomUUID(), ...input, invited: invited || !!open?.invited, status: 'new', createdAt: open?.createdAt ?? now, updatedAt: now });
    });
    this.queue = run.catch(() => undefined);
    await run;
    return { ok: true };
  }

  async all() {
    return (await this.rows.list('callbacks')).map(({ note, ...row }) => ({ ...row, name: maskName(row.name), phone: maskPhone(row.phone), email: maskEmail(row.email), hasNote: !!note }));
  }

  /** How many wait for a call. */
  async waiting() {
    return (await this.rows.list('callbacks').catch(() => [])).filter((row) => row.status === 'new').length;
  }

  async setStatus(id: string, body: unknown) {
    const status = parseCallbackStatus(body);
    await this.rows.put('callbacks', { ...(await this.one(id)), status, updatedAt: new Date().toISOString() });
    return this.all();
  }

  /** Name, number and the rest. Who looked is in the history first, like everywhere else. */
  async unmask(id: string, body: unknown) {
    const row = await this.one(id);
    const reason = (body as { reason?: unknown } | null)?.reason;
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (!why || why.length > 200) throw new BadRequestException('Reason is required, up to 200 letters');
    await this.controls.change(`Saw the phone number of a callback request (${id.slice(0, 8)}): ${why}`, () => undefined);
    return { id, name: row.name, phone: row.phone, email: row.email, note: row.note };
  }

  async clean(now = Date.now()) {
    const old = (await this.rows.list('callbacks')).filter((row) => now - Date.parse(row.updatedAt) > (row.status === 'new' ? keep.open : keep.done) * dayMs);
    await this.rows.remove('callbacks', old.map((row) => row.id));
    await this.mails.clean(now);
  }

  private async one(id: string): Promise<CallbackRequest> {
    const row = (await this.rows.list('callbacks')).find((item) => item.id === id);
    if (!row) throw new NotFoundException('That request was not found');
    return row;
  }
}
