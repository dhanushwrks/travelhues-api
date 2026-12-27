---
title: Creator commerce (v2.0)
tags: [api, commerce, creators, payments, kits, extraction]
sources: [../../../travelhues-v2-db-api-plan.md]
updated: 2026-12-26
---

# Creator commerce (v2.0)

`CommerceModule` (`src/commerce/`). Creators sell services, sell content, share affiliate kits and turn reels into itineraries. Migration: `supabase/migrations/20261213120000_creator_commerce.sql`. Without it (or without Supabase) data lives in `COMMERCE_PATH` (default `commerce.json` next to `STORE_PATH`).

Money is integer **paise** in the database and **rupees** (`…Inr`) in JSON.

## Decisions (13 Dec 2026)

| Topic | Rule |
|---|---|
| Payments | **Mock** for now. `POST /payments/mock/:orderId/confirm` stands in for a gateway webhook. Off in production unless `MOCK_PAYMENTS=on` (`src/commerce/payments.ts`). While payments are closed, `POST /orders` is refused and settings, setup and page responses carry `paymentsOpen: false`, so the app says "Booking opens soon". A real gateway replaces only that step (`markPaid` / `markFailed`). |
| Platform fee | One setting, `commerce_settings.platform_fee_bps` (default 1500 = 15%). Fixed on each order when it is created. Final number not decided yet. |
| Price suggestions | Admin-set `price_bands` per service and follower band; `default` band is the fallback. Creators may charge anything. |
| Kits | Creators paste **their own** affiliate links. TravelHues logs views/clicks; no commission split yet. |
| Accepting | A call, a personalised itinerary and a plan review are **requests**: nothing is agreed until the creator accepts (26 Dec 2026). They have `acceptHours` (24), and for a call at the latest until an hour before it starts. A **Priority DM is accepted by itself**; the creator has to answer within the time they set. |
| Refunds | **100%** when the creator does not accept in time, misses the deadline, declines, or cancels a call. Traveler cancellation after payment is not offered yet. |
| Calls | Creator pastes a meeting link (Google Meet / Teams integration later). |

## Services

Kinds: `dm` (Priority DM), `call` (1:1 video call), `custom_plan` (personalised itinerary), `plan_review`. One row per creator per kind in `creator_services`.

Services are public and bookable only while the creator's `status` is `live` and the profile is not hidden; the owner always sees them. Going live needs one enabled service, and weekly hours when calls are on.

## Order lifecycle

```
pending_payment ──pay──▶ paid ──accept──▶ in_progress ──deliver──▶ delivered ──(traveler or 3 days)──▶ completed
      │     └─────────── dm ───────────────▶   │
      │                   │                    │
      │ 30 min            └──not accepted in time / decline / missed deadline / creator cancels call──▶ refunded (100%)
      ▼
   expired (or cancelled by buyer before paying)
```

- **content**: paid → `completed` at once and written to `content_purchases`, so existing unlock logic keeps working.
- `paid` on a call, custom plan or review means **it waits for the creator's yes** (`isWaiting`). `dueAt` is then the time to accept by; `accept` sets it to the delivery deadline (counted from the yes) or the start of the call. Before the yes: no meeting link, no delivery, and the money does not count as the creator's. Both sides can write. Refund reason when the time runs out: `not_accepted`.
- **dm**: `in_progress` as soon as it is paid; `accept` is refused. The creator's first message marks it `delivered`. Deadline = service `sla_hours` (default 24).
- **custom_plan / plan_review**: `deliver` attaches `{storySlug, itinerarySlug}` or a studio trip `{tripId}` (one is required for custom plans). A trip is given to the buyer as a ₹0 unlock; drafts stay private to the creator and the buyers they were given to.
- **call**: a `held` booking is made at checkout (30 min), still `held` while it waits for the creator (nobody else gets the time), `booked` when they accept. Overlaps are refused (DB exclusion constraint + in-memory check). Completed automatically 24 h after the call ends.
- `OrdersService.sweep()` runs every minute: expires holds, refunds what was not accepted or answered in time, auto-completes. The creator is reminded 6 hours before (or in the last quarter of a shorter time).

