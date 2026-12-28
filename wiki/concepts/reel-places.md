---
title: Saved places (from reels, and any place in the app)
tags: [api, reels, supadata, gemini, google-places, saved]
sources: [../../../travelhues-wallet-and-reels-plan.md]
updated: 2026-12-28
---

# Saved from reels

`ReelsModule` (`src/reels/`). Any signed-in user pastes a reel link. The API reads it, finds the places day by day and pins them on Google Maps. The user reviews the places and saves them; they show in **Saved**, under their country. This replaces the Python `travelhues-extractor` worker for this use.

Migration: `supabase/migrations/20261214120000_reel_places.sql`. Without it the data lives in `REELS_PATH` (default `reels.json` next to `STORE_PATH`). This store is separate from commerce, so a missing reels migration does not affect commerce.

## Pipeline (one job per reel URL, shared by every user)

| Status | Step | Service |
|---|---|---|
| `reading` | Caption, author, thumbnail, duration; then the transcript with `mode=auto` (own captions, else AI). A 202 job id is polled (up to 3 min). A 206 means no transcript, so the caption alone is used. | Supadata `GET /v1/metadata`, `GET /v1/transcript`, `GET /v1/transcript/{jobId}` |
| `finding` | Country (ISO-2), destination, and days → places (name, category, area, quote, second in the reel, tip). JSON-schema output. The caption and transcript are passed as data, not instructions. | Gemini `generateContent` (`GEMINI_MODEL`, default `gemini-flash-latest`; 2.5 Flash is closed to new keys). `GEMINI_BACKUP_MODEL` is asked when that fails or is silent for 45 seconds |
| `pinning` | Geocode the destination once. Text-search each place with `regionCode` and a 50 km bias, top 3. Auto-pick the top result when its name shares at least 60% of the words and it is in the same country; otherwise the user chooses. | Google Places (New) `places:searchText` with `GOOGLE_MAPS_SERVER_KEY` |
| `ready` / `failed` | Waiting saved reels move to `review` or `failed`. | |

- The analysis is cached per normalized URL (`reel_sources.url_key`, e.g. `instagram:C9abc`) for 30 days. A second user saving the same reel costs nothing.
- Runs in the API process, 3 at a time. Unfinished jobs resume on restart.
- Retryable errors (Supadata 429/5xx, Gemini 429/5xx) retry up to 3 times with growing waits. A new try keeps the caption and transcript it already has, so Supadata is paid once. After that a person can try again by hand: up to 10 tries in all, then once a day. A 429 from Gemini is logged with the name of the limit. Private, missing or empty reels fail at once with a clear message.
- `reel_sources.cost` records Supadata credits (estimated), Gemini tokens and Places calls.

## Routes (signed in)

| Route | Notes |
|---|---|
| `POST /me/reels` | `{url}`: Instagram reel/post, YouTube (Shorts), TikTok, X. Returns the saved reel with `status` (`processing` / `review` / `saved` / `failed`) and `progress {stage, percent}`. Re-adding a reel returns the existing one. The link is always kept, up to 100 a day. Places are looked for in 10 reels a day (creators 30, second tries included); past that, or without the Supadata or Gemini keys, the reel is `failed` with the reason in `error` and `canRetry`, and posting it again tries again. |
| `GET /me/reels`, `GET /me/reels/:id` | Every reel, with `caption`, `countryName` (our name for `country`, empty until it is read), `found`, `kept` and `canRetry`. The detail adds `summary` and `days[].places[]` with `key`, `name`, `category`, `area`, `quote`, `atSecond`, `tip`, `match`, `options[]` (`placeId`, `name`, `address`, `city`, `country`, `lat`, `lng`, `rating`, `ratingCount`, `mapsUrl`, `photoPath`), `needsChoice`, `notFound`, `savedPlaceId` (the one of them this person saved). |
| `POST /me/reels/:id/save` | `{places:[{key, placeId|null}]}`; with no body, saves every auto-picked match. `placeId` must be the match or one of the options. Places already saved are skipped (one per Google place per user). |
| `DELETE /me/reels/:id` | Removes the reel and the places saved from it. |
| `GET /me/saved/countries` | `[{country, places, reels}]` for the country chips. |
| `GET /me/saved/reels?country=TH` | Saved reels with `days[].places[]`. |
| `GET /me/saved/places?country=TH` | Flat list, for the map. |
| `POST /me/saved/places` | Any place for later. `{name, category, place, destination, placeId?, lat?, lng?, address?, mapsUrl?}`, where `place` is the town and `destination` the country. Saving it again gives the one already kept. See below. |
| `PATCH /me/saved/places/:id` | `{note}`. `DELETE` removes one place. |
| `GET /places/photo?name=places/…/photos/…&w=800` | Public. 302 to the Google photo, without exposing the key. |

## Any place for later

The hearts in the app use `POST /me/saved/places` and the same `saved_places` table, with `saved_reel_id` empty. No migration.

- Same place: the same Google id, else the same name in the same town.
- A card without a Google id is searched on Google once and takes the result only when its name clearly matches.
- With no match but its own coordinates, it is kept under an id of ours (`own:`). With neither, such as a boat tour, it is kept under its town (`town:`). Both come back with an empty `googlePlaceId`, and a `town:` one without `lat` and `lng`, so no map shows a made-up spot. A place in a town we cannot find is refused.
- Google's rating and photo are not stored. The app reads them live. A partner's price is not stored either.
- `countryName` is our name for the country ("Korea"), the one trips use.
- Limits for each person: 1,000 places, 150 new ones a day.

## Env

`SUPADATA_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL` (optional), `GOOGLE_MAPS_SERVER_KEY` (needs Places API (New) text search and photos).

## Not done yet

- Creator Extract still uses `extraction_jobs` and the worker routes. It should take its draft from `reel_sources` instead.
- Admin view of daily spend from `reel_sources.cost`.
- Google sometimes returns the local name (e.g. "Wat Tham Suea" for "Tiger Cave Temple"). Those reach the user as a choice instead of an auto-pick.
