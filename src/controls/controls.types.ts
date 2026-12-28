export const contentKinds = ['trips', 'groups', 'products'] as const;
export type ContentKind = (typeof contentKinds)[number];

/** Why something is off, and since when. The creator or traveller is shown the reason. */
export type Mark = { reason: string; at: string };

export type AiLimits = { memberAsks: number; guestAsks: number; memberGuides: number; guestGuides: number; paused: boolean };

export type HistoryLine = { at: string; text: string };

/** What we know of a creator's account elsewhere. `connected`: they signed in there, so it is theirs. `likes`: on a usual post. */
export type Channel = { platform: 'instagram' | 'youtube'; handle: string; name: string; followers: number | null; posts: number | null; likes: number | null; connected: boolean; at: string };

/** A creator who made an account from an invite. Nothing of theirs is public until it is approved. */
export type Application = {
  status: 'pending' | 'approved' | 'declined';
  at: string;
  decidedAt: string | null;
  /** Why not. The creator reads it. */
  reason: string;
  /** False when the address was typed and never proven. */
  emailChecked: boolean;
  offers: string[];
  channels: Channel[];
};

export type Controls = {
  /** By account id. Creators from before this have none, and count as approved. */
  applications: Record<string, Application>;
  /** Slugs of the trips people made before they became creators. */
  privateTrips: string[];
  /** By account id. `wasDisabled`: they had switched the account off themselves. */
  suspended: Record<string, Mark & { wasDisabled: boolean }>;
  /** By kind, then id. */
  takenDown: Record<ContentKind, Record<string, Mark>>;
  /** Trip ids shown first, in this order. */
  featured: string[];
  /** Creators' trips picked for app.travelhues.in: a trip id, or `story/itinerary`. */
  website: string[];
  /** Rupees a day for Budget, Comfort, Luxury, by country. Only the changed ones. */
  costs: Record<string, [number, number, number]>;
  /** null: the server's own settings. */
  ai: AiLimits | null;
  /** Newest first. */
  history: HistoryLine[];
};
