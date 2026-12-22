---
title: Trip planner and creator studio
tags: [api, planner, studio]
sources: [Design canvas "TravelHues traveler and creator app mock", rounds 5 and 6]
updated: 2026-12-21
---

# Trip planner and creator studio

Module: `src/planner/` (`PlannerModule`). Migration: `supabase/migrations/20261221120000_trip_planner.sql`. JSON fallback via `PLANNER_PATH` (defaults to `planner.json` next to `STORE_PATH`). Money is integer paise in rows and rupees in JSON.

## Traveler side

A traveler answers five questions (place, month and length, who and how many, budget / pace / interests, how to plan) and gets a **plan** (`trip_plans`) in one of three modes:

| Mode | Source |
|------|--------|
| `creator` | A **trip template** (`trip_templates`). Paid creator templates must be unlocked first (`template_unlocks`, mock payment). |
| `ai` | `POST /planner/drafts` preview from the destination catalog, with nights per stop adjustable. Rule-based, not a model call. |
| `self` | Flights (attached / to book / skip), then stays per stop (booked by the traveler or partner deals), then days. |

Items can carry a Google place (`place_id`, `lat`, `lng`, `address`, `maps_url`, `photo_name`) and the traveler's own `note`; files are indexed in `trip_plan_files` and stored on disk under `TRIP_FILES_DIR/plans` (migration `20261222120000_planner_places_files.sql`). The before-you-go list is built from [entry-rules.md](entry-rules.md).

A plan has **stops** (`trip_plan_stops`: place, nights, stay), **items** per day (`trip_plan_items`: kind, time, price, booking state `none / to_book / booked / attached`, partner, confirmation, source) and **checks** (`trip_plan_checks`: visa, insurance, forex). Changing a stop's nights reflows stay, move and flight-home items. Flight out and home are booked together.

Partner offers, quotes and day picks come from `planner.catalog.ts` and are **sample data** (no invented ratings or save counts) (responses carry `sample: true`); booking only records the state and partner name, it does not call a partner.

### Routes

| Route | Auth | Purpose |
|-------|------|---------|
| `GET /planner/destinations` | guest | Destination presets with stops and airports |
| `GET /planner/catalog?country&source&mood&q` | guest | Template cards; `source` All / TravelHues / Creators |
| `GET /planner/templates/:id` | optional | Detail; days after `freeDays` locked until unlocked |
| `POST /planner/templates/:id/unlock` | user | Mock unlock |
| `POST /planner/drafts` | guest | AI-mode preview |
| `GET /planner/places?place&q` | guest | Built-in places (fallback list) |
| `GET /plans/:id/places?day&q` | user | Google Places text search biased to that day's stop (`source: google`); falls back to the built-in list (`source: catalog`) when Google is not set up or fails. 60 searches a minute per user |
| `POST /plans/:id/items/:itemId/files`, `DELETE .../files/:fileId` | user | Tickets and vouchers (`{fileName, dataUrl}`; PDF / JPEG / PNG / WebP / HEIC, 8 MB, 8 per item). A file on an item marks it `attached` |
| `GET /plans/:id/files/:fileId/link`, `GET /plan-files/:id?exp&sig` | user / signed | 10-minute signed link to open a file |
| `GET /planner/entry` | optional | Visa and entry rules, see [entry-rules.md](entry-rules.md) |
| `GET /me/plans`, `POST /plans`, `GET/DELETE /plans/:id` | user | Plans |
| `PATCH /plans/:id/stops/:stopId` | user | Nights |
| `POST /plans/:id/items`, `PATCH/DELETE /plans/:id/items/:itemId` | user | Items and booking state |
| `GET /plans/:id/items/:itemId/quotes` | user | Three partner quotes |
| `GET /plans/:id/days/:day/offers` | user | Picks near the stay, offers by tab |
| `PATCH /plans/:id/checks/:checkId` | user | Before-you-go list |
| `GET /creators/:username/page` | guest | Public storefront in the creator's section order |
| `GET /group-trips/:slug`, `POST /group-trips/:slug/join` | guest / user | Group trip and mock deposit |

The detail response for a template spreads the card and then sets `days` to the day list, so clients count days from that list.

## Thailand launch seed

`scripts/seed-thailand-creators.mjs` (run on the API box with `node --env-file=.env`, then `pm2 reload`) creates the test creators `ploy-suwan` and `rohan-iyer` (`@seed.travelhues.app`, random unsaved passwords; not real people) and upserts five free, live Thailand trips with stable ids for them and `arun-patel`. Trips are free because paid unlocks need `MOCK_PAYMENTS=on` until real payments exist.

## Creator studio

`/me/studio/*`, behind `UserGuard` + `CreatorGuard` (role `tcc`).

| Route | Purpose |
|-------|---------|
| `GET /me/studio` | Stats, earnings and "needs you" to-dos (DMs, calls, custom plans from commerce orders; brand offers; group trips; drafts) |
| `GET /me/studio/setup` | Guided setup progress: `{status, seen, steps [{key, done}], done, total, platformFeePercent, paymentsOpen}`. Keys: `page`, `services`, `hours` (only when calls are on), `promo`, `trip`, `live` |
| `GET /me/studio/earnings` | Rows by source: unlocks (80% to creator), calls, DMs, custom plans, group trips (less 8% fee); booking and product commissions read 0 until partner reports exist |
| `GET /me/studio/builder/presets[/:name]`, `GET /me/studio/builder/catalog?place` | Build-a-trip presets (stay options A / B / own affiliate link) and day catalog |
| `GET/POST /me/studio/trips`, `GET/PATCH /me/studio/trips/:id` | Templates: create, price, free days, publish / draft / archive |
| `GET/POST /me/studio/groups`, `GET/PATCH /me/studio/groups/:id` | Group trips (`group_trips`, `group_trip_signups`): seats, price, deposit %, inclusions, cancellation policy |
| `GET/POST /me/studio/products`, `PATCH/DELETE /me/studio/products/:id` | Promo items: the creator's own affiliate links (`creator_products`), listed / hidden, 7-day boost (mock). `POST {url}` reads the name from the shop page and refuses private hosts; `PATCH` also takes `title`, `category` |
| `GET /me/studio/offers`, `POST /me/studio/offers/:id/accept\|decline` | Brand offers (`brand_offers`); two sample offers are seeded on first visit |
| `GET/PUT /me/studio/storefront` | Section order, hidden sections, featured trip, reel → trip links (`storefront_layouts`) |

Public page: `GET /creators/:username/page` returns the storefront in the creator's section order with `services` (live creators only), `nextCall`, `stats`, `paymentsOpen`, trips, group trips and `gear`. Gear carries `openPath` (`GET /r/products/:id`, a 302 that counts a click), never the raw link. Hidden creators return 404. The app uses these studio products and layout as the storefront; the commerce kits and shelves are not used by the mobile app.

All new tables have RLS on with no policies; only the API's service key reads them.

## Tests

`src/planner/plan-builder.spec.ts`, `src/planner/planner.http.spec.ts` (self plan with reflow and booking; creator build → unlock → plan → group join → products → offers → storefront → earnings; a new creator from an empty page to a paid DM, call and custom plan).

## Related

- [creator-commerce.md](creator-commerce.md) — orders behind calls, DMs and custom plans
- Mobile screens: `travelhues-mapp/wiki/concepts/planner-screens.md`
