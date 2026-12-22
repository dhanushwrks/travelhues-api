import { createHash, createHmac, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const sessionMs = 12 * 3_600_000;

/** Compares without telling how much was right, even when the lengths differ. */
export const same = (left: string, right: string) => {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
};

/** `ADMIN_PASSWORD_HASH` is `salt.hash` in hex, made by `scripts/admin-password.mjs`. */
const account = () => {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const [salt, hash] = (process.env.ADMIN_PASSWORD_HASH ?? '').split('.');
  return email && /^[0-9a-f]{32}$/.test(salt) && /^[0-9a-f]{128}$/.test(hash ?? '') ? { email, salt, hash } : null;
};

export const canSignIn = () => account() !== null;

export async function passwordOk(email: string, password: string) {
  const held = account();
  if (!held) return false;
  // The password is always worked out, so a wrong email takes as long as a wrong password.
  const made = (await derive(password, Buffer.from(held.salt, 'hex'), 64)).toString('hex');
  const passwordRight = same(made, held.hash);
  return same(email.trim().toLowerCase(), held.email) && passwordRight;
}

/** Signed with the password's hash, so a new password or email signs everyone out. */
const sign = (expires: string) => {
  const held = account();
  return held ? createHmac('sha256', `${held.hash}.${held.email}`).update(`admin.${expires}`).digest('hex') : '';
};

export function newSession(now = Date.now()) {
  const expires = now + sessionMs;
  return { token: `${expires}.${sign(String(expires))}`, expiresAt: new Date(expires).toISOString() };
}

export function sessionOk(token: string, now = Date.now()) {
  const [expires, signature, ...rest] = token.split('.');
  const expected = sign(expires);
  return rest.length === 0 && !!expected && /^\d{13}$/.test(expires) && Number(expires) > now && same(signature ?? '', expected);
}
