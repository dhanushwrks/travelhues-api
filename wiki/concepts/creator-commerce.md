---
title: Creator commerce (v2.0)
tags: [api, commerce, creators, payments, kits, extraction]
sources: [../../../travelhues-v2-db-api-plan.md]
updated: 2026-12-27
---

# Creator commerce (v2.0)

`CommerceModule` (`src/commerce/`). Creators sell services, sell content, share affiliate kits and turn reels into itineraries. Migrations: `supabase/migrations/20261213120000_creator_commerce.sql` and `20270114120000_creator_shares.sql`. Without it (or without Supabase) data lives in `COMMERCE_PATH` (default `commerce.json` next to `STORE_PATH`).

Money is integer **paise** in the database and **rupees** (`…Inr`) in JSON.

## Decisions (13 Dec 2026)

| Topic | Rule |
|---|---|
| Payments | **Mock** for now. `POST /payments/mock/:orderId/confirm` stands in for a gateway webhook. Off in production unless `MOCK_PAYMENTS=on` (`src/commerce/payments.ts`). While payments are closed, `POST /orders` is refused and settings, setup and page responses carry `paymentsOpen: false`, so the app says "Booking opens soon". A real gateway replaces only that step (`markPaid` / `markFailed`). |
| Creator's share | **85% of what is left after the store or payment fee** (27 Dec 2026). The first 20 founding creators keep **90% for 12 months from the day payments open**. See [Who gets what](#who-gets-what). |
| Price suggestions | Admin-set `price_bands` per service and follower band; `default` band is the fallback. Creators may charge anything. |
| Kits | Creators paste **their own** affiliate links. TravelHues logs views/clicks; no commission split yet. |
| Accepting | A call, a personalised itinerary and a plan review are **requests**: nothing is agreed until the creator accepts (26 Dec 2026). They have `acceptHours` (24), and for a call at the latest until an hour before it starts. A **Priority DM is accepted by itself**; the creator has to answer within the time they set. |
| Refunds | **100%** when the creator does not accept in time, misses the deadline, declines, or cancels a call. Traveler cancellation after payment is not offered yet. |
| Calls | Creator pastes a meeting link (Google Meet / Teams integration later). |

## Who gets what

`src/commerce/shares.ts`. `splitSale(price, paymentFeeBps, shareBps)` is the only place where a price is divided; `CreatorsService.split(creatorId, kind, price)` fills in the fee and the share of today.

```
price ₹499 → payment fee 15% = 74.85 → left 424.15 → creator 85% = 360.53, Travelhues 63.62
```

- **Payment fee**: `commerce_settings.payment_fees`, basis points for each kind of sale (`content`, `trip`, `dm`, `call`, `custom_plan`, `plan_review`). An admin sets them; nothing is in the code. Not set means 0, so until someone fills them in, creators are shown their share of the full price.
- **Standard share**: 100% less `platform_fee_bps` (1500).
- **A share of their own**: rows in `creator_shares` with a reason, and either a start and an end, or `months` from the day payments open. It is looked up by time, so it ends by itself; nothing has to run. A new share ends the one before it at the moment it starts. Rows are kept.
- **Founding** (`reason: 'founding'`): always 90%, 12 months, 20 places. It applies as soon as it is given. The 12 months count from `commerce_settings.payments_opened_at`, also for someone who gets it later. **Until an admin records that day, it has no end.** Recording it does not open payments, and `MOCK_PAYMENTS` does not record it. When its months are over, the place stays taken; it is free again only when an admin ends or replaces the share, or the creator deletes their account.
- **Kept with the sale**: `orders.fee_paise` is all that the creator does not get (payment fee and ours), so price less `fee_paise` is what they are owed everywhere. `payment_fee_paise` and `share_bps` say how it was made up. They are null on orders from before 27 Dec 2026, and nothing about those is worked out again. A paid trip unlock (`template_unlocks`) keeps the same three; unlocks without them count at 80%, as creators were shown then.
- Halves of a paisa go to the creator.
- The fee is an estimate from the settings, fixed when the order is made. With a real gateway, decide whether the fee it reports replaces it.
- **Group trips are apart**: `groupFeeBps` in `studio.service.ts` is 8% of what was collected, with no payment fee. Open question for the owner.

