import type { ProPass } from './pro.service.js';
import type { MonthGuide } from '../month-guides/month-guides.types.js';
import type { Notification } from '../notifications/notifications.types.js';
/**
 * Trip planner and creator studio rows. Money is integer paise in rows and
 * rupees in JSON views. See supabase/migrations/20261221120000_trip_planner.sql.
 */

import type { Early } from './trip-route.js';
import type { DayPart, Leg, TravelMode, Way } from './getting-there.js';
import type { PackingLine } from './packing.js';
import type { PlaceGuide } from './place-details.js';
import type { FoundBooking } from './trip-ai.js';

export const itemKinds = ['Flight', 'Train', 'Ferry', 'Stay', 'Activity', 'Food', 'Sight', 'Commute', 'Note'] as const;
export type ItemKind = (typeof itemKinds)[number];

export const bookingStates = ['none', 'to_book', 'booked', 'attached'] as const;
export type BookingState = (typeof bookingStates)[number];

export const planModes = ['creator', 'ai', 'self'] as const;
export type PlanMode = (typeof planModes)[number];

export const whos = ['Solo', 'Couple', 'Friends', 'Family'] as const;
export const budgets = ['Budget', 'Comfort', 'Luxury'] as const;
export const dateModes = ['specific', 'flexible'] as const;
export const paces = ['Relaxed', 'Balanced', 'Packed'] as const;
export const moods = ['', 'Beaches', 'Food', 'Culture', 'Mountains', 'Nature'] as const;
export const productCategories = ['Gear', 'Toiletries', 'Snacks', 'SIM and data', 'Clothing'] as const;
export const cancellations = ['Flexible', 'Moderate', 'Strict'] as const;
/** Also the order on a page whose creator never changed it: trips first. */
export const storefrontSections = ['feat', 'trips', 'help', 'group', 'gear', 'reels'] as const;
export type StorefrontSection = (typeof storefrontSections)[number];

/** Builder add-sheet kinds on the creator side. */
export const templateItemKinds = ['Place', 'Food', 'Activity', 'Buy', 'Reel', 'Tip', 'Flight', 'Train', 'Ferry', 'Commute'] as const;
export type TemplateItemKind = (typeof templateItemKinds)[number];

export type TemplateStop = {
  place: string;
  nights: number;
  stayName: string;
  stayPick: 'a' | 'b' | 'own';
  affiliateUrl: string;
  nightlyPaise: number;
  /** Both missing on trips from the first builder. */
  country?: string;
  overnight?: boolean;
  /** The creator's own pictures of the stay. */
  photos?: string[];
};

/** `photos` and `bookUrl`: the creator's own pictures and booking link. */
export type TemplateItem = { name: string; sub: string; kind: TemplateItemKind; time?: string; photos?: string[]; bookUrl?: string };

export const noteKinds = ['Things to know', 'Scam alert', 'Getting around', 'Money', 'Story'] as const;

/** Something to read with a trip, written by its creator. */
export type TripNote = { id: string; kind: (typeof noteKinds)[number]; title: string; text: string; photos: string[]; createdAt: string; updatedAt: string };

export type TemplateDay = {
  title: string;
  /** The creator chose the title. Otherwise it is the first thing of the day. */
  named?: boolean;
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
  /** A drawing bundled in the app (its key) or a URL, such as one from trip-art.ts. */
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
  notes?: TripNote[];
  /** Taps on the creator's own booking links. */
  linkClicks?: number;
  /** Not used: the cards show the reviews' own average. */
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
  /** As on an order. Only on trips that were paid for, and not on the first ones. */
  feePaise?: number | null;
  paymentFeePaise?: number | null;
  shareBps?: number | null;
  provider: 'mock' | 'razorpay';
  createdAt: string;
};

/** A ready-made or creator's trip someone kept for later. */
export type SavedTrip = { id: string; userId: string; templateId: string; createdAt: string };

export type TripPlan = {
  id: string;
  ownerId: string;
  title: string;
  destination: string;
  cover: string;
  month: string;
  /**
   * `flexible`: the traveler only knows the month. `startDate` is then a
   * placeholder inside that month (for sorting) and is never shown.
   */
  dateMode: (typeof dateModes)[number];
  startDate: string;
  lengthLabel: string;
  who: (typeof whos)[number];
  /** Everyone: adults + children + infants. */
  travellers: number;
  adults: number;
  children: number;
  infants: number;
  budget: (typeof budgets)[number];
  pace: (typeof paces)[number];
  interests: string[];
  /** What the traveler told the planner in their own words. */
  brief: string;
  mode: PlanMode;
  templateId: string | null;
  /** Set: a creator's working copy of this trip of theirs, see creator-builds.ts. */
  buildsTemplateId?: string | null;
  /** Names somebody gave to days, by day number. */
  dayTitles?: Record<string, string>;
  homeAirport: string;
  storySlug: string | null;
  /** Empty: the trip is not shared. */
  inviteCode: string;
  /** What people who join with the code may do. */
  inviteRole: PlanMember['role'];
  createdAt: string;
  updatedAt: string;
};

