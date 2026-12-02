import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Block, Day, Itinerary, Story } from '../content/content.types.js';
import type { ContentPurchase } from '../purchases/purchases.types.js';
import { StoreService } from '../store/store.service.js';
import { inboxTypeFor, publicHttpUrl, readOpenGraph } from './link-preview.js';
import { cloneItinerary } from './trip-clone.js';
import { TripAccessService } from './trip-access.service.js';
import {
  parseDetails,
  parseDevice,
  parseInbox,
  parseInboxPlace,
  parseInvite,
  parseMessage,
} from './trips.parse.js';
import { TripsStore } from './trips.store.js';
import { TransportLookup } from './transport-lookup.js';
import {
  maxTripInvitees,
  type TripDetails,
  type TripInvite,
  type TripMessage,
  type TripRole,
  type TripSource,
} from './trips.types.js';

type Actor = { id: string; username: string };

const inviteDays = 14;

@Injectable()
export class TripPlanningService {
  constructor(
    private readonly store: StoreService,
    private readonly trips: TripsStore,
    private readonly access: TripAccessService,
    private readonly lookup: TransportLookup,
  ) {}

  private requireTrip(user: Actor, slug: string) {
    return this.access.requireTrip(user, slug);
  }

  private requireEditor(user: Actor, slug: string) {
    const trip = this.requireTrip(user, slug);
    if (trip.role === 'viewer') throw new ForbiddenException('You have view-only access to this trip');
    return trip;
  }

  private requireOwner(user: Actor, slug: string) {
    const trip = this.requireTrip(user, slug);
    if (trip.role !== 'owner') throw new ForbiddenException('Only the trip owner can do that');
    return trip;
  }

  // ── Dates ───────────────────────────────────────────────────────────────

  async saveDetails(user: Actor, slug: string, body: unknown) {
    const { story, role } = this.requireEditor(user, slug);
    const draft = parseDetails(body);
    const current = this.trips.detail(slug);
    const row: TripDetails = {
      storySlug: slug,
      startDate: draft.startDate,
      days: draft.days,
      origin: draft.origin,
      setupStep: draft.setupStep,
      sourceItinerary: current?.sourceItinerary ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.trips.put('details', row);
    return this.detailsView(story, role, row);
  }

  detailsView(story: Story, role: TripRole, row = this.trips.detail(story.slug)) {
    if (!row) return null;
    const end = shift(row.startDate, Math.max(0, row.days - 1));
    return {
      startDate: row.startDate,
      endDate: end,
      days: row.days,
      nights: Math.max(0, row.days - 1),
      origin: row.origin,
      setupStep: row.setupStep,
      sourceItinerary: row.sourceItinerary,
      canEdit: role !== 'viewer',
    };
  }

  // ── Purchased itinerary ─────────────────────────────────────────────────

  async applyItinerary(user: Actor, slug: string, body: unknown) {
    const { story } = this.requireEditor(user, slug);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Choose an itinerary');
    }
    const input = body as Record<string, unknown>;
    const sourceSlug = typeof input.sourceStorySlug === 'string' ? input.sourceStorySlug.trim() : '';
    const itinerarySlug = typeof input.itinerarySlug === 'string' ? input.itinerarySlug.trim() : '';
    if (!sourceSlug || !itinerarySlug) throw new BadRequestException('Choose an itinerary');
    const source = this.store.getStories().find((item) => item.slug === sourceSlug && !item.deletedAt);
    if (!source) throw new NotFoundException('That story was not found');
    if (this.access.isPersonalTrip(source) && source.ownerId !== user.id && source.creator.username !== user.username) {
      throw new ForbiddenException('That plan is private');
    }
    const itinerary = source.itineraries.find(
      (item) => item.slug === itinerarySlug && !item.archived && !item.deletedAt,
    );
    if (!itinerary) throw new NotFoundException('That itinerary was not found');
    const purchase = this.ownedPurchase(user, source.slug, itinerary.slug);
    if (itinerary.purchaseOnly && !purchase) {
      throw new ForbiddenException('Unlock this plan before using it on a trip');
    }

    const current = this.trips.detail(slug);
    const requested = typeof input.days === 'number' ? input.days : Number(input.days);
    const days =
      Number.isInteger(requested) && requested >= 1 && requested <= 30
        ? requested
        : current?.days || itinerary.days.length || 1;
    const cloned = cloneItinerary(source, itinerary, {
      days,
      startDate: current?.startDate ?? '',
    });
    const slugTaken = new Set(story.itineraries.map((item) => item.slug));
    let nextSlug = cloned.itinerary.slug;
    while (slugTaken.has(nextSlug)) nextSlug = `${nextSlug}-trip`;
    const savedPlan: Itinerary = { ...cloned.itinerary, slug: nextSlug };

    await this.store.update((draft) => {
      const target = draft.stories.find((item) => item.slug === slug);
      if (!target) return;
      const known = new Set(target.spots.map((item) => item.id));
      for (const spot of cloned.spots) {
        if (!known.has(spot.id)) target.spots.push(spot);
      }
      target.itineraries.push(savedPlan);
      if (!target.coverUrl && savedPlan.coverUrl) target.coverUrl = savedPlan.coverUrl;
    });

    const now = new Date().toISOString();
    for (const suggestion of cloned.suggestions) {
      await this.trips.put('reservations', {
        ...suggestion,
        id: randomUUID(),
        storySlug: slug,
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
      });
    }

    const sourceItinerary: TripSource = {
      storySlug: source.slug,
      itinerarySlug: itinerary.slug,
      title: itinerary.title,
      creatorName: source.creator.displayName || source.creator.username,
      purchaseId: purchase?.id ?? '',
    };
    const details: TripDetails = {
      storySlug: slug,
      startDate: current?.startDate ?? '',
      days,
      origin: current?.origin ?? '',
      setupStep: current?.setupStep ?? 'getting-there',
      sourceItinerary,
      updatedAt: now,
    };
    await this.trips.put('details', details);

    return {
      itinerarySlug: savedPlan.slug,
      spots: cloned.spots.length,
      days: savedPlan.days.length,
      suggestedBookings: cloned.suggestions.length,
      sourceItinerary,
    };
  }