What creators see: `share {sharePercent, standardSharePercent, founding, startsAt, endsAt, months}` in the setup and earnings answers, never the admin's reason. `platformFeePercent` there is 100 less **their own** share, for older apps. Those work out price × (1 − `platformFeePercent`), which is too much once a payment fee is set: use `keepPercent[kind]` (percent of the full price, in the setup answer) instead.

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
- **Files in a dm** (27 Dec 2026): the creator can ask for files while the order is `in_progress` or `delivered` (`details.fileAsk {note, askedAt}`). Asking is not a message, so it does **not** answer the DM, and the **deadline stays as it is**. The traveller can then send up to 5 files for each ask, 20 for one order, each a PDF or picture of up to 10 MB. A file is a message with an attachment `{id, name, mimeType, sizeBytes}`; plain links `{name, url}` stay possible. Files are locked on disk in `plans/` like tickets, and JPEG and PNG lose where they were taken. Both sides open them through a link that works for 10 minutes; after a refund the creator cannot. The traveller can remove a file. They go with the traveller's account, otherwise they stay. `src/commerce/order-files.ts`.
- **Live orders** (28 Dec 2026): `src/commerce/live.service.ts`. `GET /me/orders/live` stays open and sends `hello`, `ping` (every 25 s), `order {order}`, `message {order, message}` and `typing {orderId}`. It closes after 20 minutes and the app opens it again; 6 lines per person, the oldest goes first. The store tells it of every row once it is kept (`CommerceStore.watch`), so nothing has to be sent by hand, and each side gets its own view of the order. The creator hears nothing before the order is paid, and content purchases are left out. It lives in the memory of the **one** API process: with a second process it needs a shared channel. Caddy and `compression` leave it alone because Nest sends `no-transform`.
- **Read and unread**: every order view has `unread` (messages of the other side not read yet), `seenAt` (how far the other side has read) and `last {body, file, mine, at}`. `seen` also settles the bell for that order. Kept in `details.seen`, which is never sent out.
- **custom_plan / plan_review**: `deliver` attaches `{storySlug, itinerarySlug}` or a studio trip `{tripId}` (one is required for custom plans). A trip is given to the buyer as a ₹0 unlock; drafts stay private to the creator and the buyers they were given to.
- **call**: a `held` booking is made at checkout (30 min), still `held` while it waits for the creator (nobody else gets the time), `booked` when they accept. Overlaps are refused (DB exclusion constraint + in-memory check). Completed automatically 24 h after the call ends.
- `OrdersService.sweep()` runs every minute: expires holds, refunds what was not accepted or answered in time, auto-completes. The creator is reminded 6 hours before (or in the last quarter of a shorter time).

## Slots

