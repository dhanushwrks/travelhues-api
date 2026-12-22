/**
 * Trip planner and creator studio rows. Money is integer paise in rows and
 * rupees in JSON views. See supabase/migrations/20261221120000_trip_planner.sql.
 */

export const itemKinds = ['Flight', 'Train', 'Ferry', 'Stay', 'Activity', 'Food', 'Sight', 'Commute', 'Note'] as const;
export type ItemKind = (typeof itemKinds)[number];

export const bookingStates = ['none', 'to_book', 'booked', 'attached'] as const;
export type BookingState = (typeof bookingStates)[number];

export const planModes = ['creator', 'ai', 'self'] as const;
export type PlanMode = (typeof planModes)[number];

export const whos = ['Solo', 'Couple', 'Friends', 'Family'] as const;
export const budgets = ['Budget', 'Comfort', 'Splurge'] as const;
export const paces = ['Relaxed', 'Balanced', 'Packed'] as const;
export const moods = ['', 'Beaches', 'Food', 'Culture', 'Mountains', 'Nature'] as const;
export const productCategories = ['Gear', 'Toiletries', 'Snacks', 'SIM and data', 'Clothing'] as const;
export const cancellations = ['Flexible', 'Moderate', 'Strict'] as const;
export const storefrontSections = ['help', 'feat', 'trips', 'group', 'gear', 'reels'] as const;
export type StorefrontSection = (typeof storefrontSections)[number];

/** Builder add-sheet kinds on the creator side. */
export const templateItemKinds = ['Place', 'Food', 'Activity', 'Buy', 'Reel', 'Tip'] as const;
export type TemplateItemKind = (typeof templateItemKinds)[number];

export type TemplateStop = {
  place: string;
  nights: number;
  stayName: string;
  stayPick: 'a' | 'b' | 'own';
  affiliateUrl: string;
  nightlyPaise: number;
};

export type TemplateItem = { name: string; sub: string; kind: TemplateItemKind };

export type TemplateDay = {
  title: string;
  sub: string;
  place: string;
  stay: string;
  items: TemplateItem[];
};

export type TripTemplate = {
  id: string;
  /** null: made by TravelHues. */
  creatorId: string | null;
  slug: string;
  title: string;
  country: string;
  places: string[];
  /** A stock cover key (see stock.ts) or a URL. */
  cover: string;
  mood: (typeof moods)[number];
  who: string;
  styles: string[];
  pricePaise: number;
  freeDays: number;
  stops: TemplateStop[];
  dayPlan: TemplateDay[];
  reels: string[];
  addOns: string[];
  status: 'draft' | 'live' | 'archived';
  views: number;
  buyers: number;
  rating: number | null;
  saves: number;
  createdAt: string;
  updatedAt: string;
};

export type TemplateUnlock = {
  id: string;
  templateId: string;
  userId: string;
  pricePaise: number;
  provider: 'mock' | 'razorpay';
  createdAt: string;
};

export type TripPlan = {
  id: string;
  ownerId: string;
  title: string;
  destination: string;
  cover: string;
  month: string;
  startDate: string;
  lengthLabel: string;
  who: (typeof whos)[number];
  travellers: number;
  budget: (typeof budgets)[number];
  pace: (typeof paces)[number];
  interests: string[];
  mode: PlanMode;
  templateId: string | null;
  homeAirport: string;
  storySlug: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PlanStop = {
  id: string;
  planId: string;
  position: number;
  place: string;
  nights: number;
  stayName: string;
  nightlyPaise: number;
};

export type PlanItem = {
  id: string;
  planId: string;
  day: number;
  position: number;
  time: string;
  kind: ItemKind;
  title: string;
  sub: string;
  pricePaise: number;
  booking: BookingState;
  partner: string;
  confirmation: string;
  source: 'plan' | 'search' | 'reel' | 'partner' | 'note' | 'ai' | 'template';
  ref: string;
  /** Google place, when the item came from a place search. */
  placeId: string;
  lat: number | null;
  lng: number | null;
  address: string;
  mapsUrl: string;
  photoName: string;
  /** The traveler's own booking notes (seat, room, pickup time). */
  note: string;
  createdAt: string;
};

/** A ticket, voucher or confirmation attached to a plan item. Stored under TRIP_FILES_DIR/plans. */
export type PlanFile = {
  id: string;
  planId: string;
  itemId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageName: string;
  uploadedBy: string;
  createdAt: string;
};

export type PlanCheck = {
  id: string;
  planId: string;
  /** Rule key from entry-rules.ts; the list itself is built from the rules. */
  key: string;
  position: number;
  title: string;
  sub: string;
  urgent: boolean;
  done: boolean;
};

export type GroupTrip = {
  id: string;
  creatorId: string;
  templateId: string | null;
  slug: string;
  title: string;
  cover: string;
  startsOn: string;
  endsOn: string;
  seats: number;
  pricePaise: number;
  depositPct: number;
  included: string[];
  excluded: string[];
  needs: string[];
  cancellation: (typeof cancellations)[number];
  status: 'open' | 'closed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
};

export type GroupSignup = {
  id: string;
  groupTripId: string;
  userId: string;
  name: string;
  seats: number;
  status: 'deposit' | 'paid' | 'cancelled';
  paidPaise: number;
  createdAt: string;
};

export type CreatorProduct = {
  id: string;
  creatorId: string;
  title: string;
  category: (typeof productCategories)[number];
  partner: string;
  url: string;
  commissionBps: number;
  listed: boolean;
  boostedUntil: string | null;
  clicks: number;
  sales: number;
  templateIds: string[];
  createdAt: string;
};

export type BrandOffer = {
  id: string;
  creatorId: string;
  brand: string;
  title: string;
  terms: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
  decidedAt: string | null;
};

export type StorefrontLayout = {
  creatorId: string;
  sections: StorefrontSection[];
  hidden: StorefrontSection[];
  featuredTemplateId: string | null;
  reelLinks: Record<string, string>;
  updatedAt: string;
};

export type PlannerData = {
  templates: TripTemplate[];
  unlocks: TemplateUnlock[];
  plans: TripPlan[];
  stops: PlanStop[];
  items: PlanItem[];
  checks: PlanCheck[];
  files: PlanFile[];
  groups: GroupTrip[];
  signups: GroupSignup[];
  products: CreatorProduct[];
  offers: BrandOffer[];
  layouts: StorefrontLayout[];
};

export type PlannerKind = keyof PlannerData;

/** The five questions, as the app sends them. */
export type Answers = {
  destination: string;
  month: string;
  startDate: string;
  lengthLabel: string;
  who: (typeof whos)[number];
  travellers: number;
  budget: (typeof budgets)[number];
  pace: (typeof paces)[number];
  interests: string[];
};

export function rupeesOf(paise: number) {
  return Math.round(paise) / 100;
}
