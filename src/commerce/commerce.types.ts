/** Creator commerce rows. Money is integer paise here and rupees in JSON responses. */

export const serviceKinds = ['dm', 'call', 'custom_plan', 'plan_review'] as const;
export type ServiceKind = (typeof serviceKinds)[number];

export type OrderKind = 'content' | ServiceKind;
/** Everything a creator can sell. `trip` is a trip from their builder, unlocked without an order for now. */
export type SaleKind = OrderKind | 'trip';
export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'in_progress'
  | 'delivered'
  | 'completed'
  | 'refunded'
  | 'cancelled'
  | 'expired';

/** A creator has this long to accept a request. A Priority DM needs no yes. */
export const acceptHours = 24;
/** Paid for, and the creator has not said yes: nothing is agreed yet. */
export const isWaiting = (order: Pick<Order, 'kind' | 'status'>) => order.status === 'paid' && order.kind !== 'dm' && order.kind !== 'content';

export type CommerceSettings = {
  id: string;
  /** What Travelhues keeps of what is left after the payment fee. The rest is the standard creator share. */
  platformFeeBps: number;
  /** What the store or payment provider takes of the price, in basis points. Not set: nothing. */
  paymentFees: Partial<Record<SaleKind, number>>;
  /** The day real payments opened, or will. An admin sets it; months of a founding share count from it. */
  paymentsOpenedAt: string | null;
  paymentProvider: 'mock' | 'razorpay';
  updatedAt: string;
};

export type StorefrontShelf = {
  shelf: 'itineraries' | 'stories' | 'hues' | 'shorts' | 'services' | 'kits';
  hidden: boolean;
  items: { ref: string; pinned: boolean }[];
};

export type CreatorSettings = {
  creatorId: string;
  status: 'onboarding' | 'live' | 'paused';
  livesIn: string;
  followerBand: string;
  timezone: string;
  onboardingStep: string;
  coverPreset: string;
  storefront: StorefrontShelf[];
  updatedAt: string;
};

/** A share of their own for one creator. Rows stay when they are over, so it can be seen what applied when. */
export type CreatorShare = {
  id: string;
  creatorId: string;
  shareBps: number;
  /** `founding`, or what the admin wrote. Creators do not see it. */
  reason: string;
  startsAt: string | null;
  endsAt: string | null;
  /** Set instead of the two dates: this many months from the day payments open. */
  months: number | null;
  /** An admin ended it, or another share took its place. */
  endedAt: string | null;
  createdAt: string;
};

export type InvitePrefill = {
  token: string;
  displayName: string;
  handle: string;
  platform: string;
  socialUrl: string;
  createdAt: string;
};

export type PriceBand = {
  id: string;
  kind: ServiceKind;
  followerBand: string;
  lowPaise: number;
  highPaise: number;
  updatedAt: string;
};

export type CreatorService = {
  id: string;
  creatorId: string;
  kind: ServiceKind;
  enabled: boolean;
  pricePaise: number;
  durationMin: number | null;
  slaHours: number | null;
  maxPerDay: number | null;
  description: string;
  createdAt: string;
  updatedAt: string;
};

export const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof weekdays)[number];
export type TimeWindow = { start: string; end: string };

export type CreatorAvailability = {
  creatorId: string;
  timezone: string;
  weekly: Partial<Record<Weekday, TimeWindow[]>>;
  slotMin: number;
  gapMin: number;
  horizonDays: number;
  updatedAt: string;
};

export type AvailabilityBlock = {
  id: string;
  creatorId: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  createdAt: string;
};

