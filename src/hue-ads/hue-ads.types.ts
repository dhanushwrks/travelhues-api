export type HueAdStatus = 'draft' | 'published' | 'archived';

/** Sponsored slide shown between hues videos (one after every 3 hues). */
export type HueAd = {
  id: string;
  partnerName: string;
  partnerAvatarUrl: string;
  category: string;
  headline: string;
  body: string;
  /** 9:16 poster / creative image. */
  imageUrl: string;
  /** Optional 9:16 video; `imageUrl` is then the poster. */
  videoUrl: string;
  ctaLabel: string;
  /** `https://...` link, or an in-app path such as `/login`. */
  ctaUrl: string;
  status: HueAdStatus;
  /** Higher shows first. */
  priority: number;
  /** Stable key for seeded ads so restarts do not duplicate them. */
  externalId: string;
  createdAt: string;
  updatedAt: string;
};

/** Shape consumed by travelhues-app and travelhues-mapp. */
export type PublicHueAd = {
  id: string;
  sponsor: string;
  partnerName: string;
  partnerAvatarUrl?: string;
  category: string;
  headline: string;
  body?: string;
  imageUrl?: string;
  videoUrl?: string;
  ctaLabel: string;
  ctaUrl: string;
};