/** A travel partner on someone else's plan. `viewer` never sees booking codes, notes or tickets. */
export type PlanMember = {
  id: string;
  planId: string;
  userId: string;
  role: 'editor' | 'viewer';
  createdAt: string;
};

export type PlanStop = {
  id: string;
  planId: string;
  position: number;
  place: string;
  nights: number;
  stayName: string;
  nightlyPaise: number;
  /** Our name of the country. Missing or empty on trips from before 2027: the trip's own. */
  country?: string;
  /** The night before this place is spent travelling to it. */
  overnight?: boolean;
  /** What they do when they land long before check-in. */
  early?: Early;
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
  details: ItemDetails;
  /** Who put it on the plan. */
  addedBy: string | null;
  createdAt: string;
};

/** Extra facts about a flight or stay. All optional. */
export type ItemDetails = {
  /** Stays: nights from the item's day. */
  nights?: number;
  /** Stays: when they check out, `HH:MM`. The item's own time is the check-in. */
  checkOut?: string;
  /** A ride back to the stay of that night. Its words follow the stay, see `backTo`. */
  back?: boolean;
  /** Flights: airport or city codes, carrier and landing time. */
  from?: string;
  to?: string;
  carrier?: string;
  number?: string;
  arrive?: string;
  /** Days after it leaves. Missing: the next day when it lands at an earlier hour than it leaves. */
  arriveDay?: number;
  /** The way there takes the night: they land on day 2. */
  overnight?: boolean;
  /** Where to book or look it up. */
  url?: string;
  /** The journey from home or back, how, and the other ways there are. See getting-there.ts. */
  leg?: Leg;
  mode?: TravelMode;
  ways?: Way[];
  /** The town they start from. */
  home?: string;
  part?: DayPart;
  /** On a creator's trip and on trips made from it: their pictures, their own booking link, and who they are. */
  photos?: string[];
  bookUrl?: string;
  by?: string;
  /** What to expect there, written by our AI. Empty `about`: it does not know the place. */
  guide?: PlaceGuide;
};

/** A ticket, voucher or confirmation attached to a plan item. Stored under TRIP_FILES_DIR/plans. */
export type PlanFile = {
  id: string;
  planId: string;
  /** On a booking, or null on a line of the before-you-go list. */
  itemId: string | null;
  /** The line it is on, or empty. */
  checkKey?: string;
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
  /** How it was settled, for lines with choices. */
  choice?: string;
  /** Whose passports this trip checks; on the passport line only. */
  travelers?: string[];
};

/** A trip somebody started. No row: it is still being planned. */
export type TripProgress = {
  planId: string;
  startedAt: string;
  startedBy: string | null;
  /** Set when the last day is closed. */
  endedAt: string | null;
};

/** A day that is closed. By date, so it stays with its day when the route changes. */
export type DayLog = {
  /** `<plan>:<date>` */
  id: string;
  planId: string;
  onDate: string;
  /** What they wrote about the day. */
  line: string;
  closedAt: string;
  closedBy: string | null;
};

/** What became of something on the plan. No row: nothing yet. */
export type ItemVisit = {
  itemId: string;
  planId: string;
  state: 'visited' | 'skipped';
  markedAt: string;
  markedBy: string | null;
};

/** A picture in the journal of a trip. The file is on disk, encrypted. */
export type TripPhoto = {
  id: string;
  planId: string;
  /** The date of its day, like DayLog. */
  onDate: string;
  caption: string;
  /** Whether the shared journal shows it. */
  shared: boolean;
  mimeType: string;
  sizeBytes: number;
  storageName: string;
  uploadedBy: string | null;
  createdAt: string;
};

/** The link that shows a journal to others. No row: not shared. */
export type JournalLink = {
  planId: string;
  code: string;
  /** Whether it shows what they wrote about each day. */
  withLines: boolean;
  createdAt: string;
};

/** A link kept instead of a file: a ticket, a policy, an e-visa page. */
export type PlanLink = {
  id: string;
  planId: string;
  itemId: string | null;
  checkKey: string;
  url: string;
  label: string;
  addedBy: string;
  createdAt: string;
};

/** A visa someone holds. Never its number. */
export type Visa = {
  /** Two letters, or EU for the Schengen area. */
  country: string;
  entries: 'single' | 'multiple';
  /** The dates printed on it, YYYY-MM-DD. */
  validFrom: string | null;
  validUntil: string;
};

