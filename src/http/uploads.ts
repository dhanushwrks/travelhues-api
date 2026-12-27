import { BadRequestException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { dirname, join } from 'node:path';
import type { IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';

/** Tickets, vouchers and confirmations: PDFs and pictures up to 8 MB. */
export const maxUploadBytes = 8_000_000;

export const uploadTypes: Record<string, { ext: string; matches: (bytes: Buffer) => boolean }> = {
  'application/pdf': { ext: 'pdf', matches: (b) => b.subarray(0, 4).toString('latin1') === '%PDF' },
  'image/jpeg': { ext: 'jpg', matches: (b) => b[0] === 0xff && b[1] === 0xd8 },
  'image/png': { ext: 'png', matches: (b) => b.subarray(1, 4).toString('latin1') === 'PNG' },
  'image/webp': {
    ext: 'webp',
    matches: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  'image/heic': { ext: 'heic', matches: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
};
uploadTypes['image/heif'] = { ...uploadTypes['image/heic'], ext: 'heif' };

/** Reads a `data:` URL, checking the type against the file's own bytes. */
export function decodeUpload(dataUrl: unknown) {
  const matched = /^data:([a-z0-9.+/-]+);base64,([a-z0-9+/=\s]+)$/i.exec(typeof dataUrl === 'string' ? dataUrl : '');
  if (!matched) throw new BadRequestException('Attach a PDF or a picture');
  const bytes = Buffer.from(matched[2], 'base64');
  if (bytes.length > maxUploadBytes) throw new BadRequestException('Files must be under 8 MB');
  return checkUpload(matched[1], bytes);
}

function checkUpload(type: string, bytes: Buffer) {
  const mimeType = type.toLowerCase();
  const kind = Object.hasOwn(uploadTypes, mimeType) ? uploadTypes[mimeType] : undefined;
  if (!kind) throw new BadRequestException('Files must be a PDF, JPEG, PNG, WebP, or HEIC');
  if (bytes.length === 0) throw new BadRequestException('That file is empty');
  if (!kind.matches(bytes)) throw new BadRequestException('That file does not look like a real ' + kind.ext.toUpperCase());
  return { mimeType, ext: kind.ext, bytes };
}

/** Reads an upload that is the body of the request itself, and stops at `max` bytes. */
export async function readUpload(request: Readable & { headers: IncomingHttpHeaders }, max: number) {
  const tooBig = () => new BadRequestException(`Files can be up to ${Math.floor(max / 1024 / 1024)} MB`);
  // Said before the bytes arrive, while the phone is still listening.
  if (Number(request.headers['content-length'] ?? 0) > max) throw tooBig();
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request) {
    size += (part as Buffer).length;
    if (size > max) throw tooBig();
    parts.push(part as Buffer);
  }
  return checkUpload((request.headers['content-type'] ?? '').split(';')[0].trim(), Buffer.concat(parts));
}

export function cleanFileName(name: string, ext: string) {
  const safe = [...name].map((char) => (char === '/' || char === '\\' || char === '"' || char < ' ' ? '_' : char));
  const base = safe.join('').replace(/^\.+/, '').trim().slice(0, 200);
  return base || `attachment.${ext}`;
}

/** Folder for uploaded trip files; keep it on persistent disk (`TRIP_FILES_DIR`). */
export function filesDir() {
  return process.env.TRIP_FILES_DIR ?? join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'trip-files');
}

const fallbackSecret = createHmac('sha256', String(process.pid)).update(String(Date.now())).digest('hex');

function fileSecret() {
  return process.env.TRIP_FILE_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.ADMIN_TOKEN || fallbackSecret;
}

export function signFile(id: string, expires: number) {
  return createHmac('sha256', fileSecret()).update(`${id}.${expires}`).digest('hex');
}

export function fileSignatureOk(id: string, exp: string, sig: string) {
  const expires = Number(exp);
  if (!Number.isFinite(expires) || expires < Date.now() / 1000) return false;
  const given = Buffer.from(sig ?? '', 'utf8');
  const wanted = Buffer.from(signFile(id, expires), 'utf8');
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/** Public pictures and videos, served under `/media/`. */
export function mediaDir() {
  return process.env.MEDIA_DIR ?? join(process.cwd(), 'data', 'media');
}

/** Names of our own uploads (`/media/<name>`) mentioned anywhere in the value. */
export function mediaNames(value: unknown) {
  return new Set([...(JSON.stringify(value) ?? '').matchAll(/\/media\/([a-f0-9]{16}\.[a-z0-9]{3,4})/g)].map((match) => match[1]));
}

export const mediaTypes: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
