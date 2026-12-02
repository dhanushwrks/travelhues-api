# Wiki log (travelhues-api)

## [2026-10-02] bootstrap | LLM Wiki layout

Initialized wiki; linked to travelhues-app `seed/backend-api-performance.md` via app wiki sources when ingested.

## [2026-12-03] feature | Hues ads

Added `hue-ads` module: public `GET /ads/hues`, admin CRUD under `/admin/hue-ads` (archive instead of delete so seeded ads are not recreated), `hue_ads` table migration, and six stock-image seed ads. Web, mobile and admin consume it; an empty list means no ads, built-in defaults are used only when the endpoint is unreachable.

## [2026-12-03] feature | Trip collaboration

Added `trips` and `trip-access` modules. A personal-trip owner can add up to two travellers by `@username` as `editor` (edit story, spots, itineraries, reservations, files) or `viewer` (read-only, may still add expenses). Reservations (flight, stay, event) take attachments stored under `TRIP_FILES_DIR` and served through short-lived HMAC-signed links. Shared expenses record who paid and the split (equal, quantity, percent, custom amount) with largest-remainder rounding, plus balances, suggested settle-up transfers and recorded settlements. Existing story endpoints now allow editors via `AdminService.requireEditable`; archive stays owner-only. Persisted in `trip_*` tables (migration `20261203120000_trip_collaboration.sql`) with a JSON-file fallback.
