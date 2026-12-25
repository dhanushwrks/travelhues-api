import { timingSafeEqual } from 'node:crypto';
import { storeName } from '../commerce/kits.service.js';
import { signFile } from '../http/uploads.js';

/** A creator's own booking link, as travellers get it: never the raw address, so taps are counted. */
export type CreatorLink = { store: string; by: string; open: string };

const mark = (templateId: string, url: string) => signFile(`creator-link:${templateId}:${url}`, 0).slice(0, 32);

export function creatorLink(templateId: string, url: string | undefined, by: string): CreatorLink | null {
  if (!url || !URL.canParse(url)) return null;
  return { store: storeName(new URL(url)), by, open: `/r/creator-links/${templateId}?${new URLSearchParams({ to: url, sig: mark(templateId, url) })}` };
}

/** Only links we handed out ourselves, or anybody could send people anywhere in our name. */
export function creatorLinkOk(templateId: string, to: unknown, sig: unknown): to is string {
  if (typeof to !== 'string' || typeof sig !== 'string') return false;
  const wanted = Buffer.from(mark(templateId, to));
  const given = Buffer.from(sig);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
