# Wiki log (travelhues-api)

## [2026-10-02] bootstrap | LLM Wiki layout

Initialized wiki; linked to travelhues-app `seed/backend-api-performance.md` via app wiki sources when ingested.

## [2026-12-03] feature | Hues ads

Added `hue-ads` module: public `GET /ads/hues`, admin CRUD under `/admin/hue-ads` (archive instead of delete so seeded ads are not recreated), `hue_ads` table migration, and six stock-image seed ads. Web, mobile and admin consume it; an empty list means no ads, built-in defaults are used only when the endpoint is unreachable.

## [2026-12-03] feature | Trip collaboration

Added `trips` and `trip-access` modules. A personal-trip owner can add up to two travellers by `@username` as `editor` (edit story, spots, itineraries, reservations, files) or `viewer` (read-only, may still add expenses). Reservations (flight, stay, event) take attachments stored under `TRIP_FILES_DIR` and served through short-lived HMAC-signed links. Shared expenses record who paid and the split (equal, quantity, percent, custom amount) with largest-remainder rounding, plus balances, suggested settle-up transfers and recorded settlements. Existing story endpoints now allow editors via `AdminService.requireEditable`; archive stays owner-only. Persisted in `trip_*` tables (migration `20261203120000_trip_collaboration.sql`) with a JSON-file fallback.

## [2026-12-04] feature | Affiliate listings near spots

Added `listings` module: admin-curated stays and activities from the TravelHues affiliate account, shown as "similar / nearby" cards under creator spots. Public `GET /listings/nearby` (haversine radius, ranked by distance, shared tags and priority, grouped into `stays` and `activities`), `POST /listings/events` for impressions, and `GET /r/listings/:id/book` which logs a click and tags the partner link. Admin CRUD and analytics under `/admin/listings`. Migration `20261204120000_listings.sql`; seven Thailand starter listings seed as drafts with placeholder links. Provider boundary for a later Booking.com Demand API source is the `nearby` result shape. The endpoint takes coordinates, not a spot id, so locked spots never leak a position.

## [2026-12-13] feature | Own hues and Google Maps proxy

Added `GET /me/glimpses` (creator only) and the `maps` module: `GET /maps/places`, `GET /maps/places/:id` (signed in) and `POST /maps/route` (guests allowed), so the mobile app needs no unrestricted web-service key. Calls use `GOOGLE_MAPS_SERVER_KEY`; per-minute limits are held in memory, keyed by user or, for guests, by the address Caddy forwards. Deployed 2026-12-13.
