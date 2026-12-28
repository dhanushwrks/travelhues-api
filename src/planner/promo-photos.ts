import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanPhoto } from '../http/clean-photo.js';
import { removeFile, saveFile } from '../http/sealed-files.js';
import { decodeUpload, mediaDir, signFile } from '../http/uploads.js';
import { PlannerStore } from './planner.store.js';

const maxBytes = 4_000_000;
/** A photo is sent before the form it belongs to is saved. */
const unsaved = 86_400_000;

/**
 * Photos creators put on promo items, on places of their trips and in their
 * notes, public under `/media/`. The name says whose a photo is, so nobody can
 * put another person's file on something and have it deleted with it.
 */
@Injectable()
export class PromoPhotos {
  constructor(private readonly planner: PlannerStore) {}

  async save(creatorId: string, dataUrl: unknown) {
    return this.keep(creatorId, decodeUpload(dataUrl));
  }

  /** The same for a picture the server has already, such as one from their journal. */
  async keep(creatorId: string, upload: { ext: string; mimeType: string; bytes: Buffer }) {
    if (!['jpg', 'png', 'webp'].includes(upload.ext)) throw new BadRequestException('Photos must be a JPEG, PNG or WebP');
    if (upload.bytes.length > maxBytes) throw new BadRequestException('Photos must be under 4 MB');
    const start = randomBytes(4).toString('hex');
    const name = `${start}${this.mark(creatorId, start)}.${upload.ext}`;
    // Often taken at home, and everybody sees them.
    await saveFile(join(mediaDir(), name), cleanPhoto(upload.bytes, upload.mimeType));
    return { url: `/media/${name}` };
  }

  mine(creatorId: string, path: string) {
    const [, start, mark] = /^\/media\/([a-f0-9]{8})([a-f0-9]{8})\.(?:jpg|png|webp)$/.exec(path) ?? [];
    return !!start && mark === this.mark(creatorId, start);
  }

  /** Those of `paths` that are theirs; a photo that was there already may stay. */
  check(creatorId: string, paths: string[], shown: string[] = []) {
    for (const path of paths) if (!shown.includes(path) && !this.mine(creatorId, path)) throw new BadRequestException('Add that photo again');
  }

  /** A file left behind is not worth failing for. */
  async forget(creatorId: string, paths: string[]) {
    const own = paths.filter((path) => this.mine(creatorId, path));
    await Promise.all(own.map((path) => removeFile(join(mediaDir(), path.slice('/media/'.length)))));
  }

  /**
   * Deletes the creator's photos that nothing shows any more: not a product, a
   * trip, a day being worked on, nor a trip a traveller made from theirs.
   * `all`: the creator is gone, and so is every photo.
   */
  async tidy(creatorId: string, all = false) {
    const names = await readdir(mediaDir()).catch(() => [] as string[]);
    const theirs = names.map((name) => `/media/${name}`).filter((path) => this.mine(creatorId, path));
    if (!theirs.length) return;
    const used = all ? '' : JSON.stringify([
      this.planner.filter('products', (row) => row.creatorId === creatorId).map((row) => row.photos ?? []),
      this.planner.filter('templates', (row) => row.creatorId === creatorId && row.status !== 'archived').map((row) => [row.cover, row.dayPlan, row.stops, row.notes ?? []]),
      this.planner.filter('plans', () => true).map((row) => row.cover),
      this.planner.filter('items', (row) => !!row.details?.photos?.length).map((row) => row.details.photos),
    ]);
    const loose = theirs.filter((path) => !used.includes(path));
    const old = await Promise.all(loose.map(async (path) => all || Date.now() - (await stat(join(mediaDir(), path.slice('/media/'.length))).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs > unsaved));
    await this.forget(creatorId, loose.filter((_, i) => old[i]));
  }

  private mark(creatorId: string, start: string) {
    return signFile(`promo:${creatorId}:${start}`, 0).slice(0, 8);
  }
}
