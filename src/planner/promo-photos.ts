import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanPhoto } from '../http/clean-photo.js';
import { saveFile } from '../http/sealed-files.js';
import { decodeUpload, mediaDir, signFile } from '../http/uploads.js';

const maxBytes = 4_000_000;

/**
 * Photos of promo items, public under `/media/`. The name says whose a photo
 * is, so nobody can put another person's file on an item and have it deleted
 * with the item.
 */
@Injectable()
export class PromoPhotos {
  async save(creatorId: string, dataUrl: unknown) {
    const upload = decodeUpload(dataUrl);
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

  /** A file left behind is not worth failing for. */
  async forget(creatorId: string, paths: string[]) {
    const own = paths.filter((path) => this.mine(creatorId, path));
    await Promise.all(own.map((path) => rm(join(mediaDir(), path.slice('/media/'.length)), { force: true }).catch(() => undefined)));
  }

  private mark(creatorId: string, start: string) {
    return signFile(`promo:${creatorId}:${start}`, 0).slice(0, 8);
  }
}
