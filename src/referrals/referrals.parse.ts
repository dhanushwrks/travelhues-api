import { BadRequestException } from '@nestjs/common';
import { referralPlatforms, referralStatuses, type ReferralPlatform, type ReferralStatus } from './referrals.types.js';

const hosts: Record<Exclude<ReferralPlatform, 'website'>, { base: string; hosts: string[]; label: string }> = {
  instagram: { base: 'https://www.instagram.com/', hosts: ['instagram.com'], label: 'Instagram' },
  youtube: { base: 'https://www.youtube.com/@', hosts: ['youtube.com'], label: 'YouTube' },
  tiktok: { base: 'https://www.tiktok.com/@', hosts: ['tiktok.com'], label: 'TikTok' },
  x: { base: 'https://x.com/', hosts: ['x.com', 'twitter.com'], label: 'X' },
  facebook: { base: 'https://www.facebook.com/', hosts: ['facebook.com', 'fb.com'], label: 'Facebook' },
};

const bareHost = (host: string) => host.toLowerCase().replace(/^(www|m|mobile)\./, '');

/** "https://www.Instagram.com/Mina.Travels/?hl=en" and "instagram.com/mina.travels" are the same creator. */
export function linkKey(url: string) {
  try {
    const parsed = new URL(url);
    const host = bareHost(parsed.hostname).replace(/^twitter\.com$/, 'x.com').replace(/^fb\.com$/, 'facebook.com');
    const parts = parsed.pathname.split('/').filter(Boolean).map((part) => part.toLowerCase().replace(/^@/, ''));
    // youtube.com/c/name, /channel/id and /user/name need both parts.
    const keep = host === 'youtube.com' && ['c', 'channel', 'user'].includes(parts[0] ?? '') ? 2 : 1;
    return [host, ...parts.slice(0, keep)].join('/');
  } catch {
    return '';
  }
}

const words = (value: unknown, label: string, max: number, required = false) => {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (required && !text) throw new BadRequestException(`${label} is required`);
  if (text.length > max) throw new BadRequestException(`${label} is too long`);
  return text;
};

/** A handle or a pasted profile link becomes one tidy address. */
export function profileLink(platform: ReferralPlatform, typed: string) {
  const site = platform === 'website' ? null : hosts[platform];
  const handle = typed.replace(/^@/, '');
  if (site && /^[A-Za-z0-9._-]{2,60}$/.test(handle) && !site.hosts.some((host) => bareHost(handle) === host)) return site.base + handle;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw new BadRequestException(site ? `Add their ${site.label} name or link` : 'Add the address of their website');
  }
  const host = bareHost(url.hostname);
  if (!/\.[a-z]{2,}$/.test(host) || url.username || url.password) throw new BadRequestException('That link does not look right');
  if (site && !site.hosts.includes(host)) throw new BadRequestException(`That is not an ${site.label} link`.replace('an YouTube', 'a YouTube').replace('an TikTok', 'a TikTok').replace('an Facebook', 'a Facebook'));
  if (site && url.pathname.replace(/\//g, '') === '') throw new BadRequestException(`Add their ${site.label} name to the link`);
  url.protocol = 'https:';
  url.search = '';
  url.hash = '';
  const link = url.toString();
  if (link.length > 300) throw new BadRequestException('That link is too long');
  return link;
}

export function parseReferral(body: unknown) {
  const row = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const platform = referralPlatforms.find((item) => item === row.platform);
  if (!platform) throw new BadRequestException('Choose where they post');
  const url = profileLink(platform, words(row.link, 'Their profile', 300, true));
  return { name: words(row.name, 'Their name', 80, true), platform, url, linkKey: linkKey(url), note: words(row.note, 'The note', 300) };
}

export function parseReferralStatus(body: unknown): ReferralStatus {
  const status = referralStatuses.find((item) => item === (body as { status?: unknown } | null)?.status);
  if (!status) throw new BadRequestException('Choose new, contacted or declined');
  return status;
}