  private ownedPurchase(user: Actor, storySlug: string, itinerarySlug: string): ContentPurchase | undefined {
    return this.store.getPurchases().find(
      (item) =>
        item.buyerId === user.id &&
        item.storySlug === storySlug &&
        item.kind === 'itinerary' &&
        item.itemId === itinerarySlug,
    );
  }

  // ── Transport lookup ────────────────────────────────────────────────────

  lookupTransport(body: unknown) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Lookup details are required');
    }
    const input = body as Record<string, unknown>;
    const mode = input.mode === 'train' || input.mode === 'flight' ? input.mode : null;
    const pnr = typeof input.pnr === 'string' ? input.pnr.trim() : '';
    const date = typeof input.date === 'string' ? input.date.trim().slice(0, 10) : '';
    if (!mode) throw new BadRequestException('Choose train or flight');
    if (pnr.length < 5 || pnr.length > 12) throw new BadRequestException('Enter the PNR');
    if (!this.lookup.enabled()) {
      return { available: false, simulated: false, leg: null };
    }
    const leg = this.lookup.lookup({ mode, pnr, date });
    return { available: Boolean(leg), simulated: true, leg };
  }

  // ── Invites ─────────────────────────────────────────────────────────────

  async createInvite(user: Actor, slug: string, body: unknown) {
    const { story } = this.requireOwner(user, slug);
    if (!this.access.isPersonalTrip(story)) {
      throw new BadRequestException('Only personal trips can be shared');
    }
    this.assertRoom(slug);
    const draft = parseInvite(body);
    const row: TripInvite = {
      id: randomUUID(),
      storySlug: slug,
      token: randomBytes(18).toString('base64url'),
      role: draft.role,
      createdBy: user.id,
      expiresAt: new Date(Date.now() + inviteDays * 24 * 60 * 60 * 1000).toISOString(),
      acceptedBy: '',
      acceptedAt: '',
      createdAt: new Date().toISOString(),
    };
    await this.trips.put('invites', row);
    return this.inviteView(row, story.title);
  }

  pendingInvites(slug: string) {
    const now = Date.now();
    return this.trips
      .invites(slug)
      .filter((item) => !item.acceptedBy && Date.parse(item.expiresAt) > now)
      .map((item) => this.inviteView(item, ''));
  }

  /** What a friend can see before they have the app or an account. */
  publicCard(token: string) {
    const invite = this.requireInvite(token);
    const story = this.storyOf(invite.storySlug);
    return {
      title: story?.title ?? 'Trip',
      destination: story?.destination.name ?? '',
      role: invite.role,
      expired: Boolean(invite.acceptedBy) || Date.parse(invite.expiresAt) <= Date.now(),
      full: this.trips.members(invite.storySlug).length >= maxTripInvitees,
      url: this.tripInviteUrl(invite.token),
      appUrl: `travelhues://open/trip-invite/${invite.token}`,
    };
  }

  previewInvite(user: Actor, token: string) {
    const invite = this.requireInvite(token);
    const story = this.storyOf(invite.storySlug);
    const expired = Boolean(invite.acceptedBy) || Date.parse(invite.expiresAt) <= Date.now();
    const full = this.trips.members(invite.storySlug).length >= maxTripInvitees;
    return {
      token: invite.token,
      role: invite.role,
      title: story?.title ?? 'Trip',
      destination: story?.destination.name ?? '',
      expired,
      full,
      alreadyMember: Boolean(story && this.access.roleFor(story, user)),
    };
  }

  async acceptInvite(user: Actor, token: string) {
    const invite = this.requireInvite(token);
    if (invite.acceptedBy) throw new ConflictException('That invite has already been used');
    if (Date.parse(invite.expiresAt) <= Date.now()) throw new BadRequestException('That invite has expired');
    const story = this.storyOf(invite.storySlug);
    if (!story) throw new NotFoundException('That trip was not found');
    const profile = this.store.getProfiles().find((item) => item.id === user.id);
    if (!profile || profile.role !== 'traveler' || profile.deletedAt || profile.disabled) {
      throw new ForbiddenException('Travelers can join a trip');
    }
    if (this.access.roleFor(story, user)) throw new ConflictException('You are already on this trip');
    await this.trips.put(
      'members',
      {
        storySlug: invite.storySlug,
        userId: user.id,
        role: invite.role,
        addedBy: invite.createdBy,
        createdAt: new Date().toISOString(),
      },
      () => {
        if (this.trips.members(invite.storySlug).length >= maxTripInvitees) {
          throw new ConflictException(`A trip can have the owner plus ${maxTripInvitees} friends`);
        }
      },
    );
    await this.trips.put('invites', {
      ...invite,
      acceptedBy: user.id,
      acceptedAt: new Date().toISOString(),
    });
    await this.system(invite.storySlug, user.id, `${profile.displayName || user.username} joined the trip`);
    return { slug: invite.storySlug, role: invite.role };
  }

  private tripInviteUrl(token: string) {
    const base = this.store.getSettings().app.publicUrl.replace(/\/$/, '');
    return `${base}/trip-invite/${token}`;
  }

  private requireInvite(token: string) {
    const invite = this.trips.inviteByToken(token);
    if (!invite) throw new NotFoundException('That invite was not found');
    return invite;
  }

  private assertRoom(slug: string) {
    if (this.trips.members(slug).length >= maxTripInvitees) {
      throw new ConflictException(`A trip can have the owner plus ${maxTripInvitees} friends`);
    }
  }

  private inviteView(row: TripInvite, title: string) {
    return {
      id: row.id,
      role: row.role,
      token: row.token,
      url: this.tripInviteUrl(row.token),
      appUrl: `travelhues://open/trip-invite/${row.token}`,
      expiresAt: row.expiresAt,
      title,
    };
  }

  // ── Inbox ───────────────────────────────────────────────────────────────

  inbox(user: Actor, slug: string) {
    this.requireTrip(user, slug);
    return this.trips
      .inbox(slug)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((item) => ({
        id: item.id,
        type: item.type,
        url: item.url,
        ogTitle: item.ogTitle,
        ogImage: item.ogImage,
        note: item.note,
        addedBy: item.addedBy,
        dayRef: item.dayRef,
        createdAt: item.createdAt,
      }));
  }

  async addInbox(user: Actor, slug: string, body: unknown) {
    this.requireEditor(user, slug);
    const draft = parseInbox(body);
    const url = publicHttpUrl(draft.url);
    const preview = await readOpenGraph(url.toString());
    const row = {
      id: randomUUID(),
      storySlug: slug,
      type: inboxTypeFor(url.toString(), draft.type),
      url: url.toString(),
      ogTitle: preview.title,
      ogImage: preview.image,
      note: draft.note,
      addedBy: user.id,
      dayRef: null,
      createdAt: new Date().toISOString(),
    };
    await this.trips.put('inbox', row);
    return row;
  }

  async placeInbox(user: Actor, slug: string, id: string, body: unknown) {
    this.requireEditor(user, slug);
    const item = this.trips.inboxItem(slug, id);
    if (!item) throw new NotFoundException('That link was not found');
    const { day } = parseInboxPlace(body);
    const line = [item.ogTitle || 'Shared link', item.note, item.url].filter(Boolean).join('\n');
    await this.store.update((draft) => {
      const story = draft.stories.find((entry) => entry.slug === slug);
      if (!story) return;
      const plan = ensurePlan(story, this.trips.detail(slug)?.days ?? day + 1);
      while (plan.days.length <= day) plan.days.push({ title: `Day ${plan.days.length + 1}`, blocks: [] });
      plan.days[day].blocks.push({ kind: 'note', body: line });
    });
    const next = { ...item, dayRef: day };
    await this.trips.put('inbox', next);
    return next;
  }

  async findFromInbox(user: Actor, slug: string, id: string) {
    this.requireEditor(user, slug);
    const item = this.trips.inboxItem(slug, id);
    if (!item) throw new NotFoundException('That link was not found');
    const story = this.storyOf(slug);
    const spotId = `find-${randomUUID().slice(0, 8)}`;
    const title = (item.ogTitle || hostOf(item.url) || 'Shared place').slice(0, 80);
    await this.store.update((draft) => {
      const target = draft.stories.find((entry) => entry.slug === slug);
      if (!target) return;
      target.spots.push({
        id: spotId,
        type: 'sightseeing',
        title,
        description: [item.note, item.url].filter(Boolean).join('\n'),
        images: item.ogImage ? [item.ogImage] : [],
        lat: story?.destination.lat ?? 0,
        lng: story?.destination.lng ?? 0,
        address: '',
        avgMinutes: 0,
        avgCostThb: 0,
        tags: [],
        archived: false,
        purchaseOnly: false,
        priceInr: 99,
      });
    });
    return { spotId, title };
  }

  async removeInbox(user: Actor, slug: string, id: string) {
    this.requireEditor(user, slug);
    const item = this.trips.inboxItem(slug, id);
    if (!item) throw new NotFoundException('That link was not found');
    await this.trips.remove('inbox', (row) => row.id === id);
  }

  // ── Chat ────────────────────────────────────────────────────────────────

  messages(user: Actor, slug: string, after = '') {
    this.requireTrip(user, slug);
    return this.trips
      .messages(slug)
      .filter((item) => !after || item.createdAt > after)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(-200)
      .map((item) => this.messageView(item));
  }

  async postMessage(user: Actor, slug: string, body: unknown) {
    this.requireTrip(user, slug);
    const draft = parseMessage(body);
    if (draft.attachmentId) {
      const file = this.trips.attachment(draft.attachmentId);
      if (!file || file.storySlug !== slug) {
        throw new BadRequestException('That file is not on this trip');
      }
    }
    const row: TripMessage = {
      id: randomUUID(),
      storySlug: slug,
      senderId: user.id,
      kind: draft.kind,
      body: draft.body,
      attachmentId: draft.attachmentId,
      createdAt: new Date().toISOString(),
    };
    await this.trips.put('messages', row);
    return this.messageView(row);
  }

  async system(slug: string, senderId: string, body: string) {
    const row: TripMessage = {
      id: randomUUID(),
      storySlug: slug,
      senderId,
      kind: 'system',
      body,
      attachmentId: '',
      createdAt: new Date().toISOString(),
    };
    await this.trips.put('messages', row);
  }

  private messageView(row: TripMessage) {
    const profile = this.store.getProfiles().find((item) => item.id === row.senderId);
    return {
      id: row.id,
      senderId: row.senderId,
      displayName: profile?.displayName || '',
      kind: row.kind,
      body: row.body,
      attachmentId: row.attachmentId,
      createdAt: row.createdAt,
    };
  }

  // ── Push registration ───────────────────────────────────────────────────

  async registerDevice(user: Actor, body: unknown) {
    const draft = parseDevice(body);
    const now = new Date().toISOString();
    const existing = this.trips.deviceByToken(user.id, draft.token);
    const row = {
      id: existing?.id ?? randomUUID(),
      userId: user.id,
      token: draft.token,
      platform: draft.platform,
      provider: draft.provider,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await this.trips.put('devices', row);
    return { id: row.id, platform: row.platform, provider: row.provider };
  }

  private storyOf(slug: string) {
    return this.store.getStories().find((item) => item.slug === slug && !item.deletedAt);
  }
}

function shift(day: string, extra: number) {
  if (!day) return '';
  const parsed = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  parsed.setUTCDate(parsed.getUTCDate() + extra);
  return parsed.toISOString().slice(0, 10);
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function ensurePlan(story: Story, days: number): Itinerary {
  const current = story.itineraries.find((item) => !item.archived && !item.deletedAt);
  if (current) return current;
  const plan: Itinerary = {
    slug: `trip-plan-${randomUUID().slice(0, 6)}`,
    title: 'Trip plan',
    summary: story.summary || 'Days for this trip',
    coverUrl: story.coverUrl,
    days: Array.from({ length: Math.max(1, days) }, (_, index) => ({
      title: `Day ${index + 1}`,
      blocks: [] as Block[],
    })) as Day[],
    reservations: [],
    purchaseOnly: false,
    priceInr: 99,
  };
  story.itineraries.push(plan);
  return plan;
}
