import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Channel } from '../controls/controls.types.js';
import { listCountries } from '../people/countries.js';
import { StoreService } from '../store/store.service.js';
import { instagramHandle, youtubeChannel } from './channels.js';
import { PartnerInvitesStore } from './partner-invites.store.js';
import type { InviteDetails } from './partner-invites.types.js';

type Known = Pick<InviteDetails, 'name' | 'country' | 'instagram' | 'youtube'>;

/** What fills in the join page. Kept while the invite can be used, see `InviteMailService.forget`. */
@Injectable()
export class InviteDetailsService {
  constructor(
    private readonly rows: PartnerInvitesStore,
    private readonly store: StoreService,
  ) {}

  /** From the admin's form. Null when nothing was filled in. Fails before the invite exists when it could not be kept. */
  async read(body: Record<string, unknown>): Promise<Known | null> {
    const name = typeof body.name === 'string' ? body.name.replace(/\p{C}/gu, ' ').trim() : '';
    if (name.length > 80) throw new BadRequestException('Name is too long');
    const country = typeof body.country === 'string' ? body.country.trim().toUpperCase() : '';
    if (country && !listCountries().some((row) => row.code === country)) throw new BadRequestException('Choose a country from the list');
    const known = { name, country, instagram: instagramHandle(body.instagram), youtube: youtubeChannel(body.youtube) };
    if (!Object.values(known).some(Boolean)) return null;
    await this.rows.list('details');
    return known;
  }

  async save(token: string, change: Partial<InviteDetails>) {
    const now = new Date().toISOString();
    const before = await this.find(token);
    await this.rows.put('details', { name: '', country: '', instagram: '', youtube: '', channels: [], createdAt: now, ...before, ...change, token, updatedAt: now });
  }

  /** Nothing before its table exists. */
  async find(token: string) {
    return (await this.rows.list('details').catch(() => [])).find((row) => row.token === token) ?? null;
  }

  async keepChannel(token: string, channel: Channel) {
    if (!this.store.getInvites().some((row) => row.token === token)) throw new NotFoundException('That link was not found');
    const channels = ((await this.find(token))?.channels ?? []).filter((row) => row.platform !== channel.platform);
    await this.save(token, { channels: [...channels, channel] });
  }
}
