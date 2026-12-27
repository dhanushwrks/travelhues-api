# travelhues-api

NestJS TypeScript API for Travelhues.

## Project wiki

Dev dictionary: [`wiki/index.md`](wiki/index.md) (schema: [`wiki/SCHEMA.md`](wiki/SCHEMA.md), raw: [`raw/`](raw/)). It serves the same story, spot, and itinerary shape the mobile app reads.

## Run

```bash
npm install
npm run start:dev
```

The API listens on port 4000, on every network interface.

## Deploy

The box is one `t4g.micro` in `ap-south-1`, defined in `infra/ec2.yaml`. `scripts/ec2-bootstrap.sh` installs Node 22 and PM2. `scripts/deploy.sh` builds and reloads the process. Do not commit `.env`.

Copy `.env.example` to `.env` and set `ADMIN_TOKEN` plus the Supabase URL and keys before starting. For the admin site also set `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` (from `node scripts/admin-password.mjs`). `POST /admin/login` gives a pass for 12 hours; admin routes expect it, or `ADMIN_TOKEN` from a script, as `Authorization: Bearer <token>`.

Uploads are on the server's disk, with a locked copy in a private bucket when `FILE_BACKUP=on`. After losing the server: `npm run files:restore`, see [`wiki/concepts/upload-backup.md`](wiki/concepts/upload-backup.md). `npm run files:unused` lists pictures nothing uses any more, see [`wiki/concepts/personal-data.md`](wiki/concepts/personal-data.md).

Content and settings live in Supabase. Apply `supabase/migrations/20260928124017_content_schema.sql` in the SQL editor before the first start. The first start seeds the Thailand story. A `STORE_PATH` override keeps tests on a local JSON file.

## Routes

- `GET /`
- `GET /settings`
- `GET /stories`
- `GET /stories/:slug` (includes `highlightVideoUrl` / `highlightStreamUrl` when a linked hue exists)
- `GET /stories/:slug/itineraries/:itinerarySlug`
- `GET /glimpses?country=&storySlug=&limit=` (optional filters; `streamUrl` for HLS hues)
- `GET /creators/:username`
- `GET /me/glimpses` (creator only: all your own hues, newest first)
- Google Maps proxy, using `GOOGLE_MAPS_SERVER_KEY` (without it these answer 503):
  - `GET /maps/places?input=&countries=TH,IN` (signed in; cities and regions, returns `[{id, name, detail}]`)
  - `GET /maps/places/:id` (signed in; returns `{name, country, lat, lng}`)
  - `POST /maps/route` with `{points: [{lat, lng}], mode}` (guests allowed; 2 to 27 points; `mode` is `walk`, `cycle`, `cab`, `public` or `self_drive`; returns `{path, durationSeconds, distanceM, legs}`, `path` empty when there is no route)
- `GET /admin/settings` and `PUT /admin/settings`
- `GET /admin/stories`, `POST /admin/stories`, `GET|PUT|DELETE /admin/stories/:slug`
- Spot and itinerary writes live under `/admin/stories/:slug/spots` and `/admin/stories/:slug/itineraries`
- Flight deals: `GET /flight-deals`, `GET /flight-deals/:id`, `POST /flight-deals/:id/events`, `GET /r/flight-deals/:id/book`
- Admin flight deals: `GET|POST /admin/flight-deals`, `PATCH /admin/flight-deals/:id`, `POST /admin/flight-deals/import`, `GET /admin/flight-deals/analytics`
- Apply `supabase/migrations/20261002140000_flight_deals.sql` for deals, events, `profiles.home_airport`, purchase attribution
- Affiliate stays and activities (similar / nearby cards under spots): public `GET /listings/nearby?lat&lng&tags&radiusKm&limit`, `POST /listings/events`, `GET /r/listings/:id/book?spot&s` (302, logs a click, adds the tracking id); admin `GET|POST /admin/listings`, `PATCH /admin/listings/:id`, `POST /admin/listings/:id/archive`, `GET /admin/listings/analytics`. Starter listings seed as drafts.
- Hues ads (one sponsored slide after every 3 hues): public `GET /ads/hues`; admin `GET|POST /admin/hue-ads`, `PATCH /admin/hue-ads/:id`, `POST /admin/hue-ads/:id/archive`. Stock-image ads are seeded on first start.
- Apply `supabase/migrations/20261203150000_hue_ads.sql` for the `hue_ads` table
- Trip collaboration (all need a signed-in user; roles are owner, editor, viewer, and an owner can add at most 2 travellers):
  - `GET /trips/:slug` (role, travellers, owner)
  - `POST /trips/:slug/members` (`{username, role}`), `PATCH|DELETE /trips/:slug/members/:userId` (a traveller may remove themselves; blocked while they appear in expenses)
  - `GET|POST /trips/:slug/reservations`, `PUT|DELETE /trips/:slug/reservations/:id`
  - `POST /trips/:slug/reservations/:id/attachments` (`{fileName, dataUrl}`, 8 MB), `DELETE .../attachments/:attachmentId`, `GET /trips/:slug/attachments/:attachmentId/link` (returns a signed URL), `GET /trip-files/:id?exp&sig` (signed download)
  - `GET|POST /trips/:slug/expenses`, `PUT|DELETE /trips/:slug/expenses/:id` (split modes `equal`, `quantity`, `percent`, `amount`; response carries balances and suggested transfers)
  - `POST /trips/:slug/settlements`, `DELETE /trips/:slug/settlements/:id`
