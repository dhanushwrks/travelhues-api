import { join } from 'node:path';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import type { AuthUser } from '../auth/auth.user.js';
import { CommerceStore } from '../commerce/commerce.store.js';
import type { Order, OrderStatus } from '../commerce/commerce.types.js';
import { isOrderFile, orderFilePath } from '../commerce/order-files.js';
import type { Story } from '../content/content.types.js';
import { ControlsService } from '../controls/controls.service.js';
import { removeFile } from '../http/sealed-files.js';
import { filesDir, mediaDir } from '../http/uploads.js';
import { PartnersStore } from '../partners/partners.store.js';
import type { Profile } from '../people/people.types.js';
import { PlannerStore } from '../planner/planner.store.js';
import { removePhotos } from '../planner/trip-photos.js';
import { PromoPhotos } from '../planner/promo-photos.js';
import { TripVideoFiles } from '../planner/trip-video-files.js';
import { ReelsStore } from '../reels/reels.store.js';
import { PartnerInvitesStore } from '../partner-invites/partner-invites.store.js';
import { ReferralsStore } from '../referrals/referrals.store.js';
import { StoreService } from '../store/store.service.js';
import { TripsStore } from '../trips/trips.store.js';

/** Paid for, not finished: someone would lose money or work. */
const unfinished = new Set<OrderStatus>(['paid', 'in_progress', 'delivered']);
const removedMessage = 'Message removed';

/**
 * Deletes a person for good. What stays is a nameless profile row, so order
 * records and shared expenses still add up for the other people in them.
 *
 * Every step can run twice: the sign-in goes after the data and the profile
 * goes last, so a failure half way leaves an account that can try again.
 */
@Injectable()
export class AccountRemovalService {
  constructor(
    private readonly store: StoreService,
    private readonly auth: AuthService,
    private readonly commerce: CommerceStore,
    private readonly planner: PlannerStore,
    private readonly reels: ReelsStore,
    private readonly trips: TripsStore,
    private readonly partners: PartnersStore,
    private readonly referrals: ReferralsStore,
    private readonly partnerInvites: PartnerInvitesStore,
    private readonly videoFiles: TripVideoFiles,
    private readonly promoPhotos: PromoPhotos,
    private readonly controls: ControlsService,
  ) {}

  async remove(user: AuthUser) {
    const profile = this.store.getProfiles().find((item) => item.id === user.id);
    if (!profile) throw new NotFoundException('Profile was not found');
    this.assertNothingOwed(user.id);

    const files: string[] = [];
    await this.removeSales(user.id, files);
    await this.commerce.remove('prefills', (row) => profile.role === 'tcc' && row.handle === profile.username);
    await this.removePlans(user.id, files);
    await this.removeSaved(user.id);
    await this.removeMail(user.id, files);
    const stories = await this.removeTrips(profile, files);
    await this.partners.forgetUser(user.id);
    await this.referrals.forgetUser(user.id);
    await this.partnerInvites.forgetEmail(user.email || profile.email || '');
    if (this.controls.all.applications[user.id]) await this.controls.change(null, (draft) => delete draft.applications[user.id]);
    await this.videoFiles.forget((row) => row.creatorId === user.id);
    // Last of the data: their name is in what others were told, too.
    await this.planner.remove('notifications', (row) => row.userId === user.id || row.actorId === user.id);
    const media = await this.store.eraseContent(profile, stories);

    await this.auth.deleteAccount(user.id);
    await this.store.updateCommunity((draft) => {
      const current = draft.profiles.find((item) => item.id === user.id);
      if (current) Object.assign(current, emptyProfile(current));
    });

    const paths = [...files, ...media.map((name) => join(mediaDir(), name))];
    await Promise.all(paths.map(removeFile));
  }

  private assertNothingOwed(id: string) {
    const open = this.commerce.find('orders', (row) => (row.buyerId === id || row.creatorId === id) && unfinished.has(row.status));
    if (open) {
      throw new ConflictException(
        open.creatorId === id
          ? 'You have paid orders to finish or refund. Do that first, then delete your account.'
          : 'You have an order that is not finished yet. Delete your account once it is completed or refunded.',
      );
    }
    const today = new Date().toISOString().slice(0, 10);
    const group = this.planner.find(
      'groups',
      (row) =>
        row.creatorId === id &&
        row.status !== 'cancelled' &&
        row.endsOn >= today &&
        Boolean(this.planner.find('signups', (seat) => seat.groupTripId === row.id && seat.status !== 'cancelled' && seat.paidPaise > 0)),
    );
    if (group) {
      throw new ConflictException(`People have paid for your group trip “${group.title}”. Run it or cancel it first, then delete your account.`);
    }
  }

