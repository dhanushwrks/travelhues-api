export const maxTripInvitees = 2;

export type TripRole = 'owner' | 'editor' | 'viewer';
export type InviteRole = 'editor' | 'viewer';

export type TripMember = {
  storySlug: string;
  userId: string;
  role: TripRole;
  addedBy: string;
  createdAt: string;
};

export const reservationKinds = ['flight', 'stay', 'event', 'other', 'bus', 'train', 'drive'] as const;
export type ReservationKind = (typeof reservationKinds)[number];

export const reservationDirections = ['outbound', 'return', ''] as const;
export type ReservationDirection = (typeof reservationDirections)[number];

export const reservationStatuses = ['booked', 'to_book', 'skipped'] as const;
export type ReservationStatus = (typeof reservationStatuses)[number];

export const reservationSources = ['manual', 'suggested', 'simulated_lookup'] as const;
export type ReservationSource = (typeof reservationSources)[number];

export type TripReservation = {
  id: string;
  storySlug: string;
  kind: ReservationKind;
  title: string;
  provider: string;
  confirmationCode: string;
  /** ISO date or date-time; empty when unknown. */
  startAt: string;
  endAt: string;
  fromPlace: string;
  toPlace: string;
  location: string;
  costPaise: number | null;
  notes: string;
  direction: ReservationDirection;
  status: ReservationStatus;
  /** Pickup, drive type, rental, estimated minutes. Kept small and flat. */
  details: Record<string, string | number | boolean>;
  source: ReservationSource;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type TripAttachment = {
  id: string;
  storySlug: string;
  reservationId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageName: string;
  uploadedBy: string;
  createdAt: string;
};

export const splitModes = ['equal', 'quantity', 'percent', 'amount'] as const;
export type SplitMode = (typeof splitModes)[number];

export type ExpenseShare = {
  userId: string;
  /** What the payer typed: units for quantity, percent for percent, rupees for amount. */
  value: number;
  /** What this person owes, in paise. */
  amountPaise: number;
};

export const expenseCategories = [
  'food',
  'stay',
  'transport',
  'activities',
  'shopping',
  'other',
] as const;
export type ExpenseCategory = (typeof expenseCategories)[number];

export type TripExpense = {
  id: string;
  storySlug: string;
  title: string;
  amountPaise: number;
  paidBy: string;
  splitMode: SplitMode;
  shares: ExpenseShare[];
  category: ExpenseCategory;
  /** YYYY-MM-DD */
  spentOn: string;
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type TripSettlement = {
  id: string;
  storySlug: string;
  fromUserId: string;
  toUserId: string;
  amountPaise: number;
  note: string;
  settledOn: string;
  createdBy: string;
  createdAt: string;
};

export const setupSteps = ['getting-there', 'invite', 'done'] as const;
export type TripSetupStep = (typeof setupSteps)[number];

/** Where a trip's days came from, when the traveller used a creator plan. */
export type TripSource = {
  storySlug: string;
  itinerarySlug: string;
  title: string;
  creatorName: string;
  purchaseId: string;
};

export type TripDetails = {
  storySlug: string;
  /** YYYY-MM-DD, empty until the traveller picks a start. */
  startDate: string;
  days: number;
  origin: string;
  setupStep: TripSetupStep;
  sourceItinerary: TripSource | null;
  updatedAt: string;
};

export type TripInvite = {
  id: string;
  storySlug: string;
  token: string;
  role: InviteRole;
  createdBy: string;
  expiresAt: string;
  acceptedBy: string;
  acceptedAt: string;
  createdAt: string;
};

export const inboxTypes = ['link', 'reel', 'post'] as const;
export type InboxType = (typeof inboxTypes)[number];

export type TripInboxItem = {
  id: string;
  storySlug: string;
  type: InboxType;
  url: string;
  ogTitle: string;
  ogImage: string;
  note: string;
  addedBy: string;
  /** Day index once the item is placed on the itinerary. Null until then. */
  dayRef: number | null;
  createdAt: string;
};

export const messageKinds = ['text', 'image', 'file', 'link', 'system'] as const;
export type MessageKind = (typeof messageKinds)[number];

export type TripMessage = {
  id: string;
  storySlug: string;
  senderId: string;
  kind: MessageKind;
  body: string;
  attachmentId: string;
  createdAt: string;
};

export type DeviceToken = {
  id: string;
  userId: string;
  token: string;
  platform: 'ios' | 'android' | 'other';
  /** `fcm` is a Firebase token. `install` is a device id stored until Firebase is connected. */
  provider: 'fcm' | 'install';
  createdAt: string;
  updatedAt: string;
};

export type TripData = {
  members: TripMember[];
  reservations: TripReservation[];
  attachments: TripAttachment[];
  expenses: TripExpense[];
  settlements: TripSettlement[];
  details: TripDetails[];
  invites: TripInvite[];
  inbox: TripInboxItem[];
  messages: TripMessage[];
  devices: DeviceToken[];
};

export type TripKind = keyof TripData;

const routedKinds = new Set<ReservationKind>(['flight', 'bus', 'train', 'drive']);

export function isRoutedKind(kind: ReservationKind) {
  return routedKinds.has(kind);
}

/** Fills fields added after the first trip tables, so older JSON rows still load. */
export function normalizeReservation(row: TripReservation): TripReservation {
  return {
    ...row,
    direction: row.direction === 'outbound' || row.direction === 'return' ? row.direction : '',
    status: row.status === 'to_book' || row.status === 'skipped' ? row.status : 'booked',
    source:
      row.source === 'suggested' || row.source === 'simulated_lookup' ? row.source : 'manual',
    details: row.details && typeof row.details === 'object' && !Array.isArray(row.details) ? row.details : {},
  };
}
