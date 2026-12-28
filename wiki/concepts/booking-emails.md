---
title: Bookings by email
tags: [api, planner, email]
updated: 2026-12-28
---

# Bookings by email

A traveler forwards a confirmation to `reservations@travelhues.in`. We read it, and the app asks them to confirm. Nothing goes on a trip by itself. Code: `src/booking-mail/`, `cloudflare/booking-mail/`.

## The way in

1. Cloudflare Email Routing gives the email to the `booking-mail` Worker. Every other address of the domain goes elsewhere.
2. The Worker posts the raw email to `POST /inbound/booking-emails` with the sender checks Cloudflare made, signed with `BOOKING_MAIL_SECRET` and a time (five minutes). It tries three times, then the sender gets a bounce.
3. The API keeps the email as an encrypted file under `TRIP_FILES_DIR/booking-emails` (see [personal-data.md](personal-data.md)), answers, and reads it in the background. When the AI does not answer it tries again after 1, 5, 15, 60 and 180 minutes.

Off unless `BOOKING_MAIL_ADDRESS` and `BOOKING_MAIL_SECRET` are both set; `address` is then empty and the app offers nothing.

## Who may send

- Cloudflare must have found the sender real: DMARC passes for the From domain, or, when the domain has no policy, its own DKIM signature does. Only Cloudflare's first `Authentication-Results` counts (`sender.ts`).
- **An account's email is not proof by itself.** Signing up with a password creates a confirmed account without checking the address, so anyone could register someone else's and receive their bookings.
- An address is proven when Google or Apple vouches for it on the account, or when an email from it carries the account's personal code (`TH-` and 8 letters). The code also ties a work address to the account. The newest proof wins. Kept in `booking_senders`.
- An email from an account's address that is not proven is held unread for 72 hours. From anyone else nothing is kept.

## Reading and matching

`mime.ts` reads the raw email without a library: plain or HTML text without links, PDFs and pictures, calendar entries, emails forwarded as attachments. `TripAi.mailBookings` returns the same booking facts as the reader in a trip, a country for each, and whether it is a change or cancellation. Links are never opened.

A trip fits when at least half of the dates fall on it, give or take a day, and no other country is named. One that fits is suggested; several or none is a question. When none fits and we can plan the place, `newTrip` has the answers to start one, with every country the bookings name (`countries`). A flight that lands a day or more later keeps `arriveDay`. A booking with the same code already on a trip is a `duplicate`, or what a change replaces (`existing`).

Trips that are over work the same: they fit by their dates, tickets are saved on their days, and a ticket from before a past trip can move its start. `newTrip` also offers a trip that is over, up to ten years back. The AI keeps the year on the ticket; without one it counts from the day the booking was made.

Automatic forwarding rules (such as Gmail's) do not work: those emails come from the hotel, not the traveler.

## What is kept

| What | How long |
|------|----------|
| The raw email and what was read from it, not answered | 30 days |
| The same, once added or dismissed | 1 hour, for an undo |
| The row without contents, to know the email again | 30 days |
| Unproven sender | 72 hours |

At most 20 emails a day for one person, 12 MB each. They do not use up AI questions.

## Routes

| Route | Who | What |
|-------|-----|------|
| `POST /inbound/booking-emails` | the Worker | A raw email |
| `GET /me/found-bookings` | user | `{address, sendFrom, proven, code, alsoFrom, reading, items}` |
| `GET /me/found-bookings/:id?planId=` | user | One, with days for another trip |
| `POST /me/found-bookings/:id/confirm` | user | `{planId, startDate?, bookings}` → as `POST /plans/:id/bookings`, with `undo`. A booking with `itemId` replaces that item |
| `DELETE /me/found-bookings/:id` | user | Dismiss |
| `POST /me/found-bookings/:id/reopen` | user | Bring back within the hour |
| `DELETE /me/found-bookings/senders/:address` | user | Forget a proven address |
| `GET /admin/booking-emails` | admin | Counts only |

Migration `20270101120000_booking_emails.sql`, to apply before deploying.

See also [trip-planner.md](trip-planner.md).
