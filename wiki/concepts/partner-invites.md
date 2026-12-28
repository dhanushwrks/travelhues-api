---
title: Partner invites, joining and callback requests
tags: [api, creators, email]
updated: 2026-12-24
---

# Partner invites, joining and callback requests

An admin invites a creator, the server emails them, and a creator who would rather talk asks for a call. Code: `src/partner-invites/`. Tables: `invite_mails`, `invite_details`, `callback_requests` (migration `20270108120000_partner_invites.sql`); without a database, `partner-invites.json`.

## The email

- Sent through Resend (`RESEND_API_KEY`) from `INVITE_MAIL_FROM`, `Travelhues <partner-invites@travelhues.in>` when unset. Without the key nothing is sent: the invite is still made and its `mail.state` is `off`.
- "We grow as you grow" is our promise to partners: free to join, a share only of what they sell, and their own affiliate links earn for them. The same words are on the website's `/partners` and on travelhues.in; change them together, and before any fee for joining or a monthly fee is added.
- `templates/creator-invite.html` and `.txt`. Keep both the same in what they say. `nest-cli.json` copies them to `dist`.
- Links and pictures use the public address in the admin settings, so that must be the live website. The pictures are in travelhues-app, `public/partners/`. The QR codes point to `/get/android` and `/get/ios` there.
- `mail.state` is `sent` when Resend took it. It does not say that it arrived.
- Sending again: once a minute, five times at most.
- `templates/notice.html` is for every short email: the code, approved, not approved.
- The address is kept until the invite is used, revoked or runs out.

## Joining

The link opens `/join/:token` on the website (or the app). Code: `src/people/join.controller.ts`, `people.service.ts`, `src/partner-invites/{channels,email-codes,invite-details.service}.ts`.

- **Filled in**: name, country, Instagram and YouTube come from the admin's invite form (`invite_details`), or from the creator's own request to join. Deleted with the address.
- **Email**: whoever has the emailed link has that inbox, so the invited address needs no check (`email.proven`). Any other address gets a six-digit code: 15 minutes, five tries, one a minute, held in memory. Without a mail key, or in an app that does not ask, a link-only invite still works and the admin reads "Email not checked". An emailed invite refuses an unchecked other address.
- **Instagram**: "Instagram API with Instagram Login", scope `instagram_business_basic`, creator and business accounts only. We read name, followers, posts and the middle `like_count` of 12 posts, once; the token is never kept or logged. Off without `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` and `INSTAGRAM_REDIRECT_URL`. Accounts that are not testers of our Meta app need Meta's App Review. We never read Instagram pages any other way.
- **YouTube**: subscribers and videos through Supadata (`SUPADATA_API_KEY`). It does not prove the channel is theirs.
- Nothing stops when a count cannot be read. A missing count is null, never 0.

## Approval

An account made from an invite is `pending` (`Controls.applications`, in `admin_controls`). Creators without an entry are from before this, and approved. While pending or declined they can sign in and set up everything, but `isHeld` (`src/controls/held.ts`) keeps their profile, storefront, trips, groups, stories, glimpses and kits from everyone else, also when they press Go live. **Anything new that shows creators' work must ask `isHeld`.** `GET /me` has `approval: {status, reason}` and `/me/studio/setup` has `approval`. The answer is written in the history, in their app inbox (kind `account`) and by email.

## Callback requests

Name, phone, email, a day in the next 14, morning, afternoon or evening in the person's own time zone, a note. Consent is required. The field `website` is a trap for bots. The same person asking twice changes their request. 200 a day at most.

Deleted 30 days after someone dealt with it, or after 90 days.

## Routes

| Route | What |
|-------|------|
| `GET /invites/:token` | `{expiresAt, email: {email, proven}, known, channels, connect, creator, prefill}` |
| `POST /invites/:token/email`, `/email/check` | `{email}` gives `{checked, sent}`; `{email, code}` |
| `GET /invites/:token/handles/:handle` | `{username, available}` |
| `POST /invites/:token/youtube` | `{channel}` gives `{handle, channel}` |
| `POST /invites/:token/instagram`, `POST /invites/instagram/finish` | `{url}` to go to; then `{code, state}` gives `{token, connected}` |
| `POST /invites/:token/redeem` | As before, plus `emailCode?`, `offers?`; the answer has `approval` |
| `GET /admin/desk/applications` | Waiting first |
| `POST /admin/desk/applications/:id/approve`, `/decline` | `{reason}` to decline; `{applications, emailed}` |
| `POST /callback-requests` | Public. `{name, phone, email, day, slot, timeZone, note, invite?, consent, website}` |
| `POST /admin/invites` | `{expiresInDays, waitlistId?, email?, name?, country?, instagram?, youtube?}`; the answer and each row of `GET /admin/invites` have `mail: {to, state, problem, sends, sentAt}` or null |
| `POST /admin/invites/:token/send` | `{email?, name?}` |
| `GET /admin/invite-mail/preview?name=` | `{subject, html, text}` |
| `GET /admin/creator-setup` | Which settings are missing for email, Instagram and YouTube, by name only, and the Instagram return address |
| `POST /admin/creator-setup/test-email` | `{email}`; 400 with the reason when it does not go out |
| `GET /admin/callback-requests` | Personal details hidden |
| `POST /admin/callback-requests/:id/status` | `{status}`: `new`, `called`, `closed` |
| `POST /admin/callback-requests/:id/unmask` | `{reason}`, kept in the history |

`GET /admin/desk` has `calls` and `applications`, how many are waiting. See [[concepts/admin-desk]] and [[concepts/personal-data]].

## One account, two sides

Creators are travellers too, on the same account. The `tcc` role means "also has a creator side"; the app decides which side is open.

- Redeeming an invite with the email of an existing traveller checks that account's password and adds the creator side to it. An email that already has a creator page gets 409.
- With a valid token on the request, `email` and `password` are left out, and `refreshToken` in the answer is empty: the app keeps the one it has.
- The person's trips from before are private because a traveller owned them. `openCreatorSide` lists them in `privateTrips` (`admin_controls`) first, so none becomes public with the new role. `isPrivateTrip` in `src/controls/held.ts` is the check: use it wherever trips are shown to others.
- Home airport, hobbies and countries are kept. Countries visited show on the creator page.
