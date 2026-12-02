import { BadRequestException } from '@nestjs/common';
import type { HueAd, HueAdStatus } from './hue-ads.types.js';

const statuses: HueAdStatus[] = ['draft', 'published', 'archived'];

export function parseHueAdBody(body: unknown, partial: boolean): Partial<HueAd> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Ad details are required');
  }
  const record = body as Record<string, unknown>;
  const patch: Partial<HueAd> = {};

  if (!partial || 'partnerName' in record) {
    patch.partnerName = requiredText(record.partnerName, 'Partner name', 80);
  }
  if (!partial || 'headline' in record) {
    patch.headline = requiredText(record.headline, 'Headline', 120);
  }
  if (!partial || 'category' in record) {
    patch.category = optionalText(record.category, 'Category', 40) || 'Partner';
  }
  if (!partial || 'body' in record) {
    patch.body = optionalText(record.body, 'Body', 240);
  }
  if (!partial || 'ctaLabel' in record) {
    patch.ctaLabel = optionalText(record.ctaLabel, 'Button label', 30) || 'Learn more';
  }
  if (!partial || 'ctaUrl' in record) {
    patch.ctaUrl = linkOrPath(record.ctaUrl, 'Button link');
  }
  if (!partial || 'partnerAvatarUrl' in record) {
    patch.partnerAvatarUrl = optionalUrl(record.partnerAvatarUrl, 'Partner avatar');
  }
  if (!partial || 'imageUrl' in record) {
    patch.imageUrl = optionalUrl(record.imageUrl, 'Image');
  }
  if (!partial || 'videoUrl' in record) {
    patch.videoUrl = optionalUrl(record.videoUrl, 'Video');
  }
  if (!partial || 'status' in record) {
    const status = record.status ?? 'draft';
    if (typeof status !== 'string' || !statuses.includes(status as HueAdStatus)) {
      throw new BadRequestException('Status must be draft, published, or archived');
    }
    patch.status = status as HueAdStatus;
  }
  if (!partial || 'priority' in record) {
    const priority = record.priority ?? 0;
    if (typeof priority !== 'number' || !Number.isInteger(priority)) {
      throw new BadRequestException('Priority must be a whole number');
    }
    patch.priority = priority;
  }
  return patch;
}

/** A published ad needs a creative to show. */
export function assertHueAdPublishable(ad: Pick<HueAd, 'imageUrl' | 'videoUrl' | 'status'>) {
  if (ad.status === 'published' && !ad.imageUrl && !ad.videoUrl) {
    throw new BadRequestException('Add an image or a video before publishing an ad');
  }
}

function requiredText(value: unknown, label: string, max: number) {
  const text = optionalText(value, label, max);
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function optionalText(value: unknown, label: string, max: number) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw new BadRequestException(`${label} must be text`);
  const text = value.trim();
  if (text.length > max) throw new BadRequestException(`${label} must be ${max} characters or fewer`);
  return text;
}

function optionalUrl(value: unknown, label: string) {
  const text = optionalText(value, label, 2000);
  if (!text) return '';
  if (text.startsWith('/')) return text;
  return assertWebUrl(text, label);
}

function linkOrPath(value: unknown, label: string) {
  const text = requiredText(value, label, 2000);
  if (text.startsWith('/')) return text;
  return assertWebUrl(/^https?:\/\//i.test(text) ? text : `https://${text}`, label);
}

function assertWebUrl(text: string, label: string) {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new BadRequestException(`${label} must be a full web address`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new BadRequestException(`${label} must be http or https`);
  }
  return url.toString();
}
