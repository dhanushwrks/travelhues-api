export const contentKinds = ['trips', 'groups', 'products'] as const;
export type ContentKind = (typeof contentKinds)[number];

/** Why something is off, and since when. The creator or traveller is shown the reason. */
export type Mark = { reason: string; at: string };

export type AiLimits = { memberAsks: number; guestAsks: number; memberGuides: number; guestGuides: number; paused: boolean };

export type HistoryLine = { at: string; text: string };

export type Controls = {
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
