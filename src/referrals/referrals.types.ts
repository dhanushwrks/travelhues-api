export const referralPlatforms = ['instagram', 'youtube', 'tiktok', 'x', 'facebook', 'website'] as const;
export type ReferralPlatform = (typeof referralPlatforms)[number];

/** What an admin sets. Applying and joining are read from the waitlist and the profiles. */
export const referralStatuses = ['new', 'contacted', 'declined'] as const;
export type ReferralStatus = (typeof referralStatuses)[number];

export type CreatorReferral = {
  id: string;
  userId: string;
  name: string;
  platform: ReferralPlatform;
  url: string;
  /** The link without what differs between copies of it. */
  linkKey: string;
  note: string;
  status: ReferralStatus;
  createdAt: string;
  updatedAt: string;
};
