import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { obj, text } from '../commerce/commerce.parse.js';
import { ContentService } from '../content/content.service.js';
import type { Itinerary, Story } from '../content/content.types.js';
import { ControlsService } from '../controls/controls.service.js';
import { areaNamed } from '../planner/planner.areas.js';
import { PlannerService } from '../planner/planner.service.js';
import type { TripTemplate } from '../planner/planner.types.js';
import { StoreService } from '../store/store.service.js';

type Candidate = { id: string; title: string; by: string; note: string; from: 'app' | 'story'; problem: string };

const daysText = (count: number) => (count === 1 ? '1 day' : `${count} days`);

/**
 * Creators' trips on app.travelhues.in. The website always shows the trips
 * Travelhues wrote, which live in its own code. A creator's trip shows only
 * after an admin picks it, and only while it is public, free and complete.
 */
@Injectable()
export class WebsiteService {
  constructor(
    private readonly content: ContentService,
    private readonly planner: PlannerService,
    private readonly store: StoreService,
    private readonly controls: ControlsService,
  ) {}

  /** What the website reads. */
  trips() {
    const picked = new Set(this.controls.all.website);
    const shows = (id: string, problem: string) => picked.has(id) && !problem;
    const profiles = new Map(this.store.getProfiles().map((row) => [row.id, row]));
    return {
      stories: this.content
        .getStories()
        .map((story) => ({ ...story, itineraries: story.itineraries.filter((item) => shows(storyId(story, item), storyProblem(story, item))) }))
        .filter((story) => story.itineraries.length > 0),
      trips: this.creatorTrips()
        .filter((row) => shows(row.id, tripProblem(row)))
        .flatMap((row) => {
          const creator = profiles.get(row.creatorId ?? '');
          if (!creator) return [];
          return [
            {
              slug: row.slug,
              title: row.title,
              country: row.country,
              cover: /^https?:/.test(row.cover) ? row.cover : '',
              mood: row.mood,
              who: row.who,
              stops: row.stops.map(({ place, nights }) => ({ place, nights })),
              places: placesOf(row).map((name) => {
                const { lat, lng } = areaNamed(name, row.country)!;
                return { name, lat, lng };
              }),
              days: row.dayPlan.map(({ title, sub, place, stay, items }) => ({ title, sub, place, stay, items: items.map(({ name, sub: note, kind }) => ({ name, sub: note, kind })) })),
              creator: { username: creator.username, displayName: creator.displayName, bio: creator.bio, avatarUrl: creator.avatarUrl },
            },
          ];
        }),
    };
  }

  /** What an admin can pick from. A trip that cannot show says why. Picking one does not move it in the list. */
  choices() {
    const picked = this.controls.all.website;
    return this.candidates()
      .map((row) => ({ ...row, on: picked.includes(row.id) }))
      .sort((a, b) => Number(!!a.problem) - Number(!!b.problem) || a.title.localeCompare(b.title));
  }

  /** `{id, on}` */
  async choose(body: unknown) {
    const record = obj(body);
    const id = text(record.id, 'Trip', 300, { required: true });
    const { on } = record;
    if (typeof on !== 'boolean') throw new BadRequestException('Say whether to show it');
    const row = this.candidates().find((item) => item.id === id);
    if (!row) throw new NotFoundException('That trip was not found');
    if (on && row.problem) throw new BadRequestException(row.problem);
    if (on !== this.controls.all.website.includes(id)) {
      await this.controls.change(`${on ? 'Put' : 'Took'} "${row.title}" by @${row.by} ${on ? 'on' : 'off'} the website`, (draft) => {
        draft.website = [...draft.website.filter((item) => item !== id), ...(on ? [id] : [])];
      });
    }
    return this.choices();
  }

  private creatorTrips() {
    return this.planner.liveTemplates().filter((row) => !!row.creatorId);
  }

  private candidates(): Candidate[] {
    const names = new Map(this.store.getProfiles().map((row) => [row.id, row.username]));
    return [
      ...this.creatorTrips().map((row) => ({
        id: row.id,
        title: row.title,
        by: names.get(row.creatorId ?? '') ?? '',
        note: `${row.places.join(', ')}, ${daysText(row.dayPlan.length)}`,
        from: 'app' as const,
        problem: tripProblem(row),
      })),
      ...this.content.getStories().flatMap((story) =>
        story.itineraries.map((item) => ({
          id: storyId(story, item),
          title: item.title,
          by: story.creator.username,
          note: `${story.destination.name}, ${daysText(item.days.length)}`,
          from: 'story' as const,
          problem: storyProblem(story, item),
        })),
      ),
    ];
  }
}

const storyId = (story: Story, item: Itinerary) => `${story.slug}/${item.slug}`;

const placesOf = (row: TripTemplate) => [...new Set(row.dayPlan.map((day) => day.place))];

const paid = 'Only free trips can show on the website';
const short = 'It needs at least two days';

function tripProblem(row: TripTemplate) {
  if (row.pricePaise > 0) return paid;
  if (row.dayPlan.length < 2) return short;
  if (!row.dayPlan.some((day) => day.items.length > 0)) return 'It has no stops yet';
  const unknown = placesOf(row).filter((name) => !areaNamed(name, row.country));
  if (unknown.length > 0) return unknown.some((name) => !name) ? 'A day has no place' : `We have no map position for ${unknown.join(', ')}`;
  return '';
}

/** A story's trip is drawn from its spots, so each day needs one on the map. */
function storyProblem(story: Story, item: Itinerary) {
  if (item.locked || item.purchaseOnly) return paid;
  if (item.days.length < 2) return short;
  const onMap = new Set(story.spots.filter((spot) => !spot.locked && spot.lat && spot.lng).map((spot) => spot.id));
  const empty = item.days.findIndex((day) => !day.blocks.some((block) => block.kind === 'spot' && onMap.has(block.spotId)));
  return empty < 0 ? '' : `Day ${empty + 1} has no place on the map`;
}