  /** Orders and payments stay as money records, without what the person wrote. */
  private async removeSales(id: string, files: string[]) {
    const { commerce } = this;
    const now = new Date().toISOString();
    const orders = commerce
      .filter('orders', (row) => row.buyerId === id || row.creatorId === id)
      .map((row) => ({
        ...row,
        status: row.status === 'pending_payment' ? ('cancelled' as const) : row.status,
        details: row.buyerId === id ? {} : withoutAsk(row.details),
        serviceId: row.creatorId === id ? null : row.serviceId,
        updatedAt: now,
      }));
    if (orders.length) await commerce.put('orders', orders);
    const messages = commerce.filter('messages', (row) => row.senderId === id);
    // Files they sent to creators.
    files.push(...messages.flatMap((row) => row.attachments.filter(isOrderFile).map(orderFilePath)));
    if (messages.length) await commerce.put('messages', messages.map((row) => ({ ...row, body: removedMessage, attachments: [] })));
    const calls = commerce.filter('bookings', (row) => row.buyerId === id || row.creatorId === id);
    if (calls.length) {
      await commerce.put(
        'bookings',
        calls.map((row) => ({ ...row, meetingUrl: '', status: row.status === 'held' ? ('cancelled' as const) : row.status })),
      );
    }

    await commerce.forgetKitEvents(id);
    const kits = new Set(commerce.filter('kits', (row) => row.creatorId === id).map((row) => row.id));
    await commerce.remove('kitItems', (row) => kits.has(row.kitId));
    await commerce.remove('kits', (row) => row.creatorId === id);
    await commerce.remove('services', (row) => row.creatorId === id);
    await commerce.remove('availability', (row) => row.creatorId === id);
    await commerce.remove('blocks', (row) => row.creatorId === id);
    await commerce.remove('shares', (row) => row.creatorId === id);
    await commerce.remove('creators', (row) => row.creatorId === id);
    await commerce.remove('extractions', (row) => row.userId === id);
  }

  private async removePlans(id: string, files: string[]) {
    const { planner } = this;
    const plans = new Set(planner.filter('plans', (row) => row.ownerId === id).map((row) => row.id));
    // Tickets they put on someone else's plan are theirs too.
    const doomed = planner.filter('files', (row) => plans.has(row.planId) || row.uploadedBy === id);
    files.push(...doomed.map((row) => join(filesDir(), 'plans', row.storageName)));
    const fileIds = new Set(doomed.map((row) => row.id));
    await planner.remove('files', (row) => fileIds.has(row.id));
    await planner.remove('links', (row) => plans.has(row.planId) || row.addedBy === id);
    await planner.remove('packing', (row) => plans.has(row.planId) || row.ownerId === id);
    await planner.remove('checks', (row) => plans.has(row.planId));
    // Their pictures go from every trip, and their own trips with all of theirs.
    await removePhotos(planner, (row) => plans.has(row.planId) || row.uploadedBy === id);
    await planner.remove('journalLinks', (row) => plans.has(row.planId));
    await planner.remove('visits', (row) => plans.has(row.planId));
    await planner.remove('dayLogs', (row) => plans.has(row.planId));
    await planner.remove('progress', (row) => plans.has(row.planId));
    // What was ticked and closed on a trip they shared stays with that trip, without who did it.
    const ticks = planner.filter('visits', (row) => row.markedBy === id);
    if (ticks.length) await planner.put('visits', ticks.map((row) => ({ ...row, markedBy: null })));
    const logs = planner.filter('dayLogs', (row) => row.closedBy === id);
    if (logs.length) await planner.put('dayLogs', logs.map((row) => ({ ...row, closedBy: null })));
    const begun = planner.filter('progress', (row) => row.startedBy === id);
    if (begun.length) await planner.put('progress', begun.map((row) => ({ ...row, startedBy: null })));
    await planner.remove('items', (row) => plans.has(row.planId));
    await planner.remove('stops', (row) => plans.has(row.planId));
    await planner.remove('members', (row) => plans.has(row.planId) || row.userId === id);
    await planner.remove('plans', (row) => plans.has(row.id));
    const added = planner.filter('items', (row) => row.addedBy === id);
    if (added.length) await planner.put('items', added.map((row) => ({ ...row, addedBy: null })));

    // Names, passport dates and visas of the people they travel with.
    await planner.remove('travelers', (row) => row.ownerId === id);
    await planner.remove('reviews', (row) => row.userId === id);
    await planner.remove('unlocks', (row) => row.userId === id);
    await planner.remove('savedTrips', (row) => row.userId === id);
    await planner.remove('passes', (row) => row.userId === id);
    await planner.remove('signups', (row) => row.userId === id && row.paidPaise === 0);
    const seats = planner.filter('signups', (row) => row.userId === id);
    if (seats.length) await planner.put('signups', seats.map((row) => ({ ...row, name: '' })));

    await planner.remove('layouts', (row) => row.creatorId === id);
    await this.promoPhotos.tidy(id, true);
    await planner.remove('products', (row) => row.creatorId === id);
    await planner.remove('offers', (row) => row.creatorId === id);
    // Group trips someone paid for stay as records; the rest go.
    const paid = new Set(planner.filter('signups', (row) => row.paidPaise > 0).map((row) => row.groupTripId));
    const mine = planner.filter('groups', (row) => row.creatorId === id);
    const gone = new Set(mine.filter((row) => !paid.has(row.id)).map((row) => row.id));
    const kept = mine.filter((row) => paid.has(row.id));
    await planner.remove('signups', (row) => gone.has(row.groupTripId));
    await planner.remove('groups', (row) => gone.has(row.id));
    if (kept.length) {
      await planner.put('groups', kept.map((row) => ({ ...row, templateId: null, status: row.status === 'open' ? ('closed' as const) : row.status })));
    }

    // Trips travelers made from a template are copies and stay with them.
    const templates = new Set(planner.filter('templates', (row) => row.creatorId === id).map((row) => row.id));
    const copies = planner.filter('plans', (row) => row.templateId !== null && templates.has(row.templateId));
    if (copies.length) await planner.put('plans', copies.map((row) => ({ ...row, templateId: null, ...(row.cover?.startsWith('/media/') ? { cover: 'dunes' } : {}) })));
    // Their pictures, their links and their name do not stay on other people's trips.
    const copied = new Set(copies.map((row) => row.id));
    const signed = planner.filter('items', (row) => copied.has(row.planId) && !!(row.details?.photos || row.details?.bookUrl));
    if (signed.length) await planner.put('items', signed.map(({ details: { photos: _photos, bookUrl: _url, by: _by, ...details }, ...row }) => ({ ...row, details })));
    await planner.remove('unlocks', (row) => templates.has(row.templateId));
    await planner.remove('savedTrips', (row) => templates.has(row.templateId));
    await planner.remove('reviews', (row) => templates.has(row.templateId));
    await planner.remove('templates', (row) => templates.has(row.id));
  }

