import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.user.js';
import { AdminService } from '../admin/admin.service.js';
import { StoreService } from '../store/store.service.js';
import { publicHttpUrl } from '../trips/link-preview.js';
import { CommerceStore } from './commerce.store.js';
import { obj, oneOf, text } from './commerce.parse.js';
import { planStoryFromDraft, slugify } from './draft-story.js';
import type { ExtractionJob } from './commerce.types.js';

const reelHosts = /(^|\.)(instagram\.com|youtube\.com|youtu\.be)$/i;
const STALE_RUNNING_MS = 15 * 60 * 1000;

/**
 * Reel → itinerary jobs. A creator queues links; the travelhues-extractor
 * worker claims jobs through `/internal/extractions/*` (admin token), posts
 * progress and the reel_extraction/1.1 draft back. The creator reviews and
 * edits the draft, builds the story through the existing story routes, then
 * marks the job published with the story and itinerary it became.
 */
@Injectable()
export class ExtractionsService {
  constructor(
    private readonly commerce: CommerceStore,
    private readonly store: StoreService,
    private readonly admin: AdminService,
  ) {}

  mine(user: AuthUser) {
    return this.commerce
      .filter('extractions', (row) => row.userId === user.id && row.status !== 'discarded')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => this.view(row, false));
  }

  one(user: AuthUser, id: string) {
    return this.view(this.own(user, id), true);
  }

  async create(user: AuthUser, body: unknown) {
    const record = obj(body);
    if (!Array.isArray(record.urls) || record.urls.length === 0 || record.urls.length > 5) {
      throw new BadRequestException('Add 1 to 5 reel or video links');
    }
    const urls = record.urls.map((value) => {
      const url = publicHttpUrl(text(value, 'Link', 500, { required: true }));
      if (!reelHosts.test(url.hostname)) throw new BadRequestException('Use Instagram or YouTube links');
      return url.toString();
    });
    const running = this.commerce.filter('extractions', (row) => row.userId === user.id && (row.status === 'queued' || row.status === 'running'));
    if (running.length >= 3) throw new ConflictException('Wait for your current extractions to finish');
    const options = obj(record.options ?? {}, 'Options');
    const now = new Date().toISOString();
    const job: ExtractionJob = {
      id: randomUUID(),
      userId: user.id,
      sourceUrls: urls,
      options: {
        places: options.places !== false,
        days: options.days !== false,
        tips: options.tips !== false,
        langHint: text(options.langHint, 'Language', 20) || 'auto_en_hi',
      },
      status: 'queued',
      progress: { stage: 'queued', percent: 0 },
      draft: null,
      storySlug: null,
      itinerarySlug: null,
      error: '',
      createdAt: now,
      updatedAt: now,
    };
    await this.commerce.put('extractions', job);
    return this.view(job, true);
  }

  async saveDraft(user: AuthUser, id: string, body: unknown) {
    const job = this.own(user, id);
    if (job.status !== 'needs_review') throw new BadRequestException('Only a finished extraction can be edited');
    const draft = obj(obj(body).draft, 'Draft');
    if (JSON.stringify(draft).length > 400_000) throw new BadRequestException('That draft is too large');
    const next = { ...job, draft, updatedAt: new Date().toISOString() };
    await this.commerce.put('extractions', next);
    return this.view(next, true);
  }

  async markPublished(user: AuthUser, id: string, body: unknown) {
    const job = this.own(user, id);
    if (job.status !== 'needs_review') throw new BadRequestException('Only a reviewed extraction can be published');
    const record = obj(body);
    const storySlug = text(record.storySlug, 'Story', 120, { required: true });
    const itinerarySlug = text(record.itinerarySlug, 'Itinerary', 120, { required: true });
    const story = this.store.getStories().find((item) => item.slug === storySlug);
    if (!story || (story.ownerId !== user.id && story.creator.username !== user.username)) {
      throw new NotFoundException('That story was not found');
    }
    if (!story.itineraries.some((item) => item.slug === itinerarySlug)) throw new NotFoundException('That itinerary was not found');
    const next = { ...job, status: 'published' as const, storySlug, itinerarySlug, updatedAt: new Date().toISOString() };
    await this.commerce.put('extractions', next);
    return this.view(next, true);
  }

  /**
   * Builds a new story, its spots and one itinerary from a reviewed draft,
   * then marks the job published. Body: `{title?, slug?, placeIds?}`;
   * `placeIds` keeps only those draft places.
   */
  async buildStory(user: AuthUser, id: string, body: unknown) {
    const job = this.own(user, id);
    if (job.status !== 'needs_review' || !job.draft) throw new BadRequestException('Only a reviewed extraction can be published');
    const record = obj(body ?? {});
    const title = text(record.title, 'Title', 120);
    const keepPlaceIds = Array.isArray(record.placeIds) ? record.placeIds.filter((item): item is string => typeof item === 'string') : undefined;
    const taken = new Set(this.store.getStories().map((story) => story.slug));
    const base = slugify(text(record.slug, 'Slug', 80) || title || String((job.draft as Record<string, unknown>).title ?? '') || 'my-trip', 'my-trip');
    let storySlug = base;
    for (let n = 2; taken.has(storySlug); n++) storySlug = `${base}-${n}`;

    const plan = planStoryFromDraft(job.draft, { storySlug, title, keepPlaceIds, catalog: this.store.getCatalog() });
    await this.admin.createStoryForCreator(user, plan.story);
    try {
      for (const spot of plan.spots) await this.admin.createSpot(storySlug, spot);
      await this.admin.createItinerary(storySlug, plan.itinerary);
    } catch (error) {
      await this.admin.deleteStory(storySlug);
      throw error;
    }
    const next = { ...job, status: 'published' as const, storySlug, itinerarySlug: plan.itinerary.slug, updatedAt: new Date().toISOString() };
    await this.commerce.put('extractions', next);
    return this.view(next, true);
  }

  async discard(user: AuthUser, id: string) {
    const job = this.own(user, id);
    await this.commerce.put('extractions', { ...job, status: 'discarded', updatedAt: new Date().toISOString() });
  }

  // ---- worker ----------------------------------------------------------------------

  /** Claims the oldest queued job (or one stuck running too long). */
  async claim() {
    const now = Date.now();
    const job = this.commerce
      .filter(
        'extractions',
        (row) => row.status === 'queued' || (row.status === 'running' && now - Date.parse(row.updatedAt) > STALE_RUNNING_MS),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!job) return null;
    const next = { ...job, status: 'running' as const, progress: { stage: 'downloading', percent: 5 }, updatedAt: new Date().toISOString() };
    await this.commerce.put('extractions', next, () => {
      const current = this.commerce.find('extractions', (row) => row.id === job.id);
      if (current?.updatedAt !== job.updatedAt) throw new ConflictException('Job was claimed by another worker');
    });
    return next;
  }

  async report(id: string, body: unknown) {
    const job = this.commerce.find('extractions', (row) => row.id === id);
    if (!job) throw new NotFoundException('That job was not found');
    if (job.status !== 'running') throw new ConflictException('That job is not running');
    const record = obj(body);
    const status = oneOf(record.status ?? 'running', ['running', 'needs_review', 'failed'] as const, 'Status');
    const next: ExtractionJob = { ...job, status, updatedAt: new Date().toISOString() };
    if (record.progress) next.progress = obj(record.progress, 'Progress');
    if (status === 'needs_review') {
      next.draft = obj(record.draft, 'Draft');
      next.progress = { stage: 'done', percent: 100 };
    }
    if (status === 'failed') next.error = text(record.error, 'Error', 500) || 'Extraction failed';
    await this.commerce.put('extractions', next);
    return { ok: true };
  }

  drafts(userId: string) {
    return this.commerce.filter('extractions', (row) => row.userId === userId && row.status === 'needs_review').map((row) => this.view(row, false));
  }

  private own(user: AuthUser, id: string) {
    const job = this.commerce.find('extractions', (row) => row.id === id && row.userId === user.id && row.status !== 'discarded');
    if (!job) throw new NotFoundException('That extraction was not found');
    return job;
  }

  private view(job: ExtractionJob, withDraft: boolean) {
    const { userId: _userId, draft, ...rest } = job;
    return { ...rest, hasDraft: Boolean(draft), ...(withDraft ? { draft } : {}) };
  }
}