## Slots

Weekly hours (`creator_availability.weekly`, `{mon: [{start, end}], …}` in the creator's timezone) minus `availability_blocks`, minus live bookings, capped by the call service's `max_per_day`. Slot length = call duration, step = length + `gap_min`. Slots start at least 2 hours from now and run `horizon_days` ahead (default 21).

## Routes

Public / traveler (signed in unless noted):

| Route | Notes |
|---|---|
| `GET /commerce/settings` | Public. Fee percent and provider. |
| `GET /creators/:username/storefront` | Public. Profile, shelves, stories with itinerary prices, enabled services, published kits, `stats {completedOrders, replyHours}` (median hours from payment to the creator's first message over 90 days; null under 3 orders). Owner also sees drafts and hidden shelves. |
| `GET /creators?ask=dm` | Public. The list of creators; each has `dm {priceInr, slaHours, description}` or null, and the page has `paymentsOpen`. `ask=dm` puts those who take questions first. |
| `GET /creators/:username/slots?days=` | Public. Open call slots. |
| `POST /orders` | `{kind:'content', ref:{storySlug,itemKind,itemId}}` or `{kind:'dm'|'call'|'custom_plan'|'plan_review', creator:'username', details}`. Returns `{order, checkout}`. |
| `POST /payments/mock/:orderId/confirm` | `{outcome:'success'|'failure'}`. Failure keeps the order pending for retry. |
| `GET /me/orders`, `GET /orders/:id` | Buyer or creator. |
| `POST /orders/:id/cancel` | Buyer, before paying. |
| `POST /orders/:id/complete` | Buyer, after delivery. |
| `GET|POST /orders/:id/messages` | Buyer or creator, once paid. `{body, attachments:[{name,url}]}`. |
| `GET /kits/:id` | Public. Logs a view. Items carry `buyPath`, never the raw link. |
| `GET /r/kits/items/:id` | Public. 302 to the creator's affiliate link, logs a click. |
| `GET|POST /trips/:slug/packing`, `POST /trips/:slug/packing/from-kit/:kitId`, `PATCH|DELETE /trips/:slug/packing/:id` | Trip members; viewers can only tick `have`. "Add all" skips books and items already added. |

Details per kind: dm `{question, tripSlug?}`; call `{startsAt, topic?}` (`startsAt` must be one of the slots); custom_plan / plan_review `{tripSlug?, note?, brief:{destination, startDate, days, travellers, vibe[], budget, bookingHelp[]}}`.

Creator studio (`/me/*`, role `tcc`):

| Route | Notes |
|---|---|
| `GET|PATCH /me/creator/settings` | `livesIn` (ISO-2), `timezone`, `onboardingStep`, `coverPreset`, `status` (`live` needs one enabled service, plus hours when calls are on; or `paused`). |
| `GET /me/creator/dashboard` | 7-day stats, needs-you orders, extraction drafts, setup checklist. |
| `GET /me/services`, `PUT /me/services/:kind` | `{enabled, priceInr (≥49), durationMin (call), slaHours, maxPerDay (call), description}`. Each row includes `youGetInr` and `suggestion`. |
| `GET /me/pricing/suggestions?kind=` | Suggested range for the creator's follower band. |
| `GET|PUT /me/availability` | `{timezone, weekly, slotMin, gapMin, horizonDays, maxPerDay}`. Response includes `weeklyCallEstimate` and upcoming blocks. |
| `POST /me/availability/blocks`, `DELETE /me/availability/blocks/:id` | `{startsAt, endsAt, reason}`; response lists clashing booked orders. |
| `GET /me/slots` | The creator's own open slots. |
| `PUT /me/storefront` | `{shelves:[{shelf, hidden, items:[{ref, pinned}]}], coverPreset}`. |
| `GET /me/creator/orders?kind=&status=` | Comma-separated filters; sorted by due time. |
| `POST /me/creator/orders/:id/accept|decline|deliver` | decline `{reason}` refunds 100%; deliver `{message?, itinerary?, tripId?}`. |
| `PUT /me/creator/orders/:id/meeting-link` | `{meetingUrl}` (https). |
| `GET /me/creator/earnings` | available / pending / paid-out, last 7 days, by kind, payouts. |
| `GET|POST /me/kits`, `GET|PATCH|DELETE /me/kits/:id`, `POST /me/kits/:id/publish` | Publish needs `{disclosureAccepted:true}` and one item. Delete archives. |
| `POST /me/kits/:id/items`, `PATCH|DELETE /me/kits/:id/items/:itemId` | Paste `{url}`; title/image come from the page when not given; store name from the host. `position` reorders. |
| `GET|POST /me/extractions`, `GET /me/extractions/:id`, `PATCH /me/extractions/:id/draft`, `POST /me/extractions/:id/published`, `DELETE /me/extractions/:id` | 1–5 Instagram/YouTube links; at most 3 running. Either `POST /me/extractions/:id/story` `{title?, slug?, placeIds?}` builds a new story, one spot per kept place with a resolved location (unknown categories fall back to `sightseeing`) and one `from-reels` itinerary from the draft's days, then marks the job published; or build the story yourself and mark it published with `{storySlug, itinerarySlug}`. |

Admin token:

| Route | Notes |
|---|---|
| `GET|PUT /admin/commerce/settings` | `{platformFeeBps}`. |
| `GET|PUT /admin/price-bands` | Replace the list: `[{kind, followerBand, lowInr, highInr}]`. |
| `PUT /admin/creators/:id/follower-band` | `{followerBand}`. |
| `PUT /admin/invites/:token/prefill` | `{displayName, handle, platform, socialUrl}`. Shown as `creator` on `GET /invites/:token`. |
| `POST /admin/payouts/run` | Records one payout per creator for completed, unpaid orders (nothing is sent while mocked). |
| `POST /internal/extractions/claim`, `POST /internal/extractions/:id/report` | For the travelhues-extractor worker: claim the oldest queued job; report `{status:'running'|'needs_review'|'failed', progress, draft, error}`. |

## Other changes

- Social platforms now include `tiktok` and `x`.
- `GET /invites/:token` adds `creator: {displayName, handle, social}` from the admin prefill.

## Real payments: what we found (26 Dec 2026)

Nothing is built or signed up for. Prices change; read the pages again before deciding.

- Razorpay: 2% for each domestic payment plus 18% GST on that fee, up to 3% for international cards. A normal refund is free, takes 5 to 7 working days and works up to 6 months after the payment, but the first fee is not given back (about 2.36% of the order). Money reaches us after 2 working days.
- A payment can be held (authorised) first and captured when the creator accepts, for at most a few days; one that is never captured goes back by itself. Ask Razorpay whether that covers UPI.
- Route (splitting to creators) needs more than ₹40 lakh of domestic turnover. Until then: collect into our own account and pay creators ourselves.
- Google Play and Apple want their own billing for digital content (ready-made itineraries, Pro). Live 1:1 calls and group trips may use another gateway. Written answers, custom plans and reviews are not clear in either policy: ask before launch.
- GST TCS and TDS on creators' sales: ask an accountant.

## Not done yet

- Real payment gateway, payouts to bank accounts, GST invoices.
- Traveler cancellation and reschedule rules.
- The extractor worker calling `/internal/extractions/*` (the routes exist; `travelhues-extractor` still runs as a CLI).
- Push notifications for new orders, replies and call reminders.
- travelhues-admin screens for fee, price bands, prefill and payouts.

## Referring a creator

`src/referrals`. A signed-in traveler names a creator with a public profile link (never an email or phone number): `GET` and `POST /me/referrals` `{ name, platform, link, note }`, at most 10 a day, one per creator and traveler. Table `creator_referrals` (`20261226120000_creator_referrals.sql`, RLS on, no policies); until it exists the routes answer 503.

`stage` is `sent`, `contacted`, `applied`, `joined` or `closed`. An admin sets contacted and closed (`GET /admin/referrals`, `POST /admin/referrals/:id/status`). Applied and joined are read from the waitlist and the creators' profiles by comparing `linkKey`, so they need the same profile link. No reward is promised anywhere.
