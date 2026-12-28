import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { obj, text } from '../commerce/commerce.parse.js';
import { cleanPhoto } from '../http/clean-photo.js';
import { openFile, removeFile, saveFile } from '../http/sealed-files.js';
import { decodeUpload, fileSignatureOk } from '../http/uploads.js';
import { RateLimit } from '../maps/rate-limit.js';
import { StoreService } from '../store/store.service.js';
import { journalPage, missingJournalPage } from './journal-page.js';
import { PlannerService } from './planner.service.js';
import { AiAllowance } from './ai-allowance.js';
import { stayOfNight } from './day-base.js';
import { factsOf, hasFacts, plainLine } from './journal-writer.js';
import { TripAi } from './trip-ai.js';
import { PlannerStore } from './planner.store.js';
import type { PlanItem, TripPhoto } from './planner.types.js';
import { latestToday, visitKinds } from './trip-mode.js';
import { maxPhotos, newJournalCode, photoPath, photoUrl, removePhotos } from './trip-photos.js';

type Actor = Parameters<PlannerService['viewable']>[0];
type Days = ReturnType<PlannerService['daysOf']>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const slowDown = 'Too many requests. Try again in a minute.';

/**
 * The journal of a trip: photos by day, next to the lines and ticks of trip
 * mode. For the people who can change the trip. Others see it only through the
 * link the owner makes, and then only what is marked as shared.
 */
@Injectable()
export class TripJournalService {
  constructor(
    private readonly planner: PlannerStore,
    private readonly plans: PlannerService,
    private readonly store: StoreService,
    private readonly limit: RateLimit,
    private readonly ai: TripAi,
    private readonly allowance: AiAllowance,
  ) {}

  /**
   * Words for the days of a trip that is over and that have none yet. Nothing
   * is kept here: the app shows them, and saves each one as their own line once
   * they have read it. `memories`: what they told Niya about the trip.
   */
  async write(user: Actor, id: string, body: unknown) {
    const plan = this.plans.editable(user, id);
    if (!this.plans.over(plan)) throw new BadRequestException('Niya can write your journal once the trip is over');
    const input = obj(body ?? {}, 'Journal');
    const memories = text(input.memories, 'What you remember', 1500);
    const only = Array.isArray(input.days) ? new Set(input.days) : null;
    const days = this.plans.daysOf(plan);
    const items = this.plans.itemsOf(id);
    const visits = new Map(this.planner.filter('visits', (row) => row.planId === id).map((row) => [row.itemId, row.state]));
    const lines = new Map(this.planner.filter('dayLogs', (row) => row.planId === id && !!row.line).map((row) => [row.onDate, row.line]));
    const photos = this.photos(id);
    const open = days
      .filter((day) => !lines.has(day.date) && (!only || only.has(day.n)))
      .map((day) => factsOf({ n: day.n, label: day.label, place: day.home ? '' : day.place }, items, visits, day.last || day.overnight ? '' : nightAt(items, days, day.n), photos.filter((row) => dayOf(days, row.onDate) === day.n).map((row) => row.caption)));
    const told = open.filter((day) => hasFacts(day) || memories);
    const empty = open.filter((day) => !hasFacts(day) && !memories).map((day) => day.n);
    if (!told.length) return { source: 'none', days: [], empty };
    const plain = () => told.filter(hasFacts).map((day) => ({ n: day.n, line: plainLine(day) }));
    if (this.ai.configured()) {
      this.limit.take(`ai-journal:${user.id}`, 6, undefined, slowDown);
      await this.allowance.check(user.id);
      try {
        const written = await this.allowance.use(user.id, () => this.ai.journal({ title: plan.title, who: plan.who }, told, [...lines.values()].slice(0, 3), memories));
        return { source: 'ai', days: told.flatMap((day) => (written.has(day.n) ? [{ n: day.n, line: written.get(day.n)! }] : [])), empty };
      } catch (error) {
        this.ai.warn('Writing a journal', error);
      }
    }
    return { source: 'builtin', days: plain(), empty };
  }