- Saved from reels: `POST /me/reels` reads a reel (Supadata), finds day-wise places (Gemini) and pins them (Google Places); saved places are grouped by country under `/me/saved/*`. `POST /me/saved/places` keeps any stay, food, activity or sight for later. Needs `SUPADATA_API_KEY` and `GEMINI_API_KEY`. Apply `supabase/migrations/20261214120000_reel_places.sql`; without it data falls back to `REELS_PATH`. Details in [`wiki/concepts/reel-places.md`](wiki/concepts/reel-places.md).
- Trip planner and creator studio: trip plans from a few questions (creator trip, AI agent or self-planned; the agent and the booking reader need `GEMINI_API_KEY`, without it a built-in draft is used) with bookable items, and creator routes under `/me/studio/*` for trips, group trips, products, brand offers and storefront layout. Booking partners go through `src/partners` ([`wiki/concepts/partner-links.md`](wiki/concepts/partner-links.md), migration `20261225120000_partner_links.sql`). Payments are **mock**. Apply `supabase/migrations/20261221120000_trip_planner.sql`, `20261222120000_planner_places_files.sql` and `20261223120000_easy_trip_planning.sql`; without it data falls back to `PLANNER_PATH` (default `planner.json` next to `STORE_PATH`). Details in [`wiki/concepts/trip-planner.md`](wiki/concepts/trip-planner.md).
- Best places of the month: a weekly job writes guides from open sources and serves them at `GET /planner/month-guides`. Needs `GEMINI_API_KEY` and `MONTH_GUIDES=on`; set `GUIDES_USER_AGENT` too. Apply `supabase/migrations/20270104120000_month_guides.sql` first. Details in [`wiki/concepts/month-guides.md`](wiki/concepts/month-guides.md).
- Notifications: the inbox behind the bell, `GET /me/notifications` and `POST /me/notifications/read`. Apply `supabase/migrations/20270105120000_notifications.sql` first; until then the inbox is empty and everything else works. No settings. Events and rules in [`wiki/concepts/notifications.md`](wiki/concepts/notifications.md).
- Pages about places, countries and the states of India: researched guides in `content/`, served under `/planner/guide/*`. After editing a file run `node scripts/check-place-guides.mjs`. Details in [`wiki/concepts/place-pages.md`](wiki/concepts/place-pages.md).
- Creator commerce (v2.0): services, availability and call slots, orders with **mock payments** and refunds, storefront, affiliate kits, trip packing lists, reel extraction jobs. Full route list in [`wiki/concepts/creator-commerce.md`](wiki/concepts/creator-commerce.md). Apply `supabase/migrations/20261213120000_creator_commerce.sql` (without it data falls back to `COMMERCE_PATH`, default `commerce.json` next to `STORE_PATH`) and `20270114120000_creator_shares.sql` (each creator's share; before the deploy). Mock payment confirmation is refused when `NODE_ENV=production` unless `MOCK_PAYMENTS=on`.
- Apply `supabase/migrations/20261203120000_trip_collaboration.sql` for the `trip_*` tables. Without it the API falls back to a JSON file (`TRIPS_PATH`, default next to `STORE_PATH`). Optional env: `TRIP_FILES_DIR` (attachment folder, default next to `STORE_PATH`; keep it on persistent disk), `FILE_KEY` (locks uploads, see [`wiki/concepts/personal-data.md`](wiki/concepts/personal-data.md)), `TRIP_FILE_SECRET` (signs download links; falls back to `SUPABASE_SECRET_KEY`, then `ADMIN_TOKEN`)
