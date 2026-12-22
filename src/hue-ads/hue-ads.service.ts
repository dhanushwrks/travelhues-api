import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { isSampleLink } from '../partners/partner-links.js';
import { StoreService } from '../store/store.service.js';
import { assertHueAdPublishable, parseHueAdBody } from './hue-ads.parse.js';
import type { HueAd, PublicHueAd } from './hue-ads.types.js';

@Injectable()
export class HueAdsService {
  constructor(private readonly store: StoreService) {}

  listPublic(): PublicHueAd[] {
    return this.sorted(this.store.getHueAds().filter((ad) => ad.status === 'published' && !isSampleLink(ad.ctaUrl))).map(
      presentPublic,
    );
  }

  adminList(status?: string): HueAd[] {
    const wanted = status?.trim();
    return this.sorted(this.store.getHueAds().filter((ad) => !wanted || ad.status === wanted));
  }

  async adminCreate(body: unknown): Promise<HueAd> {
    const input = parseHueAdBody(body, false);
    const now = new Date().toISOString();
    const ad: HueAd = {
      id: randomUUID(),
      partnerName: input.partnerName!,
      partnerAvatarUrl: input.partnerAvatarUrl ?? '',
      category: input.category ?? 'Partner',
      headline: input.headline!,
      body: input.body ?? '',
      imageUrl: input.imageUrl ?? '',
      videoUrl: input.videoUrl ?? '',
      ctaLabel: input.ctaLabel ?? 'Learn more',
      ctaUrl: input.ctaUrl!,
      status: input.status ?? 'draft',
      priority: input.priority ?? 0,
      externalId: '',
      createdAt: now,
      updatedAt: now,
    };
    assertHueAdPublishable(ad);
    await this.store.upsertHueAd(ad);
    return ad;
  }

  async adminUpdate(id: string, body: unknown): Promise<HueAd> {
    const existing = this.require(id);
    const next: HueAd = {
      ...existing,
      ...parseHueAdBody(body, true),
      updatedAt: new Date().toISOString(),
    };
    assertHueAdPublishable(next);
    await this.store.upsertHueAd(next);
    return next;
  }

  /** Ads are archived rather than deleted so seeded ads are not re-created on restart. */
  async adminArchive(id: string): Promise<HueAd> {
    const next: HueAd = {
      ...this.require(id),
      status: 'archived',
      updatedAt: new Date().toISOString(),
    };
    await this.store.upsertHueAd(next);
    return next;
  }

  private require(id: string) {
    const ad = this.store.getHueAds().find((item) => item.id === id);
    if (!ad) throw new NotFoundException('That ad was not found');
    return ad;
  }

  private sorted(ads: HueAd[]) {
    return [...ads].sort(
      (left, right) =>
        right.priority - left.priority || left.createdAt.localeCompare(right.createdAt),
    );
  }
}

function presentPublic(ad: HueAd): PublicHueAd {
  return {
    id: ad.id,
    sponsor: ad.partnerName,
    partnerName: ad.partnerName,
    partnerAvatarUrl: ad.partnerAvatarUrl || undefined,
    category: ad.category,
    headline: ad.headline,
    body: ad.body || undefined,
    imageUrl: ad.imageUrl || undefined,
    videoUrl: ad.videoUrl || undefined,
    ctaLabel: ad.ctaLabel,
    ctaUrl: ad.ctaUrl,
  };
}
