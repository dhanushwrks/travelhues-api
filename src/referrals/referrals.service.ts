import { ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.user.js';
import { shownHandle } from '../controls/masking.js';
import { StoreService } from '../store/store.service.js';
import { linkKey, parseReferral, parseReferralStatus } from './referrals.parse.js';
import { ReferralsStore } from './referrals.store.js';
import type { CreatorReferral } from './referrals.types.js';

const perDay = 10;

/** `joined` and `applied` win over what an admin last set. */
export type ReferralStage = 'sent' | 'contacted' | 'applied' | 'joined' | 'closed';

/** Travellers telling us about creators, and how far each one got. */
@Injectable()
export class ReferralsService {
  constructor(
    private readonly referrals: ReferralsStore,
    private readonly store: StoreService,
  ) {}

  async mine(user: AuthUser) {
    const rows = await this.referrals.list(user.id);
    const stage = this.stages();
    return { shareUrl: this.shareUrl(), items: rows.map((row) => ({ id: row.id, name: row.name, platform: row.platform, url: row.url, stage: stage(row), createdAt: row.createdAt })) };
  }

  async add(user: AuthUser, body: unknown) {
    const input = parseReferral(body);
    if (this.creatorKeys().has(input.linkKey)) throw new ConflictException('Good news: they are already on Travelhues');
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const recent = (await this.referrals.list(user.id)).filter((row) => new Date(row.createdAt).toISOString() >= since);
    if (recent.length >= perDay) throw new HttpException(`You can refer up to ${perDay} creators a day. Come back tomorrow`, HttpStatus.TOO_MANY_REQUESTS);
    const now = new Date().toISOString();
    const row: CreatorReferral = { id: randomUUID(), userId: user.id, ...input, status: 'new', createdAt: now, updatedAt: now };
    if (!(await this.referrals.add(row))) throw new ConflictException('You already told us about them');
    return this.mine(user);
  }

  /** For the admin desk, with who referred them and how many people named the same creator. */
  async all() {
    const rows = await this.referrals.list();
    const stage = this.stages();
    const people = new Map(this.store.getProfiles().map((row) => [row.id, row]));
    const times = new Map<string, number>();
    for (const row of rows) times.set(row.linkKey, (times.get(row.linkKey) ?? 0) + 1);
    return rows.map(({ userId, linkKey: key, ...row }) => {
      const by = people.get(userId);
      return { ...row, stage: stage({ ...row, userId, linkKey: key }), times: times.get(key) ?? 1, by: by ? shownHandle(by) : '' };
    });
  }

  async setStatus(id: string, body: unknown) {
    const status = parseReferralStatus(body);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !(await this.referrals.setStatus(id, status))) throw new NotFoundException('That referral was not found');
    return this.all();
  }

  private shareUrl() {
    return `${this.store.getSettings().app.publicUrl.replace(/\/$/, '')}/join`;
  }

  private creatorKeys() {
    return new Set(this.store.getProfiles().filter((row) => row.role === 'tcc' && !row.deletedAt).flatMap((row) => row.socials.map((link) => linkKey(link.url))).filter(Boolean));
  }

  private stages() {
    const joined = this.creatorKeys();
    const applied = new Set(this.store.getWaitlist().filter((row) => row.status !== 'declined').flatMap((row) => row.socials.map((link) => linkKey(link.url))).filter(Boolean));
    return (row: CreatorReferral): ReferralStage => {
      if (joined.has(row.linkKey)) return 'joined';
      if (applied.has(row.linkKey)) return 'applied';
      return row.status === 'contacted' ? 'contacted' : row.status === 'declined' ? 'closed' : 'sent';
    };
  }
}
