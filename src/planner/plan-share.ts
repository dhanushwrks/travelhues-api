import { randomInt } from 'node:crypto';
import type { PlanMember } from './planner.types.js';

/** What someone may do with a trip. Viewers never see booking codes, notes or tickets. */
export type PlanRole = 'owner' | PlanMember['role'];

/** Owner plus this many partners. */
export const maxMembers = 11;

// No 0/O, 1/I/L: the code is also read out and typed.
const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newInviteCode() {
  return Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join('');
}

/** Accepts what people type or paste: spaces, dashes, lower case. */
export function cleanInviteCode(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}

export type PublicTrip = {
  code: string;
  title: string;
  dateRange: string;
  places: string[];
  owner: string;
  days: { label: string; place: string; items: { time: string; title: string }[] }[];
};

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** The page behind an invite link, for phones with and without the app. */
export function publicTripPage(trip: PublicTrip) {
  const e = escapeHtml;
  const days = trip.days
    .map(
      (day) =>
        `<section><h2>${e([day.label, day.place].filter(Boolean).join(' · '))}</h2>${
          day.items.length ? `<ul>${day.items.map((row) => `<li><b>${e(row.time)}</b><span>${e(row.title)}</span></li>`).join('')}</ul>` : '<p>Free day</p>'
        }</section>`,
    )
    .join('');
  return page(
    trip.title,
    `<small>${e(trip.owner)} invited you to a trip</small>
<h1>${e(trip.title)}</h1>
<p>${e(trip.dateRange)}<br>${e(trip.places.join(', '))}</p>
<a class="go" href="travelhues://open/trips/join/${e(trip.code)}">Open in the TravelHues app</a>
<p class="code">Button not working? Open the app, go to Trips, tap Join with a code and enter <b>${e(trip.code)}</b></p>
${days}
<p class="note">Flights, stays, booking codes and tickets are only shown to people who join in the app.</p>`,
  );
}

export function missingTripPage() {
  return page('This invite is not working', '<h1>This invite is not working</h1><p>It was turned off or replaced. Ask for a new link.</p>');
}

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>body{margin:0;background:#f6f3ee;color:#191613;font:16px/1.5 system-ui,sans-serif}main{max-width:560px;margin:0 auto;padding:32px 20px 64px}h1{font:600 32px/1.15 Georgia,serif;margin:6px 0 10px;overflow-wrap:anywhere}h2{font-size:16px;margin:0 0 8px}small,.code,.note,section p{color:#6b635a}.go{display:block;background:#191613;color:#fff;text-align:center;padding:15px;border-radius:99px;text-decoration:none;font-weight:700;margin:20px 0 12px}.code,.note{font-size:14px}section{background:#fff;border-radius:20px;padding:16px 18px;margin:12px 0}section p{margin:0}ul{list-style:none;margin:0;padding:0}li{display:flex;gap:12px;padding:4px 0}li b{flex:0 0 44px;color:#6b635a;font-weight:600}li span{min-width:0;overflow-wrap:anywhere}</style></head><body><main>${body}</main></body></html>`;
}