  private async removeSaved(id: string) {
    await this.reels.remove('places', (row) => row.userId === id);
    await this.reels.remove('reels', (row) => row.userId === id);
  }

  /** Confirmations they forwarded, the emails themselves, and the addresses they send from. */
  private async removeMail(id: string, files: string[]) {
    files.push(...this.planner.filter('bookingEmails', (row) => row.userId === id).map((row) => join(filesDir(), 'booking-emails', `${row.id}.eml`)));
    await this.planner.remove('bookingEmails', (row) => row.userId === id);
    await this.planner.remove('bookingSenders', (row) => row.userId === id);
  }

  /** Their stories and trips go. On other people's trips only what they sent goes. */
  private async removeTrips(profile: Profile, files: string[]): Promise<Story[]> {
    const { trips } = this;
    const { id } = profile;
    const stories = this.store.getStories().filter((story) => ownedBy(story, profile));
    const slugs = new Set(stories.map((story) => story.slug));

    const doomed = trips.all('attachments').filter((row) => slugs.has(row.storySlug) || row.uploadedBy === id);
    files.push(...doomed.map((row) => join(filesDir(), row.storageName)));
    const fileIds = new Set(doomed.map((row) => row.id));
    for (const row of trips.all('messages').filter((item) => item.senderId === id && !slugs.has(item.storySlug))) {
      if (row.kind === 'system') continue;
      await trips.put('messages', { ...row, kind: 'text', body: removedMessage, attachmentId: '' });
    }
    await trips.remove('attachments', (row) => fileIds.has(row.id));
    await trips.remove('devices', (row) => row.userId === id);
    for (const kind of ['messages', 'inbox', 'invites', 'settlements', 'expenses', 'reservations', 'details'] as const) {
      await trips.remove(kind, (row: { storySlug: string }) => slugs.has(row.storySlug));
    }
    // Someone who shares an expense stays on that trip, without a name, so it still adds up.
    const shares = (slug: string) =>
      trips.expenses(slug).some((row) => row.paidBy === id || row.shares.some((share) => share.userId === id)) ||
      trips.settlements(slug).some((row) => row.fromUserId === id || row.toUserId === id);
    await trips.remove('members', (row) => slugs.has(row.storySlug) || (row.userId === id && !shares(row.storySlug)));
    await this.commerce.remove('packing', (row) => slugs.has(row.storySlug));
    const plans = this.planner.filter('plans', (row) => row.storySlug !== null && slugs.has(row.storySlug));
    if (plans.length) await this.planner.put('plans', plans.map((row) => ({ ...row, storySlug: null })));
    return stories;
  }
}

/** What a creator wrote when they asked for files. */
function withoutAsk({ fileAsk: _ask, ...details }: Order['details']) {
  return details;
}

function ownedBy(story: Story, profile: Profile) {
  return story.ownerId === profile.id || story.creator.username === profile.username;
}

function emptyProfile(profile: Profile): Profile {
  return {
    id: profile.id,
    role: profile.role,
    email: '',
    username: `deleted-${profile.id.replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
    displayName: 'Deleted account',
    headline: '',
    bio: '',
    dateOfBirth: '',
    country: '',
    homeAirport: '',
    homeCity: '',
    hobbies: [],
    countriesTraveled: [],
    socials: [],
    avatarUrl: '',
    coverUrl: '',
    introVideoUrl: '',
    hidden: true,
    disabled: false,
    deletedAt: new Date().toISOString(),
    hasPassword: false,
    usernameChangedAt: null,
  };
}
