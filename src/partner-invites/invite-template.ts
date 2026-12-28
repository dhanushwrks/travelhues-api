import { readFile } from 'node:fs/promises';

const file = (name: string) => readFile(new URL(`./templates/${name}`, import.meta.url), 'utf8');
const escape = (value: string) => value.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);
const fill = (template: string, values: Record<string, string>, safe: (value: string) => string) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (!(key in values)) throw new Error(`The invite email has no value for ${key}`);
    return safe(values[key]);
  });

/** The invite email, from `templates/creator-invite.html` and its plain text twin. */
export async function inviteEmail({ name, siteUrl, token, expiresAt }: { name: string; siteUrl: string; token: string; expiresAt: string }) {
  const [html, text] = await Promise.all([file('creator-invite.html'), file('creator-invite.txt')]);
  const subject = name ? `${name}, your early access to Travelhues` : 'Your early access to Travelhues';
  const partnersUrl = `${siteUrl}/partners?invite=${token}`;
  const values = {
    subject,
    heading: name ? `${name}, you are invited to Travelhues early` : 'You are invited to Travelhues early',
    inviteUrl: `${siteUrl}/join/${token}`,
    partnersUrl,
    callUrl: `${partnersUrl}#call`,
    expires: new Date(expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }),
    siteUrl,
    siteName: new URL(siteUrl).host,
  };
  return { subject, html: fill(html, values, escape), text: fill(text, values, (value) => value) };
}

export type Notice = { subject: string; label: string; heading: string; text: string; button?: { label: string; url: string } };

/** Every short email to a creator, from `templates/notice.html`. */
export async function noticeEmail(siteUrl: string, { subject, label, heading, text, button }: Notice) {
  const [page, link] = (await file('notice.html')).split('<!-- button -->');
  const [before, after] = link.split('<!-- /button -->');
  const values = { subject, label, heading, text, siteUrl, siteName: new URL(siteUrl).host, buttonLabel: button?.label ?? '', buttonUrl: button?.url ?? '' };
  return {
    subject,
    html: fill(page + (button ? before : '') + after, values, escape),
    text: [heading, text, button && `${button.label}: ${button.url}`, `Travelhues, ${siteUrl}`].filter(Boolean).join('\n\n'),
  };
}

export type TripInviteText = { subject: string; heading: string; when: string; days: string; places: string; can: string; why: string; code: string; tripUrl: string; app: string; /** Empty while nobody can download the app by themselves. */ appUrl: string };

/** An invite to a trip, from `templates/trip-invite.html` and its plain text twin. */
export async function tripInviteEmail(values: TripInviteText) {
  const [html, text] = await Promise.all([file('trip-invite.html'), file('trip-invite.txt')]);
  const [before, after] = html.split('<!-- /app -->');
  const page = values.appUrl ? html : before.split('<!-- app -->')[0] + after;
  return { subject: values.subject, html: fill(page, values, escape), text: fill(text, values, (value) => value).replace(/ +$/gm, '') };
}