Weekly hours (`creator_availability.weekly`, `{mon: [{start, end}], …}` in the creator's timezone) minus `availability_blocks`, minus live bookings, capped by the call service's `max_per_day`. Slot length = call duration, step = length + `gap_min`. Slots start at least 2 hours from now and run `horizon_days` ahead (default 21).

## Routes

Public / traveler (signed in unless noted):

| Route | Notes |
|---|---|
| `GET /commerce/settings` | Public. Standard fee percent and provider. |
| `GET /creators/:username/storefront` | Public. Profile, shelves, stories with itinerary prices, enabled services, published kits, `stats {completedOrders, replyHours}` (median hours from payment to the creator's first message over 90 days; null under 3 orders). Owner also sees drafts and hidden shelves. |
| `GET /creators?ask=dm` | Public. The list of creators; each has `dm {priceInr, slaHours, description}` or null, and the page has `paymentsOpen`. `ask=dm` puts those who take questions first. |
| `GET /creators/:username/slots?days=` | Public. Open call slots. |
| `POST /orders` | `{kind:'content', ref:{storySlug,itemKind,itemId}}` or `{kind:'dm'|'call'|'custom_plan'|'plan_review', creator:'username', details}`. Returns `{order, checkout}`. |
| `POST /payments/mock/:orderId/confirm` | `{outcome:'success'|'failure'}`. Failure keeps the order pending for retry. |
| `GET /me/orders`, `GET /orders/:id` | Buyer or creator. |
| `POST /orders/:id/cancel` | Buyer, before paying. |
| `POST /orders/:id/complete` | Buyer, after delivery. |
| `GET|POST /orders/:id/messages` | Buyer or creator, once paid. `{body, id?, attachments:[{name,url}]}`. `id` is a uuid the app makes: the same one again returns the same message, so a retry never sends twice. |
| `GET /me/orders/live` | Server-sent events for the signed-in person, see "Live orders". |
| `POST /orders/:id/typing`, `POST /orders/:id/seen` | 204. Told to the other side only. |
| `POST /orders/:id/files` | Buyer, after the creator asked. The file is the body; its type in `Content-Type`, its name percent-encoded in `X-File-Name`. Returns the message. |
| `DELETE /orders/:id/files/:fileId`, `GET /orders/:id/files/:fileId/link` | Buyer removes; buyer or creator gets a short signed link to `GET /order-files/:id`. |
| `GET /kits/:id` | Public. Logs a view. Items carry `buyPath`, never the raw link. |
| `GET /r/kits/items/:id` | Public. 302 to the creator's affiliate link, logs a click. |
| `GET|POST /trips/:slug/packing`, `POST /trips/:slug/packing/from-kit/:kitId`, `PATCH|DELETE /trips/:slug/packing/:id` | Trip members; viewers can only tick `have`. "Add all" skips books and items already added. |

Details per kind: dm `{question, tripSlug?}`; call `{startsAt, topic?}` (`startsAt` must be one of the slots); custom_plan / plan_review `{tripSlug?, note?, brief:{destination, startDate, days, travellers, vibe[], budget, bookingHelp[]}}`.

Creator studio (`/me/*`, role `tcc`):

| Route | Notes |
|---|---|
| `GET|PATCH /me/creator/settings` | `livesIn` (ISO-2), `timezone`, `onboardingStep`, `coverPreset`, `status` (`live` needs one enabled service, plus hours when calls are on; or `paused`). |
| `GET /me/creator/dashboard` | 7-day stats, needs-you orders, extraction drafts, setup checklist. |
| `GET /me/services`, `PUT /me/services/:kind` | `{enabled, priceInr (≥49), durationMin (call), slaHours, maxPerDay (call), description}`. Each row includes `youGetInr`, `paymentFeeInr`, `sharePercent` (their own) and `suggestion`. |
| `GET /me/pricing/suggestions?kind=` | Suggested range for the creator's follower band. |
| `GET|PUT /me/availability` | `{timezone, weekly, slotMin, gapMin, horizonDays, maxPerDay}`. Response includes `weeklyCallEstimate` and upcoming blocks. |
| `POST /me/availability/blocks`, `DELETE /me/availability/blocks/:id` | `{startsAt, endsAt, reason}`; response lists clashing booked orders. |
| `GET /me/slots` | The creator's own open slots. |
| `PUT /me/storefront` | `{shelves:[{shelf, hidden, items:[{ref, pinned}]}], coverPreset}`. |
| `GET /me/creator/orders?kind=&status=` | Comma-separated filters; sorted by due time. The creator sees `feeInr` and `youGetInr`, and on newer orders `paymentFeeInr`, `travelhuesFeeInr` and `sharePercent`. |
| `POST /me/creator/orders/:id/ask-files` | `{note?}`. Priority DM only. Orders then have `fileAsk {note, askedAt, sent, left, open}`. |
| `POST /me/creator/orders/:id/accept|decline|deliver` | decline `{reason}` refunds 100%; deliver `{message?, itinerary?, tripId?}`. |
| `PUT /me/creator/orders/:id/meeting-link` | `{meetingUrl}` (https). |
| `GET /me/creator/earnings` | available / pending / paid-out, last 7 days, by kind, payouts, `share`. |
| `GET|POST /me/kits`, `GET|PATCH|DELETE /me/kits/:id`, `POST /me/kits/:id/publish` | Publish needs `{disclosureAccepted:true}` and one item. Delete archives. |
| `POST /me/kits/:id/items`, `PATCH|DELETE /me/kits/:id/items/:itemId` | Paste `{url}`; title/image come from the page when not given; store name from the host. `position` reorders. |
| `GET|POST /me/extractions`, `GET /me/extractions/:id`, `PATCH /me/extractions/:id/draft`, `POST /me/extractions/:id/published`, `DELETE /me/extractions/:id` | 1–5 Instagram/YouTube links; at most 3 running. Either `POST /me/extractions/:id/story` `{title?, slug?, placeIds?}` builds a new story, one spot per kept place with a resolved location (unknown categories fall back to `sightseeing`) and one `from-reels` itinerary from the draft's days, then marks the job published; or build the story yourself and mark it published with `{storySlug, itinerarySlug}`. |

Admin token:

| Route | Notes |
|---|---|
| `GET|PUT /admin/commerce/settings` | `{platformFeeBps?, paymentFeeBps?: {call: 236, …}, paymentsOpenedAt?}`; only what is sent changes. `paymentsOpenedAt` is a time, a plain date (that day in India) or null. In the admin history. |
| `GET /admin/creators/:id/share` | The share that counts now, and `shares`: all they were given, with `state` (`waiting`, `active`, `over`), `startsAt`, `endsAt`. |
| `PUT /admin/creators/:id/share` | `{reason: 'founding'}`, or `{sharePercent (50 to 100), reason, startsAt?, endsAt}`. 409 when all 20 places are taken or they have one already. In the admin history. |
| `DELETE /admin/creators/:id/share` | Back to the standard share now. In the admin history. |
| `GET /admin/founding-creators` | `{places, taken, left, sharePercent, months, paymentsOpenedAt, creators}`. |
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
- travelhues-admin screens for a creator's share, payment fees, the day payments open, and prefill.

## Referring a creator

`src/referrals`. A signed-in traveler names a creator with a public profile link (never an email or phone number): `GET` and `POST /me/referrals` `{ name, platform, link, note }`, at most 10 a day, one per creator and traveler. Table `creator_referrals` (`20261226120000_creator_referrals.sql`, RLS on, no policies); until it exists the routes answer 503.

`stage` is `sent`, `contacted`, `applied`, `joined` or `closed`. An admin sets contacted and closed (`GET /admin/referrals`, `POST /admin/referrals/:id/status`). Applied and joined are read from the waitlist and the creators' profiles by comparing `linkKey`, so they need the same profile link. No reward is promised anywhere.
