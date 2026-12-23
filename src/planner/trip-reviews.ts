import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { shownHandle } from '../controls/masking.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { StoreService } from '../store/store.service.js';
import { PlannerStore } from './planner.store.js';
import type { TripReview } from './planner.types.js';

type Actor = { id: string };

/** Reviews of creators' trips, only from travelers who made a trip from them. */
@Injectable()
export class TripReviews {
  constructor(
    private readonly planner: PlannerStore,
    private readonly store: StoreService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The average and how many, over one or more trips. No reviews: `rating` is null. */
  score(templateIds: string[]) {
    const rows = this.planner.filter('reviews', (row) => !row.hidden && templateIds.includes(row.templateId));
    const sum = rows.reduce((total, row) => total + row.rating, 0);
    return { rating: rows.length ? Math.round((sum / rows.length) * 10) / 10 : null, reviews: rows.length };
  }

  /** For each creator: live trips, and what travelers said of them. */
  creators() {
    const live = new Map<string, string[]>();
    for (const row of this.planner.filter('templates', (item) => item.status === 'live' && !!item.creatorId)) {
      live.set(row.creatorId!, [...(live.get(row.creatorId!) ?? []), row.id]);
    }
    return new Map([...live].map(([id, trips]) => [id, { trips: trips.length, ...this.score(trips) }]));
  }

  private trip(id: string) {
    const row = this.planner.find('templates', (item) => (item.id === id || item.slug === id) && item.status !== 'archived');
    if (!row?.creatorId) throw new NotFoundException('That trip was not found');
    return row;
  }

  private used(templateId: string, userId: string) {
    const plans = this.planner.filter('plans', (row) => row.templateId === templateId);
    return plans.some((plan) => plan.ownerId === userId || !!this.planner.find('members', (row) => row.planId === plan.id && row.userId === userId));
  }

  list(id: string, viewerId?: string) {
    const trip = this.trip(id);
    if (trip.status !== 'live' && trip.creatorId !== viewerId) throw new NotFoundException('That trip was not found');
    const people = new Map(this.store.getProfiles().map((row) => [row.id, row]));
    const view = (row: TripReview) => {
      const by = people.get(row.userId);
      return { id: row.id, by: by?.displayName || 'A traveler', avatarUrl: by?.avatarUrl ?? '', rating: row.rating, text: row.text, createdAt: row.createdAt };
    };
    const rows = this.planner.filter('reviews', (row) => row.templateId === trip.id && !row.hidden).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const mine = viewerId ? rows.find((row) => row.userId === viewerId) : undefined;
    return {
      ...this.score([trip.id]),
      items: rows.slice(0, 50).map(view),
      mine: mine ? view(mine) : null,
      canReview: !!viewerId && viewerId !== trip.creatorId && this.used(trip.id, viewerId),
    };
  }

  async save(user: Actor, id: string, body: unknown) {
    const trip = this.trip(id);
    const input = (body && typeof body === 'object' ? body : {}) as { rating?: unknown; text?: unknown };
    const rating = Number(input.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new BadRequestException('Pick 1 to 5 stars');
    if (input.text !== undefined && typeof input.text !== 'string') throw new BadRequestException('The review must be text');
    const text = (input.text ?? '').trim();
    if (text.length > 600) throw new BadRequestException('Keep the review under 600 characters');
    if (trip.creatorId === user.id) throw new ForbiddenException('You cannot review your own trip');
    if (!this.used(trip.id, user.id)) throw new ForbiddenException('You can review a trip once you have planned with it');
    const now = new Date().toISOString();
    const before = this.planner.find('reviews', (row) => row.templateId === trip.id && row.userId === user.id);
    await this.planner.put('reviews', { id: randomUUID(), templateId: trip.id, userId: user.id, hidden: false, createdAt: now, ...before, rating, text, updatedAt: now });
    if (!before) await this.notifications.tell(trip.creatorId!, { kind: 'review', topic: `template:${trip.id}`, actorId: user.id, title: `${this.notifications.nameOf(user.id)} reviewed ${trip.title}`, body: `${rating} of 5 stars`, go: `/creator/trips/${trip.id}` });
    return this.list(trip.id, user.id);
  }

  async remove(user: Actor, id: string) {
    const trip = this.trip(id);
    // One TravelHues took off stays off: it cannot be written again.
    await this.planner.remove('reviews', (row) => row.templateId === trip.id && row.userId === user.id && !row.hidden);
    return this.list(trip.id, user.id);
  }

  // ── TravelHues ────────────────────────────────────────────────────────────

  all() {
    const people = new Map(this.store.getProfiles().map((row) => [row.id, shownHandle(row)]));
    const trips = new Map(this.planner.filter('templates', () => true).map((row) => [row.id, row.title]));
    return this.planner
      .filter('reviews', () => true)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((row) => ({ ...row, by: people.get(row.userId) ?? '', trip: trips.get(row.templateId) ?? '' }));
  }

  async hide(id: string, body: unknown) {
    const hidden = (body as { hidden?: unknown } | null)?.hidden;
    if (typeof hidden !== 'boolean') throw new BadRequestException('hidden must be true or false');
    const row = this.planner.find('reviews', (item) => item.id === id);
    if (!row) throw new NotFoundException('That review was not found');
    await this.planner.put('reviews', { ...row, hidden });
    return this.all();
  }
}
