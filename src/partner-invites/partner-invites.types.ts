import type { Channel } from '../controls/controls.types.js';

/** An invite's email. `off`: no mail service is set up, so nothing went out. */
export type InviteMail = {
  /** The invite it belongs to. */
  token: string;
  email: string;
  name: string;
  state: 'sent' | 'failed' | 'off';
  /** Why it did not go out, in words for the admin. */
  problem: string;
  /** Times it went out. */
  sends: number;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** What the admin already knows of a creator. Fills in the join page, and holds accounts connected there. */
export type InviteDetails = {
  token: string;
  name: string;
  /** Two letters. */
  country: string;
  instagram: string;
  youtube: string;
  channels: Channel[];
  createdAt: string;
  updatedAt: string;
};

export const callbackSlots = ['morning', 'afternoon', 'evening'] as const;
export type CallbackSlot = (typeof callbackSlots)[number];

export const callbackStatuses = ['new', 'called', 'closed'] as const;
export type CallbackStatus = (typeof callbackStatuses)[number];

/** Someone who asked us to phone them. */
export type CallbackRequest = {
  id: string;
  name: string;
  phone: string;
  email: string;
  /** YYYY-MM-DD, and part of the day, in their own time zone. */
  day: string;
  slot: CallbackSlot;
  timeZone: string;
  note: string;
  /** They came from the link in an invite email. */
  invited: boolean;
  status: CallbackStatus;
  createdAt: string;
  updatedAt: string;
};

export type PartnerInviteData = { mails: InviteMail; details: InviteDetails; callbacks: CallbackRequest };