/** Someone a traveler goes with, or the traveler. No passport number: only what the dates need. */
export type Traveler = {
  id: string;
  ownerId: string;
  name: string;
  isMe: boolean;
  passportCountry: string;
  passportExpiry: string | null;
  /** Missing on rows from before visas were kept. */
  visas?: Visa[];
  createdAt: string;
  updatedAt: string;
};

/** One thing one person packs for a trip. */
/** A short video a creator put on one of their trips. */
export type TripVideo = {
  id: string;
  creatorId: string;
  templateId: string;
  source: 'upload' | 'youtube' | 'instagram';
  /** `/media/...` for an upload, otherwise the public page. */
  url: string;
  poster: string;
  /** The same video on Instagram, for an upload. */
  instagramUrl?: string;
  caption: string;
  /** Made by us to show how it looks. */
  sample: boolean;
  /** Taken off by TravelHues. */
  hidden: boolean;
  promoted: boolean;
  plays: number;
  opens: number;
  createdAt: string;
};

/** What a traveler who used a creator's trip thought of it. One each. */
export type TripReview = {
  id: string;
  templateId: string;
  userId: string;
  rating: number;
  text: string;
  /** Taken off by TravelHues. */
  hidden: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PackingItem = PackingLine & {
  id: string;
  planId: string;
  ownerId: string;
  packed: boolean;
  position: number;
  createdAt: string;
};

/** One booking read from a forwarded email. */
export type MailBooking = FoundBooking & { country: string };

/** A confirmation someone forwarded to us, until they confirm what is in it. */
export type BookingEmail = {
  id: string;
  userId: string;
  /** Hash of the email's own id, so the same one twice counts once. */
  messageKey: string;
  sender: string;
  /**
   * `unproven`: the address is not known to be this person's yet, nothing is read.
   * `waiting`: to be read. `ready`, `unreadable`: shown. `empty`: nothing new in it.
   */
  status: 'unproven' | 'waiting' | 'ready' | 'unreadable' | 'empty' | 'added' | 'dismissed';
  change: '' | 'changed' | 'cancelled';
  bookings: MailBooking[];
  /** The ticket that came with it, '' when none did. */
  fileName: string;
  hasRaw: boolean;
  attempts: number;
  nextTryAt: string | null;
  receivedAt: string;
  closedAt: string | null;
};

/** An address someone has proven is theirs. */
export type BookingSender = { id: string; userId: string; address: string; createdAt: string };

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
  /** The items with the same name are one group; empty: on its own. Rows from before have none of these three. */
  groupName?: string;
  description?: string;
  photos?: string[];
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
  savedTrips: SavedTrip[];
  plans: TripPlan[];
  members: PlanMember[];
  stops: PlanStop[];
  items: PlanItem[];
  checks: PlanCheck[];
  files: PlanFile[];
  progress: TripProgress[];
  dayLogs: DayLog[];
  visits: ItemVisit[];
  photos: TripPhoto[];
  journalLinks: JournalLink[];
  links: PlanLink[];
  travelers: Traveler[];
  packing: PackingItem[];
  videos: TripVideo[];
  reviews: TripReview[];
  bookingEmails: BookingEmail[];
  bookingSenders: BookingSender[];
  monthGuides: MonthGuide[];
  notifications: Notification[];
  groups: GroupTrip[];
  signups: GroupSignup[];
  products: CreatorProduct[];
  offers: BrandOffer[];
  layouts: StorefrontLayout[];
  passes: ProPass[];
};

export type PlannerKind = keyof PlannerData;

/** A place they picked. `nights` null: not said, so we choose. 0: a day trip. */
export type AnswerPlace = { place: string; country: string; nights: number | null; overnight: boolean };

/** The questions, as the app sends them; dates and people are resolved by `parseAnswers`. */
export type Answers = {
  destination: string;
  /** Parts of the country, in the order the traveler picked them. Empty: not sure yet. */
  areas: string[];
  /** The same places with their country and nights. Missing from apps before 2027. */
  places?: AnswerPlace[];
  /** Every country of the trip. Missing or one: `destination`. */
  countries?: string[];
  dateMode: (typeof dateModes)[number];
  month: string;
  startDate: string;
  /** Days including the first and last. */
  days: number;
  lengthLabel: string;
  who: (typeof whos)[number];
  travellers: number;
  adults: number;
  children: number;
  infants: number;
  budget: (typeof budgets)[number];
  pace: (typeof paces)[number];
  interests: string[];
  brief: string;
};

/** One planned thing in a draft, before it is saved. */
export type DraftItem = {
  time: string;
  kind: ItemKind;
  title: string;
  sub: string;
  /** From the place before it: "Walk, 0.8 km, about 11 min". Only in the draft on screen. */
  way?: string;
  /** Google does not know this place, so the traveler should check it. */
  unsure?: boolean;
};

export function rupeesOf(paise: number) {
  return Math.round(paise) / 100;
}
