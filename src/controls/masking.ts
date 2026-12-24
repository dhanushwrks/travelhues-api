import type { Profile, WaitlistRequest } from '../people/people.types.js';

/**
 * What the admin site sees of a person until an admin asks for more, with a
 * reason that is written down (`DeskService.unmask`). Enough to tell two
 * accounts apart, not enough to know who someone is.
 */
const dots = '***';

export const maskEmail = (email: string) => email.replace(/^([^@]{1,2})[^@]*/, `$1${dots}`);

/** "Asha Kumar" becomes "A*** K***". */
export const maskName = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${[...word][0]}${dots}`)
    .join(' ');

export const maskHandle = (handle: string) => (handle ? `${handle.slice(0, 2)}${dots}` : '');

/** "+919876543210" becomes "+91***10". */
export const maskPhone = (phone: string) => `${phone.slice(0, 3)}${dots}${phone.slice(-2)}`;

export const maskDate = (date: string) => (date ? dots : '');

/** Creators publish their name and username on their own page. A traveller never did. */
const isPublic = (row: Pick<Profile, 'role'>) => row.role === 'tcc';

export const shownHandle = (row: Pick<Profile, 'role' | 'username'>) => (isPublic(row) ? row.username : maskHandle(row.username));
export const shownName = (row: Pick<Profile, 'role' | 'displayName'>) => (isPublic(row) ? row.displayName : maskName(row.displayName));

/** Someone who asked to be a creator. Their public profiles stay readable: that is what the request is judged on. */
export const maskRequest = (row: WaitlistRequest): WaitlistRequest => ({ ...row, name: maskName(row.name), dateOfBirth: maskDate(row.dateOfBirth) });