export type Order = {
  id: string;
  buyerId: string;
  creatorId: string;
  kind: OrderKind;
  serviceId: string | null;
  /** content: {storySlug, itemKind, itemId}; services: {}. */
  ref: Record<string, string>;
  /** Traveler input: DM question, call time, custom plan brief, shared trip, delivered itinerary. */
  details: Record<string, unknown>;
  amountPaise: number;
  /** All that the creator does not get. The next two say why; orders from before they were kept have neither. */
  feePaise: number;
  paymentFeePaise?: number | null;
  shareBps?: number | null;
  status: OrderStatus;
  refundReason: string;
  expiresAt: string | null;
  /** While it waits for a yes: accept by. After that: answer or deliver by, or when the call starts. */
  dueAt: string | null;
  paidAt: string | null;
  deliveredAt: string | null;
  completedAt: string | null;
  payoutId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Payment = {
  id: string;
  orderId: string;
  direction: 'charge' | 'refund';
  provider: string;
  providerRef: string;
  amountPaise: number;
  status: 'created' | 'succeeded' | 'failed';
  raw: Record<string, unknown>;
  createdAt: string;
};

export type OrderMessage = {
  id: string;
  orderId: string;
  senderId: string;
  body: string;
  attachments: OrderAttachment[];
  createdAt: string;
};

/** A plain link. */
export type OrderLink = { name: string; url: string };
/** A file the traveller sent after the creator asked for it. */
export type OrderFile = { id: string; name: string; mimeType: string; sizeBytes: number };
export type OrderAttachment = OrderLink | OrderFile;

export type CallBooking = {
  id: string;
  orderId: string;
  creatorId: string;
  buyerId: string;
  startsAt: string;
  endsAt: string;
  meetingUrl: string;
  status: 'held' | 'booked' | 'cancelled' | 'done';
  createdAt: string;
};

export type Payout = {
  id: string;
  creatorId: string;
  amountPaise: number;
  orderIds: string[];
  status: 'recorded' | 'sent' | 'failed';
  providerRef: string;
  createdAt: string;
};

export type KitCategory = 'pack' | 'gadgets' | 'book';

export type AffiliateKit = {
  id: string;
  creatorId: string;
  title: string;
  destination: string;
  note: string;
  coverUrl: string;
  status: 'draft' | 'published' | 'archived';
  disclosureAcceptedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type KitItem = {
  id: string;
  kitId: string;
  category: KitCategory;
  title: string;
  imageUrl: string;
  store: string;
  url: string;
  pricePaise: number | null;
  note: string;
  position: number;
  createdAt: string;
};

export type KitEvent = {
  id: string;
  kitId: string;
  kitItemId: string | null;
  userId: string | null;
  event: 'view' | 'click' | 'add_to_list';
  createdAt: string;
};

export type PackingItem = {
  id: string;
  storySlug: string;
  title: string;
  category: string;
  kitItemId: string | null;
  have: boolean;
  addedBy: string;
  createdAt: string;
};

export type ExtractionStatus = 'queued' | 'running' | 'needs_review' | 'published' | 'failed' | 'discarded';

export type ExtractionJob = {
  id: string;
  userId: string;
  sourceUrls: string[];
  options: Record<string, unknown>;
  status: ExtractionStatus;
  progress: Record<string, unknown>;
  draft: Record<string, unknown> | null;
  storySlug: string | null;
  itinerarySlug: string | null;
  error: string;
  createdAt: string;
  updatedAt: string;
};

export type CommerceData = {
  settings: CommerceSettings[];
  creators: CreatorSettings[];
  shares: CreatorShare[];
  prefills: InvitePrefill[];
  bands: PriceBand[];
  services: CreatorService[];
  availability: CreatorAvailability[];
  blocks: AvailabilityBlock[];
  orders: Order[];
  payments: Payment[];
  messages: OrderMessage[];
  bookings: CallBooking[];
  payouts: Payout[];
  kits: AffiliateKit[];
  kitItems: KitItem[];
  kitEvents: KitEvent[];
  packing: PackingItem[];
  extractions: ExtractionJob[];
};

export type CommerceKind = keyof CommerceData;

export const inr = (paise: number | null | undefined) =>
  paise === null || paise === undefined ? null : Math.round(paise) / 100;
