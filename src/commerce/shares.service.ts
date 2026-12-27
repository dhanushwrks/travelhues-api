import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ControlsService } from '../controls/controls.service.js';
import { StoreService } from '../store/store.service.js';
import { int, iso, obj, text } from './commerce.parse.js';
import { CommerceStore } from './commerce.store.js';
import type { CommerceSettings, CreatorShare } from './commerce.types.js';
import { CreatorsService } from './creators.service.js';
import { founding, holdsPlace, saleKinds, shareState, shareWindow } from './shares.js';

/** A plain date is the start of that day in India. */
const moment = (value: unknown, label: string) => iso(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+05:30` : value, label);
const dayOf = (at: string) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const percent = (bps: number) => `${bps / 100}%`;

/** What admins set about fees and each creator's share. Every change goes in the admin history. */
@Injectable()
export class SharesService {
  constructor(
    private readonly commerce: CommerceStore,
    private readonly creators: CreatorsService,
    private readonly controls: ControlsService,
    private readonly store: StoreService,
  ) {}

  // ---- fees ------------------------------------------------------------------

  settings() {
    const { paymentFees, paymentsOpenedAt } = this.creators.settings();
    return { ...this.creators.settingsView(), paymentFeeBps: Object.fromEntries(saleKinds.map((kind) => [kind, paymentFees[kind] ?? 0])), paymentsOpenedAt };
  }

  /** Only what is sent changes. Orders that exist keep the fees they were made with. */
  async updateSettings(body: unknown) {
    const record = obj(body);
    const next: CommerceSettings = { ...this.creators.settings(), updatedAt: new Date().toISOString() };
    const lines: string[] = [];
    if ('platformFeeBps' in record) {
      next.platformFeeBps = int(record.platformFeeBps, 'Platform fee (basis points)', 0, 5000);
      lines.push(`standard creator share ${percent(10_000 - next.platformFeeBps)}`);
    }
    if ('paymentFeeBps' in record) {
      const fees = obj(record.paymentFeeBps, 'Payment fees');
      const unknown = Object.keys(fees).find((key) => !(saleKinds as readonly string[]).includes(key));
      if (unknown) throw new BadRequestException(`Payment fees can be set for: ${saleKinds.join(', ')}`);
      next.paymentFees = { ...next.paymentFees };
      for (const kind of saleKinds) {
        if (!(kind in fees)) continue;
        const bps = int(fees[kind], `Payment fee for ${kind} (basis points)`, 0, 5000);
        next.paymentFees[kind] = bps;
        lines.push(`payment fee for ${kind} ${percent(bps)}`);
      }
    }
    if ('paymentsOpenedAt' in record) {
      next.paymentsOpenedAt = record.paymentsOpenedAt === null ? null : moment(record.paymentsOpenedAt, 'The day payments open');
      lines.push(next.paymentsOpenedAt ? `payments open on ${dayOf(next.paymentsOpenedAt)}` : 'no day for payments to open');
    }
    if (!lines.length) throw new BadRequestException('Send platformFeeBps, paymentFeeBps or paymentsOpenedAt');
    await this.commerce.put('settings', next);
    await this.controls.change(`Fees: ${lines.join(', ')}`, () => undefined);
    return this.settings();
  }

  // ---- one creator -----------------------------------------------------------

  /** The share that counts now, and every one they were given, newest first. */
  share(creatorId: string, now = new Date()) {
    const profile = this.creators.requireCreatorProfile(creatorId);
    return {
      creatorId,
      username: profile.username,
      ...this.creators.shareView(creatorId, now),
      shares: this.rows(creatorId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((row) => this.rowView(row, now)),
    };
  }

  /**
   * `{reason: 'founding'}`, or `{sharePercent, reason, startsAt?, endsAt}`. It
   * takes the place of the share they have, from the moment it starts.
   */
  async setShare(creatorId: string, body: unknown, now = new Date()) {
    const profile = this.creators.requireCreatorProfile(creatorId);
    if (profile.deletedAt) throw new BadRequestException('That account was deleted');
    const record = obj(body);
    const at = now.toISOString();
    const reason = text(record.reason, 'Reason', 120, { required: true });
    const row: CreatorShare = { id: randomUUID(), creatorId, shareBps: 0, reason, startsAt: null, endsAt: null, months: null, endedAt: null, createdAt: at };
    const isFounding = reason.toLowerCase() === founding.reason;
    if (isFounding) {
      if (['sharePercent', 'startsAt', 'endsAt'].some((key) => record[key] !== undefined)) {
        throw new BadRequestException(`A founding share is always ${percent(founding.shareBps)} for ${founding.months} months from the day payments open. Send only the reason.`);
      }
      Object.assign(row, { reason: founding.reason, shareBps: founding.shareBps, months: founding.months });
      if (shareState(row, this.creators.settings().paymentsOpenedAt, now) === 'over') throw new BadRequestException('The founding months are over');
    } else {
      row.shareBps = this.bps(record.sharePercent);
      row.startsAt = record.startsAt === undefined || record.startsAt === null ? at : moment(record.startsAt, 'Start');
      row.endsAt = moment(record.endsAt, 'End');
      if (row.endsAt <= row.startsAt) throw new BadRequestException('End must be after start');
      if (row.endsAt <= at) throw new BadRequestException('End must be in the future');
    }
    const from = row.startsAt && row.startsAt > at ? row.startsAt : at;
    await this.commerce.put('shares', [...this.closed(creatorId, from, now), row], () => {
      if (!isFounding) return;
      const taken = this.commerce.filter('shares', (item) => holdsPlace(item, now));
      if (taken.some((item) => item.creatorId === creatorId)) throw new ConflictException('They are a founding creator already');
      if (new Set(taken.map((item) => item.creatorId)).size >= founding.places) throw new ConflictException(`All ${founding.places} founding places are taken`);
    });
    const time = isFounding ? `for ${founding.months} months from the day payments open` : `from ${dayOf(row.startsAt!)} to ${dayOf(row.endsAt!)}`;
    await this.controls.change(`@${profile.username} keeps ${percent(row.shareBps)} ${time}: ${row.reason}`, () => undefined);
    return this.share(creatorId, now);
  }

  /** Back to the standard share now. Also takes back one that has not started. */
  async endShare(creatorId: string, now = new Date()) {
    const profile = this.creators.requireCreatorProfile(creatorId);
    const closed = this.closed(creatorId, now.toISOString(), now);
    if (!closed.length) throw new BadRequestException('They have the standard share already');
    await this.commerce.put('shares', closed);
    await this.controls.change(`@${profile.username} is back to the standard share`, () => undefined);
    return this.share(creatorId, now);
  }

  // ---- founding creators -----------------------------------------------------

  /** Who holds one of the places, in the order they were given. */
  foundingCreators(now = new Date()) {
    const profiles = new Map(this.store.getProfiles().map((row) => [row.id, row]));
    const rows = this.commerce.filter('shares', (row) => holdsPlace(row, now)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return {
      places: founding.places,
      taken: rows.length,
      left: Math.max(0, founding.places - rows.length),
      sharePercent: founding.shareBps / 100,
      months: founding.months,
      paymentsOpenedAt: this.creators.settings().paymentsOpenedAt,
      creators: rows.map((row) => {
        const profile = profiles.get(row.creatorId);
        return { id: row.creatorId, username: profile?.username ?? '', name: profile?.displayName ?? '', avatarUrl: profile?.avatarUrl ?? '', ...this.rowView(row, now) };
      }),
    };
  }

  // ---- helpers ---------------------------------------------------------------

  private rows(creatorId: string) {
    return this.commerce.filter('shares', (row) => row.creatorId === creatorId);
  }

  /** Their shares that are not over, ending at `from` at the latest. */
  private closed(creatorId: string, from: string, now: Date): CreatorShare[] {
    const { paymentsOpenedAt } = this.creators.settings();
    return this.rows(creatorId)
      .filter((row) => shareState(row, paymentsOpenedAt, now) !== 'over')
      .filter((row) => {
        const { endsAt } = shareWindow(row, paymentsOpenedAt);
        return !endsAt || endsAt > from;
      })
      .map((row) => ({ ...row, endedAt: from }));
  }

  private bps(value: unknown) {
    const bps = typeof value === 'number' ? Math.round(value * 100) : Number.NaN;
    if (!(bps >= 5000 && bps <= 10_000) || Math.abs(bps - (value as number) * 100) > 0.001) {
      throw new BadRequestException('Share must be from 50 to 100 percent, with at most 2 decimals');
    }
    return bps;
  }

  private rowView(row: CreatorShare, now: Date) {
    const { paymentsOpenedAt } = this.creators.settings();
    return { shareId: row.id, sharePercent: row.shareBps / 100, reason: row.reason, months: row.months, ...shareWindow(row, paymentsOpenedAt), state: shareState(row, paymentsOpenedAt, now), givenAt: row.createdAt };
  }
}
