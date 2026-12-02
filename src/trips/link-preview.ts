import { BadRequestException } from '@nestjs/common';
import type { InboxType } from './trips.types.js';

const privateHost = /^(localhost|0\.0\.0\.0|metadata\.google\.internal)$/i;

/** A public http(s) link. Blocks loopback and private networks. */
export function publicHttpUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('That link is not valid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BadRequestException('That link is not valid');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (privateHost.test(host) || host.endsWith('.local') || host.endsWith('.internal') || isPrivateIp(host)) {
    throw new BadRequestException('That link cannot be saved');
  }
  return url;
}

export function inboxTypeFor(url: string, requested: InboxType | ''): InboxType {
  if (requested) return requested;
  if (/instagram\.com\/(reel|reels)\//i.test(url)) return 'reel';
  if (/instagram\.com\/(p|tv)\//i.test(url)) return 'post';
  return 'link';
}

/** Title and image from Open Graph tags. Empty when the page cannot be read. */
export async function readOpenGraph(url: string): Promise<{ title: string; image: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'TravelHuesBot/1.0', accept: 'text/html' },
    });
    if (!response.ok) return { title: '', image: '' };
    const html = (await response.text()).slice(0, 200_000);
    return {
      title: meta(html, 'og:title') || tag(html, 'title'),
      image: meta(html, 'og:image'),
    };
  } catch {
    return { title: '', image: '' };
  } finally {
    clearTimeout(timer);
  }
}

function meta(html: string, property: string) {
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`,
    'i',
  );
  const match = pattern.exec(html);
  return decode(match?.[1] || match?.[2] || '').slice(0, 200);
}

function tag(html: string, name: string) {
  const match = new RegExp(`<${name}[^>]*>([^<]{1,200})</${name}>`, 'i').exec(html);
  return decode(match?.[1] ?? '').trim();
}

function decode(value: string) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function isPrivateIp(host: string) {
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) {
    return host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80');
  }
  const parts = ipv4.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return true;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}
