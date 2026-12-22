export type ReelPlatform = 'instagram' | 'youtube' | 'tiktok' | 'x';
export type SourceStatus = 'queued' | 'reading' | 'finding' | 'pinning' | 'ready' | 'failed';
export const placeCategories = ['stay', 'food', 'activity', 'sightseeing', 'shop', 'transport'] as const;
export type PlaceCategory = (typeof placeCategories)[number];

export type TranscriptLine = { text: string; offsetMs: number; durationMs: number };

/** A Google Places match for a mentioned place. */
export type PlaceMatch = {
  googlePlaceId: string;
  name: string;
  address: string;
  city: string;
  country: string;
  lat: number;
  lng: number;
  rating: number | null;
  ratingCount: number | null;
  mapsUrl: string;
  photoName: string;
  /** Who took the photo. Google asks for the name beside it. */
  photoBy?: string;
  photoByUrl?: string;
  types: string[];
};

/** One place the reel mentions, with what Google found for it. */
export type MentionedPlace = {
  key: string;
  name: string;
  category: PlaceCategory;
  area: string;
  quote: string;
  atSecond: number | null;
  tip: string;
  /** Picked automatically when the top result clearly matches; else null and the user chooses. */
  match: PlaceMatch | null;
  options: PlaceMatch[];
};

export type ReelAnalysis = {
  country: string;
  destination: string;
  summary: string;
  days: { day: number; title: string; places: MentionedPlace[] }[];
  model: string;
};

export type ReelSource = {
  id: string;
  urlKey: string;
  platform: ReelPlatform;
  url: string;
  authorHandle: string;
  caption: string;
  thumbnailUrl: string;
  durationS: number | null;
  transcript: { lang: string; lines: TranscriptLine[] } | null;
  analysis: ReelAnalysis | null;
  status: SourceStatus;
  error: string;
  attempts: number;
  /** Supadata credits, Gemini tokens and Places calls spent on this reel. */
  cost: { supadataCredits?: number; geminiTokens?: number; placesCalls?: number };
  createdAt: string;
  updatedAt: string;
};

export type SavedReel = {
  id: string;
  userId: string;
  sourceId: string;
  country: string;
  destination: string;
  status: 'processing' | 'review' | 'saved' | 'failed';
  createdAt: string;
  updatedAt: string;
};

export type SavedPlace = {
  id: string;
  userId: string;
  googlePlaceId: string;
  name: string;
  category: PlaceCategory;
  lat: number;
  lng: number;
  address: string;
  city: string;
  country: string;
  rating: number | null;
  mapsUrl: string;
  photoName: string;
  savedReelId: string | null;
  day: number | null;
  quote: string;
  tip: string;
  note: string;
  createdAt: string;
};

export type ReelsData = { sources: ReelSource[]; reels: SavedReel[]; places: SavedPlace[] };
export type ReelsKind = keyof ReelsData;
