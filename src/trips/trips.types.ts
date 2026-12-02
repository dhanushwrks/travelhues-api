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

export const reservationKinds = ['flight', 'stay', 'event', 'other'] as const;
export type ReservationKind = (typeof reservationKinds)[number];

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

export type TripData = {
  members: TripMember[];
  reservations: TripReservation[];
  attachments: TripAttachment[];
  expenses: TripExpense[];
  settlements: TripSettlement[];
};

export type TripKind = keyof TripData;