  view(user: Actor, id: string) {
    const plan = this.plans.editable(user, id);
    const days = this.plans.daysOf(plan);
    const names = new Map(this.store.getProfiles().map((row) => [row.id, row.displayName.split(' ')[0]]));
    const owner = plan.ownerId === user.id;
    const link = this.link(id);
    return {
      canShare: owner,
      // Everyone on the trip may know that it is shared; the owner has the link.
      shared: !!link,
      code: owner ? (link?.code ?? '') : '',
      withLines: link?.withLines ?? true,
      photos: this.photos(id).map((row) => ({
        id: row.id,
        day: dayOf(days, row.onDate),
        caption: row.caption,
        shared: row.shared,
        url: photoUrl(row.id),
        mine: row.uploadedBy === user.id,
        by: row.uploadedBy === user.id ? 'You' : (names.get(row.uploadedBy ?? '') ?? ''),
        canRemove: owner || row.uploadedBy === user.id,
      })),
    };
  }

  async add(user: Actor, id: string, body: unknown) {
    const plan = this.plans.editable(user, id);
    if (plan.dateMode === 'flexible') throw new BadRequestException('Set the dates of your trip first');
    const input = obj(body, 'Photo');
    const day = this.plans.daysOf(plan).find((row) => row.n === input.day);
    if (!day) throw new BadRequestException('Pick a day of this trip');
    if (day.date > latestToday()) throw new BadRequestException('That day has not come yet');
    // Made on the phone, so a photo that is sent again after a lost answer is still one photo.
    const photoId = input.id === undefined ? randomUUID() : text(input.id, 'Photo', 36, { required: true }).toLowerCase();
    if (!uuid.test(photoId)) throw new BadRequestException('That photo is not valid');
    const known = this.planner.find('photos', (row) => row.id === photoId);
    if (known) {
      if (known.planId === id && known.uploadedBy === user.id) return this.view(user, id);
      throw new BadRequestException('That photo is not valid');
    }
    this.limit.take(`trip-photo:${user.id}`, 60, undefined, slowDown);
    const room = () => {
      if (this.photos(id).length >= maxPhotos) throw new BadRequestException(`A trip can keep ${maxPhotos} photos. Remove some first.`);
    };
    room();
    const caption = text(input.caption, 'Caption', 200);
    const upload = decodeUpload(input.dataUrl);
    const bytes = cleanPhoto(upload.bytes, upload.mimeType);
    const row: TripPhoto = {
      id: photoId,
      planId: id,
      onDate: day.date,
      caption,
      shared: input.shared !== false,
      mimeType: upload.mimeType,
      sizeBytes: bytes.length,
      storageName: `${photoId}.${upload.ext}`,
      uploadedBy: user.id,
      createdAt: new Date().toISOString(),
    };
    await saveFile(photoPath(row), bytes);
    try {
      await this.planner.put('photos', row, room);
    } catch (error) {
      await removeFile(photoPath(row));
      throw error;
    }
    return this.view(user, id);
  }

  /** What it says, whether others see it, and its day. */
  async change(user: Actor, id: string, photoId: string, body: unknown) {
    const plan = this.plans.editable(user, id);
    const row = this.photo(id, photoId);
    const input = obj(body, 'Photo');
    const mine = row.uploadedBy === user.id;
    if (!mine && plan.ownerId !== user.id) throw new ForbiddenException('Only the person who added it can change it');
    const next = { ...row };
    if (input.caption !== undefined) next.caption = text(input.caption, 'Caption', 200);
    if (input.shared !== undefined) {
      if (typeof input.shared !== 'boolean') throw new BadRequestException('Say whether to share it');
      // The owner can keep someone's photo off the page, not put it back on.
      if (input.shared && !row.shared && !mine) throw new ForbiddenException('Only the person who added it can share it');
      next.shared = input.shared;
    }
    if (input.day !== undefined) {
      const day = this.plans.daysOf(plan).find((item) => item.n === input.day);
      if (!day || day.date > latestToday()) throw new BadRequestException('Pick a day that has been');
      next.onDate = day.date;
    }
    await this.planner.put('photos', next);
    return this.view(user, id);
  }

  async remove(user: Actor, id: string, photoId: string) {
    const plan = this.plans.editable(user, id);
    const row = this.photo(id, photoId);
    if (row.uploadedBy !== user.id && plan.ownerId !== user.id) throw new ForbiddenException('Only the person who added it can remove it');
    await removePhotos(this.planner, (item) => item.id === photoId);
    return this.view(user, id);
  }

