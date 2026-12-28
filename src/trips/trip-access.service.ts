import { isPrivateTrip } from '../controls/held.js';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Story } from '../content/content.types.js';
import { StoreService } from '../store/store.service.js';
import { TripsStore } from './trips.store.js';
import type { TripRole } from './trips.types.js';

type Actor = { id: string; username: string };

/**
 * Who is on a trip and in what role. Kept apart from the trip features so
 * the story editor can ask "may this person edit?" without pulling in auth.
 */
@Injectable()
export class TripAccessService {
  constructor(
    private readonly store: StoreService,
    private readonly trips: TripsStore,
  ) {}

  /** The caller's role on a story, or null if they are not on the trip. */
  roleFor(story: Story, user: Actor): TripRole | null {
    if (story.ownerId === user.id || story.creator.username === user.username) return 'owner';
    const row = this.trips.member(story.slug, user.id);
    return row && row.role !== 'owner' ? row.role : null;
  }

  /** Slugs of trips the user was invited to. */
  invitedSlugs(user: Actor) {
    return this.trips.membershipsOf(user.id).map((item) => item.storySlug);
  }

  /** Compact summary shown on the trip list. Only personal trips can be shared. */
  collabSummary(story: Story, user: Actor) {
    const role = this.roleFor(story, user);
    if (!role || !this.isPersonalTrip(story)) return undefined;
    const details = this.trips.detail(story.slug);
    return {
      role,
      members: 1 + this.trips.members(story.slug).length,
      ownerName: this.ownerProfile(story)?.displayName || story.creator.displayName,
      setupStep: details?.setupStep ?? 'done',
      startDate: details?.startDate ?? '',
      days: details?.days ?? 0,
      origin: details?.origin ?? '',
    };
  }

  requireTrip(user: Actor, slug: string) {
    const story = this.store.getStories().find((item) => item.slug === slug);
    if (!story || story.deletedAt) throw new NotFoundException('That trip was not found');
    const role = this.roleFor(story, user);
    if (!role) throw new ForbiddenException('You are not on this trip');
    return { story, role };
  }

  isPersonalTrip(story: Story) {
    return isPrivateTrip(story.slug) || this.ownerProfile(story)?.role === 'traveler';
  }

  ownerProfile(story: Story) {
    const profiles = this.store.getProfiles();
    return (
      profiles.find((item) => item.id === story.ownerId) ??
      profiles.find((item) => item.username === story.creator.username)
    );
  }

  /** Owner first, then invitees. */
  memberIds(story: Story) {
    const owner = this.ownerProfile(story)?.id ?? story.ownerId ?? '';
    return [owner, ...this.trips.members(story.slug).map((item) => item.userId)].filter(Boolean);
  }
}