  /** `{on, withLines?, fresh?}`. Off, or a new link, stops the old one at once. */
  async share(user: Actor, id: string, body: unknown) {
    const plan = this.plans.editable(user, id);
    if (plan.ownerId !== user.id) throw new ForbiddenException('Only the person who made the trip can share its journal');
    const input = obj(body, 'Sharing');
    if (typeof input.on !== 'boolean') throw new BadRequestException('Say whether to share it');
    const old = this.link(id);
    if (!input.on) await this.planner.remove('journalLinks', (row) => row.planId === id);
    else {
      const keep = old && input.fresh !== true;
      await this.planner.put('journalLinks', {
        planId: id,
        code: keep ? old.code : newJournalCode(),
        withLines: typeof input.withLines === 'boolean' ? input.withLines : (old?.withLines ?? true),
        createdAt: keep ? old.createdAt : new Date().toISOString(),
      });
    }
    return this.view(user, id);
  }

  /** For the app, with a signed link. */
  async open(photoId: string, exp: string, sig: string) {
    const row = this.planner.find('photos', (item) => item.id === photoId);
    if (!row || !fileSignatureOk(`photo:${photoId}`, exp, sig)) throw new NotFoundException('That link has expired');
    return this.read(row);
  }

  page(code: string, who: string) {
    this.limit.take(`journal:${who}`, 30, undefined, slowDown);
    const link = this.shared(code);
    const plan = link && this.planner.find('plans', (row) => row.id === link.planId);
    const owner = plan && this.store.getProfiles().find((row) => row.id === plan.ownerId);
    if (!link || !plan || owner?.disabled || owner?.deletedAt) return { found: false, html: missingJournalPage() };
    const { title, dateRange, places } = this.plans.about(plan);
    const seen = new Set(this.planner.filter('visits', (row) => row.planId === plan.id && row.state === 'visited').map((row) => row.itemId));
    const lines = new Map(this.planner.filter('dayLogs', (row) => row.planId === plan.id).map((row) => [row.onDate, row.line]));
    const items = this.plans.itemsOf(plan.id).filter((row) => visitKinds.has(row.kind) && seen.has(row.id));
    const all = this.plans.daysOf(plan);
    const photos = this.photos(plan.id).filter((row) => row.shared);
    return {
      found: true,
      html: journalPage({
        title,
        dateRange,
        places,
        by: (owner?.displayName || 'A traveller').split(' ')[0],
        days: all.map((day) => ({
          label: day.label,
          place: day.home ? '' : day.place,
          line: link.withLines ? (lines.get(day.date) ?? '') : '',
          seen: items.filter((row) => row.day === day.n).map((row) => row.title),
          photos: photos.filter((row) => dayOf(all, row.onDate) === day.n).map((row) => ({ url: `/journal/${link.code}/photos/${row.id}`, caption: row.caption })),
        })),
      }),
    };
  }

  /** A picture on the shared page: gone as soon as the link or the photo is not shared any more. */
  async openShared(code: string, photoId: string, who: string) {
    this.limit.take(`journal-photo:${who}`, 600, undefined, slowDown);
    const link = this.shared(code);
    const row = link && this.planner.find('photos', (item) => item.id === photoId && item.planId === link.planId && item.shared);
    if (!row) throw new NotFoundException('That photo is not shared');
    return this.read(row);
  }

  private async read(row: TripPhoto) {
    const path = photoPath(row);
    if (!existsSync(path)) throw new NotFoundException('That photo was not found');
    return { ...(await openFile(path)), mimeType: row.mimeType };
  }

  private shared(code: string) {
    return code ? this.planner.find('journalLinks', (row) => row.code === code) : undefined;
  }

  private link(id: string) {
    return this.planner.find('journalLinks', (row) => row.planId === id);
  }

  private photo(id: string, photoId: string) {
    const row = this.planner.find('photos', (item) => item.id === photoId && item.planId === id);
    if (!row) throw new NotFoundException('That photo was not found');
    return row;
  }

  private photos(id: string) {
    return this.planner.filter('photos', (row) => row.planId === id).sort((a, b) => a.onDate.localeCompare(b.onDate) || a.createdAt.localeCompare(b.createdAt));
  }
}

const nightAt = (items: PlanItem[], days: Days, n: number) => (stayOfNight(items, days, n)?.title ?? '').replace(/, \d+ nights?$/, '');

/** The day a date is on. A trip that got shorter keeps its photos on the nearest day. */
function dayOf(days: Days, date: string) {
  return (days.findLast((day) => day.date <= date) ?? days[0])?.n ?? 1;
}
