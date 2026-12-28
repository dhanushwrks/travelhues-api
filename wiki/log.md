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

## [2026-12-13] feature | Creator commerce (v2.0)

Added `commerce` module and migration `20261213120000_creator_commerce.sql` for the v2.0 creator app: creator services with admin-set price bands and a platform-fee setting (15% default), weekly availability with blocks and computed call slots, orders for content and services with mock payments, 100% refunds on creator decline / missed deadline / cancelled call, order messages, recorded payouts, storefront settings, affiliate kits with logged redirects and a per-trip packing list, and reel extraction jobs with worker routes. Existing purchases migrate into `orders`; paid content orders still write `content_purchases`. Invite preview gains the admin prefill (name, handle, one social link); `tiktok` and `x` social links allowed. JSON-file fallback via `COMMERCE_PATH`. Details: [concepts/creator-commerce.md](concepts/creator-commerce.md). Not deployed.

## [2026-12-13] feature | Reel draft to story, storefront stats

Added `POST /me/extractions/:id/story`: builds a story, spots and a `from-reels` itinerary from a reviewed `reel_extraction/1.1` draft (`src/commerce/draft-story.ts`), rolling the story back if a spot or itinerary fails. Storefront responses gain `stats {completedOrders, replyHours}`. Migration `20261213120000_creator_commerce.sql` applied to the travelhues Supabase project.

## [2026-12-14] feature | Saved from reels

Added `reels` module and migration `20261214120000_reel_places.sql`. A signed-in user posts a reel link; the API reads it with Supadata (metadata + transcript, polling async jobs), asks Gemini for day-wise places as forced JSON, pins each with Google Places text search (auto-pick on a clear name match in the same country, otherwise the user chooses), and saves the chosen places per user, grouped by country for Saved → From reels. Analyses are cached per reel URL for 30 days and shared across users. In-process queue (3 at a time) with retries and resume on restart; JSON fallback via `REELS_PATH`. Photo proxy at `GET /places/photo`. Details: [concepts/reel-places.md](concepts/reel-places.md). Not deployed. Migration applied to the travelhues Supabase project on 2026-12-13 via MCP (recorded as `reel_places`).

## [2026-12-21] feature | Trip planner and creator studio

Added `planner` module and migration `20261221120000_trip_planner.sql` (trip templates and unlocks, trip plans with stops / items / checks, group trips and sign-ups, creator products, brand offers, storefront layouts) for the round 5 and 6 app design. Traveler routes under `/planner/*`, `/plans/*`, `/me/plans`, `/group-trips/*`, `/creators/:username/page`; creator routes under `/me/studio/*`. Partner offers, quotes, brand offers, unlocks, deposits and boosts are mock or sample data. JSON fallback via `PLANNER_PATH`. Details: [concepts/trip-planner.md](concepts/trip-planner.md). Migration applied to the travelhues Supabase project on 2026-12-21 through the SQL Editor (not recorded in its migration history). Deployed 2026-12-21 with creator commerce and reels; mock payments stay off until `MOCK_PAYMENTS=on`, and reels needs `SUPADATA_API_KEY` / `GEMINI_API_KEY` on the box (not set yet).

## [2026-12-21] feature | Thailand-first traveler flow

Planner plans now use Google Places for day items (`GET /plans/:id/places`, biased to the day's stop, built-in fallback), keep tickets and vouchers per item (`trip_plan_files`, signed links) and booking notes, and build the before-you-go list from `src/planner/entry-rules.ts` (Thailand for Indian passports: 30-day visa exemption from 15 September 2026, TDAC, proof of funds; checked 2026-12-21). `GET /planner/entry` serves the rules. Upload checks moved to `src/http/uploads.ts` (shared with trip reservations). Thailand is first among destinations; Chiang Mai, Pai, Phuket, Koh Samui, Koh Lanta and Ayutthaya added to the built-in places; invented ratings and save counts removed. Migration `20261222120000_planner_places_files.sql`. Seed `scripts/seed-thailand-creators.mjs`. Details: [concepts/entry-rules.md](concepts/entry-rules.md), [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-22] fix | Google places with long photo names; draft matches the saved plan

Found testing on a phone. `POST /plans/:id/items` refused places whose Google photo name passed 400 characters; the photo and maps link are now optional extras that are dropped when malformed or over 2,000 characters. The AI draft preview and the saved plan pick day spots through one helper, so they match.

## [2026-12-22] feature | Creator setup and public storefront

Added `GET /me/studio/setup` and `GET /r/products/:id`; `GET /creators/:username/page` now carries services, next call, stats and `paymentsOpen`. Services show only for live creators; going live with calls on needs hours. Orders are refused while payments are closed. Custom plans can be delivered as a studio trip. Bio is optional when redeeming an invite. No migration. Deployed 22 December.

## [2026-12-22] feature | Easier trip planning

Answers now hold specific or flexible dates, areas, adults / children / infants, Luxury (was Splurge) and the traveler's own description. New trip agent (`trip-ai.ts`) writes and edits itineraries, suggests ideas for a day and reads booking confirmations, with a built-in fallback. New routes for areas, sample flights and stays with Skyscanner / Booking.com links, booking reader, search before a plan exists, day ideas, commutes, route and dates. Plans no longer start with invented stays or flights. `GeminiClient.generate` added with a backup model. Migration `20261223120000_easy_trip_planning.sql` (applied to the travelhues Supabase project on 2026-12-22 via MCP). The box needs `GEMINI_API_KEY`. Details: [concepts/trip-planner.md](concepts/trip-planner.md). Not deployed.

## [2026-12-22] fix | Plan map always opens on a real place

Plans whose items had no Google place showed a drawn map in the app. Stops now return `lat` / `lng` (fixed for the 50 known areas, looked up and remembered for typed places) and creator-template places are pinned when a plan is saved. No schema change. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-22] feature | One trip for bookings, partners and the assistant

Plans can be shared by invite link or code with editors and viewers, with a public page that leaves out bookings. New trip assistant proposes changes the traveler ticks and can undo; the booking reader takes several bookings from one message and files each on its day; a sentence fills the start screen. Migration `20261224120000_plan_sharing.sql` (applied to the travelhues Supabase project on 2026-12-22 via MCP, as `plan_sharing`). Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-22] fix | Assistant counts items waiting to be booked

Asked "What is still to book?", the assistant named only missing flights, because items marked `to_book` were not in what it was told. They are now, with or without the AI. No schema or route change. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-22] feature | Klook and GetYourGuide on activities

Open activities, sights and bookable food in a plan, and activity offers, now carry `bookAt` links to Klook and GetYourGuide. New `GET /planner/activities?destination=`. Made-up partner names and savings are gone from activity offers. Optional settings `KLOOK_AFFILIATE_LINK` and `GETYOURGUIDE_PARTNER_ID`. No migration. Details: [concepts/trip-planner.md](concepts/trip-planner.md). Not deployed.

## [2026-12-22] feature | One counted way out to partners

New `partners` module: every booking tap goes through `POST /bookings/redirect` (app) or `GET /r/go/:partner` (website), is counted with a random number, and commissions are imported in the admin desk. Links in plans carry `go` instead of `url`. Sample fares, stays, quotes, listings, deals and ads are gone or hidden. Migration `20261225120000_partner_links.sql`. Details: [concepts/partner-links.md](concepts/partner-links.md). Not deployed.

## [2026-12-22] fix | Click numbers without an underscore

Viator accepts only letters, numbers and dashes in its campaign value, so `ref` is now `th` plus 20 letters and digits. Details: [concepts/partner-links.md](concepts/partner-links.md). Not deployed.

## [2026-12-22] feature | Trip.com for flights and stays

New partner `tripcom`, with settings `TRIPCOM_AFFILIATE_LINK` or `TRIPCOM_AFFILIATE_PARAMS`. No migration. Details: [concepts/partner-links.md](concepts/partner-links.md). Not deployed.

## [2026-12-22] feature | Cards for nearby stays and things to do

`POST /planner/nearby`: real places around what is on screen, each with its partner links. `PlaceMatch` gains `photoBy` and `photoByUrl`. No migration. Details: [concepts/partner-links.md](concepts/partner-links.md). Not deployed.

## [2026-12-22] feature | Delete account really deletes

`DELETE /me` used to mark the profile as deleted and kept everything, and the email could not be used again. It now removes the person's data, files and sign-in, and refuses while a paid order or group trip is unfinished. No migration. Details: [concepts/account-deletion.md](concepts/account-deletion.md). Not deployed.

## [2026-12-22] feature | Tours with prices

`POST /planner/deals` (Viator, needs `VIATOR_API_KEY`) and `GET /partners/price-card/:tour` (GetYourGuide's own card). Partner links gain `card`, and a link can name one Viator tour (`product`). No migration. Checked on a phone against a local server; Viator only with made-up answers. The click numbers, Trip.com and nearby cards above were deployed on 2026-12-22; this is not deployed. Details: [concepts/partner-links.md](concepts/partner-links.md).

## [2026-12-22] feature | Place details, daily AI allowance, creator referrals

`POST /planner/place`, `POST /planner/place-guide`, `POST /plans/:id/items/:itemId/guide`, `GET /planner/ai-allowance`: [concepts/trip-planner.md](concepts/trip-planner.md). `/me/referrals` and `/admin/referrals`, with migration `20261226120000_creator_referrals.sql`: [concepts/creator-commerce.md](concepts/creator-commerce.md).

## [2026-12-22] feature | Place drawings on new trips

New trips and drafts use the `trip-art` bucket for 16 places. No migration. Not deployed. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-22] feature | Before you go, Indonesia and Malaysia

Lines of the list can be settled with a choice, a PDF, a picture or a link; partners sit where the thing is needed; `/me/travelers` keeps passport expiry dates and trips check them. Entry rules, areas, activities and a starter trip for Indonesia and Malaysia. Malaysia asks Indian passports for an eVISA from 1 January 2027. Migration `20261227120000_before_you_go.sql`, to apply before deploying. Details: [concepts/entry-rules.md](concepts/entry-rules.md).

## [2026-12-22] feature | Trip costs, visa-free countries and packing lists

`GET /planner/destinations` carries a rough cost at three comfort levels and, for Indian passports, a visa-free card with official sources. Eight more countries with areas, routes and entry rules. A packing list for each person on a trip under `/plans/:id/packing`, with migration `20261228120000_packing_lists.sql`, to apply before deploying. A visa line with nothing to get is done on its own. Details: [concepts/trip-planner.md](concepts/trip-planner.md), [concepts/entry-rules.md](concepts/entry-rules.md).

## [2026-12-22] feature | Season cards and trip videos

`GET /planner/seasons` for Home's "Plan your trip to…" cards. Trip videos: creators upload one or paste a YouTube or Instagram link under `/me/studio/videos`, Home reads `/planner/videos`, admins promote or hide under `/admin/trip-videos`. Migration `20261229120000_trip_videos.sql`, to apply before deploying. `GET /media/:name` answers byte ranges. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-23] feature | Reviews, items across days, videos from storage

`PUT /plans/:id/days/:day/order` takes an item from another day. Travelers review creators' trips they planned with; trip cards and `GET /creators` carry real trip counts and averages. Uploaded trip videos start from their first bytes and move to the public `trip-videos` bucket. A shared reel is always kept, even when its places cannot be read. Migration `20261231120000_reviews_and_video_storage.sql`, to apply before deploying; then run `scripts/seed-trip-videos.mjs` to move the samples. Details: [concepts/trip-planner.md](concepts/trip-planner.md), [concepts/reel-places.md](concepts/reel-places.md).

## [2026-12-22] feature | Admin desk

`/admin/desk`: accounts, creator content, trip costs, visa rule dates, AI limits, payouts owed and a history: [concepts/admin-desk.md](concepts/admin-desk.md). Migration `20261230120000_admin_controls.sql`, to apply before deploying. Not deployed.

## [2026-12-23] feature | Admin sign-in with email and password

`POST /admin/login` with `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` (made by `scripts/admin-password.mjs`): `src/admin/admin-session.ts`. `ADMIN_TOKEN` still works for scripts. Set both on the server before deploying the admin site. Not deployed.

## [2026-12-23] feature | Me page

`GET /me/bought-trips` lists the trips a traveler bought from creators. `PATCH /me` accepts an empty `bio`; creators still need one. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-23] feature | Visas for Japan, Korea and Vietnam, apps, ways between stops

Written entry rules for Japan, South Korea and Vietnam (Indian passport). Apps to download per country. Atlys as a stand-in for visa support. Days carry `hops`; items take `at` and `replaces`. No migration. Details: [concepts/entry-rules.md](concepts/entry-rules.md), [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-23] fix | Nights of a creator's stay

A plan now sends a creator's stay with the nights of its stop in `details.nights`, and its name without them. Before, swapping it for a nearby stay offered 1 night, and partner searches for it asked for 1 night. A booked one that outlives its stop keeps its nights. See [[concepts/trip-planner]]

## [2026-12-23] feature | Encrypted files, hidden personal data, visas, rides to the airport

Uploads are encrypted on disk, and older ones are locked at the next start (`FILE_KEY`, or a key the server makes). Admins see personal data partly hidden and can open it with a reason that is kept. A traveller's public page no longer has their country, home airport or countries visited. Travellers keep the visas they hold, which settle the visa line of a trip (migration `20270102120000_traveler_visas.sql`, apply before the deploy). Flights carry the way to their airport, with Savaari and Booking.com Taxi as stand-ins for transfers. See [[concepts/personal-data]], [[concepts/entry-rules]], [[concepts/trip-planner]], [[concepts/partner-links]].

## [2026-12-23] feature | Photos on the itinerary, Niya

`POST /planner/photo` finds one picture of a place and who took it, for the cards of an itinerary. The trip assistant is called Niya and says it is an AI when asked. See [[concepts/trip-planner]].

## [2026-12-23] feature | Bookings by email

People forward confirmations to `reservations@travelhues.in`; they are read, matched to a trip and confirmed under `/me/found-bookings`. Worker in `cloudflare/booking-mail`. Migration `20270101120000_booking_emails.sql`, to apply before deploying; set `BOOKING_MAIL_ADDRESS` and `BOOKING_MAIL_SECRET`. Not deployed. Details: [concepts/booking-emails.md](concepts/booking-emails.md).

## [2026-12-23] fix | Plans from our own trips

"Use this trip" failed with a server error for the six trips by Travelhues: they live in the code, not in `trip_templates`, and the plan pointed to a row that is not there. Only a plan from a creator's trip keeps `templateId` now.

## [2026-12-23] feature | Arrival and departure

A planned trip starts with the way there and ends with the way home. Inside India people choose between flight, train, bus, their own car and a taxi. New `getting-there.ts`, `answers.getting`, `there` and `home` in a draft, `modes` in `GET /planner/areas`, `PUT /plans/:id/journey/:leg`. No migration: a leg is a plan item with `details.leg`. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-23] feature | Several countries, going back, nights on the way

A trip can cross countries, come back to a city, spend a night travelling and have day trips. New `trip-route.ts`, `trip-entry.ts`, `country-names.ts`; `answers.countries` and `answers.places`; `entries`, `nudges` and day fields in a plan; `PATCH /plans/:id/stops/:stopId` takes `overnight` and `early`. Rules for Hong Kong registration and the Schengen visa. Migration `20270103120000_multi_city_trips.sql`, to apply before deploying. Not deployed. See [[concepts/trip-planner]], [[concepts/entry-rules]], [[concepts/booking-emails]].

## [2026-12-23] feature | Best places of the month

A weekly job chooses up to 12 places for the coming month and writes a guide to each from open sources: map, when to visit, need to know, festivals, transport and how easy it is, scams, trending places, food. New module `src/month-guides/`, table `month_guides` (migration `20270104120000_month_guides.sql`), settings `MONTH_GUIDES` and `GUIDES_USER_AGENT`. `POST /planner/nearby` also takes `want: 'eat'`. Not deployed. Details: [concepts/month-guides.md](concepts/month-guides.md).

## [2026-12-23] feature | Weather of a trip

`GET /plans/:id/weather`: Google's forecast up to ten days ahead, otherwise what the month is usually like (NASA). No migration, no new setting; the forecast needs the Weather API switched on for the Google key. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-23] feature | Save any place for later

`POST /me/saved/places` keeps any stay, food, activity or sight in the list reels already used. No migration, no new setting. Google ratings, photos and partner prices are not stored. Not deployed. Details: [concepts/reel-places.md](concepts/reel-places.md).

## [2026-12-23] feature | Pages about places and countries

`src/places/` serves researched guides from `content/`: 19 places for January to March 2027 and the 12 countries, each line with its source, and tours by name on GetYourGuide and Viator. Best months, and Niya about a place without a trip. The three months show on Home; the weekly run only adds what is trending. A partner link can open one tour (`tour`). No migration, no new setting. Not deployed. Details: [concepts/place-pages.md](concepts/place-pages.md).

## [2026-12-23] feature | Notifications inbox

Added `src/notifications`: one inbox a person, told by trips (joined, changed, left, deleted), orders (paid, answered, delivered, refunded, deadlines, calls), reels, forwarded emails and reviews, plus reminders by the dates of a trip (`trip-reminders.ts`). Migration `20270105120000_notifications.sql`. Routes `GET /me/notifications` and `POST /me/notifications/read`. Push is planned, not built. Details: [concepts/notifications.md](concepts/notifications.md). Not deployed.

## [2026-12-23] feature | Explore India

A page for each of the 28 states and 8 union territories: places to visit, food, festivals, arts and history, checked against Wikipedia, with free photos. `content/states/`, `src/places/states.ts`, `GET /planner/guide/states`, `/states/:id`, `/india/places`. Kerala and Andaman places now lead to their state. Named places to eat are on the map too. No migration, no new setting. Not deployed. Details: [concepts/place-pages.md](concepts/place-pages.md).

## [2026-12-23] feature | Trips picked for the website

`GET /website/trips` gives app.travelhues.in only the creators' trips an admin picked: trips made in the app and trips in stories. `GET` and `POST /admin/website-trips` (`{id, on}`) list and pick them. Kept in `admin_controls` under `website`, so no migration. A picked trip drops out by itself while it is taken down, paid or incomplete. Not deployed. Details: [concepts/admin-desk.md](concepts/admin-desk.md).

## [2026-12-24] fix | Hotel search and missing map pins

`GET /planner/search` takes `kind=Stay` (Google `includedType: lodging`, then once more with "hotel" when a name finds none). Names are compared without accents (`plainLetters`), so "Hoàn Kiếm Lake" matches "Hoan Kiem Lake"; pins for drafted places look at the first three answers instead of one. Trips saved before this keep their missing pins.

## [2026-12-23] feature | During the trip

Start a trip, tick or skip places, close each day with a line, move what was missed. New routes under `/plans/:id/start`, `/items/:itemId/visit` and `/days/:day/close`. Migration `20270105130000_trip_mode.sql`. Deployed 2026-12-24. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-23] feature | Trip journal

Photos by day, a journal, and a link the owner can share. New routes `/plans/:id/journal`, `/plans/:id/photos`, `/trip-photos/:id` and `/journal/:code`. Photos are cleaned of location data and kept encrypted on disk. Migration `20270106120000_trip_journal.sql`. Deployed 2026-12-24. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-24] change | Photos sent twice are kept once

The app sends photos and ticks later when there was no connection. `POST /plans/:id/photos` takes an optional `id` made on the phone. Closing a day, ticks and starting were already safe to send again. Deployed 2026-12-24. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-24] feature | Niya during a trip, and a help page

`POST /plans/:id/ask` takes `now`, the clock of the phone: on a started trip Niya plans from that hour and cannot touch what has happened. Twice the daily questions while travelling. Every plan carries `help`: checked emergency numbers for 41 countries and Schengen, and the Indian missions of 15. No migration, no new setting. Not deployed. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-24] feature | Invite emails and callback requests

`POST /admin/invites` can email the creator from partner-invites@travelhues.in, and `POST /callback-requests` takes requests for a call. Needs migration `20270108120000_partner_invites.sql` first and `RESEND_API_KEY` to send. See [[concepts/partner-invites]]. `people.json` now sits next to `STORE_PATH`, so test files no longer share it.

## [2026-12-24] feature | Creators join on the website and wait for approval

Invites carry a name, country, Instagram and YouTube. Joining checks the email, can connect Instagram and reads YouTube numbers. New accounts are pending until an admin approves; until then nothing of theirs is public. The invite routes moved to `join.controller.ts`; the app's calls are unchanged. Details: [concepts/partner-invites.md](concepts/partner-invites.md).

`POST /plans/:id/ask` takes `now`, the clock of the phone: on a started trip Niya plans from that hour and cannot touch what has happened. Twice the daily questions while travelling. Every plan carries `help`: checked emergency numbers for 41 countries and Schengen, and the Indian missions of 15. No migration, no new setting. Deployed 2026-12-24. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-24] fix | Niya does not offer an hour that has passed

On a trip day a new stop with an hour that is gone is offered without the hour instead of being left out, which could leave a removed stop without its replacement. Niya is also told to give later hours only. Deployed 2026-12-24. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-24] change | api.travelhues.in

The live API answers at `https://api.travelhues.in`. DNS is a plain A record in Cloudflare to the server's fixed address; keep it "DNS only", since Caddy makes the certificate. `/etc/caddy/Caddyfile` on the server lists both names, and `caddy reload --config /etc/caddy/Caddyfile` applies a change (`systemctl reload` does not work). Keep the old `13.235.93.245.sslip.io`: phone apps already installed use it. `infra/ec2.yaml` still writes only the old name, because editing its start script would restart the server. The `booking-mail` worker takes the new address on its next deploy.

## [2026-12-24] feature | Home city and any home airport

`profiles.home_city` (migration `20270107120000_home_city.sql`), private like the airport. `PATCH /people/me` takes `homeCity` (80 characters) and any three-letter `homeAirport`; only flight deals keep to five origins. An airport sent without a city clears the city. A trip that starts from the home city flies from the airport they chose (`startAirport`), which need not be the one in town. `airport-ride.ts` knows the airports of about 85 Indian towns. The app needs this version before it can save airports outside the first five.

## [2026-12-24] feature | Creator setup for admins

`GET /admin/creator-setup` and a test email; `GET /admin/desk` has `emailOn`. Details: [concepts/partner-invites.md](concepts/partner-invites.md).

## [2026-12-24] feature | Days from stay to stay, and Niya checks her plan

Plan days have `start` and `end`. Drafts have `wishes`, `question`, and `way` and `unsure` on items; places are checked by our own code and days with a problem written once more. Niya has a short guide to every action and gets only the parts of a trip a question needs. No migration. Deployed 2026-12-24. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-24] feature | Pro passes, and plans that learn from creators

`pro_passes` and `ProService` say who has Pro; the admin desk gives and ends it. For Pro travellers Niya sees up to three creators' days like the new trip (`creator_days`, pgvector, the `embed` function), and the draft says whose trips it used (`inspiredBy`). Migration `20270109120000_pro_and_creator_days.sql` and the function went live 2026-12-24. Details: [concepts/pro-and-creator-days.md](concepts/pro-and-creator-days.md).

## [2026-12-24] fix | Say when the day's AI requests are used up

`POST /planner/drafts` and day ideas fell back to our own list without a reason, so the app said Niya was not available. They now return `stopped`. Older apps ignore it. No migration. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-24] fix | Reels keep working when the main Gemini model is at its limit

Reading a reel now asks the backup model too, like trip planning. A reel that failed three times can be tried again by hand, and a new try does not pay Supadata again. No migration. Details: [concepts/reel-places.md](concepts/reel-places.md).

## [2026-12-25] feature | Back to the stay, check-in and check-out

Each day of a plan says which stay they check out of (`checkOut`), and a day can end with a ride back to the stay (`details.back`) whose words follow the hotel. Older apps show it as a plain ride. No migration. Details: [concepts/trip-planner.md](concepts/trip-planner.md).

## [2026-12-25] feature | Videos and creators of one country, and what Pro opens

`GET /planner/videos` takes a country, `GET /planner/experts` lists creators to ask while planning. Pro also gives twice the questions to Niya and no ads between videos; `POST /me/pro/wait` keeps who wants to hear when it opens. Pro is not sold yet. No migration. Details: [concepts/trip-planner.md](concepts/trip-planner.md), [concepts/pro-and-creator-days.md](concepts/pro-and-creator-days.md).

## [2026-12-26] fix | Profile edits, invites and waitlist requests survive a restart

`profiles` had no `has_password` and `username_changed_at` on the live database, so every profile write failed and the error was passed over. Invites and waitlist requests were only written with the next full content save. Both lived in memory until a restart. Changes are now written at once, and fail loudly. Needs migration `20270110120000_profile_sign_in_fields.sql` first. Details: [concepts/personal-data.md](concepts/personal-data.md).

## [2026-12-26] feature | Search by meaning

Added `GET /planner/guide/search` (`src/places/guide-search.ts`) and `GeminiClient.embed`. Vectors live in memory and in `data/guide-vectors.json`, no migration. Model and limits were measured on our own pages, see `concepts/smart-search.md`. The app's Discover search uses it.

## [2026-12-26] feature | Promo item groups

Creators add a group of products with one name; each product has a name, description, link and photos (`PUT /me/studio/products/group`, `POST /me/studio/products/photo`). Migration `20270111120000_promo_groups.sql`. See `concepts/trip-planner.md`.

## [2026-12-26] feature | Creators build trips in the planner

`POST /me/studio/trips/build`, `/:id/plan` and `/:id/publish`. A plan with `builds_template_id` is the working copy of a creator's trip and is kept out of trip lists, reminders and booking emails. Migration `20270112120000_creator_builds.sql`. The older `builder/*` routes stay for older apps.

## [2026-12-26] feature | Creators accept requests first

Calls, custom plans and plan reviews wait for the creator's yes (`POST /me/creator/orders/:id/accept`); priority DMs start at once. See `concepts/creator-commerce.md`, which also has what we found about real payments, fees and refunds.

## [2026-12-26] feature | What creators add to a trip

Photos and own booking links on places and stays, a name for each day, notes to read, and the Instagram page of an uploaded video. Migration `20270113120000_creator_trip_extras.sql` must run before the deploy. See `concepts/trip-planner.md`.

## [2026-12-26] feature | Reels play in the app, and "We grow as you grow"

Instagram reels creators add are checked with Meta's oEmbed (`InstagramCheck`) and play in Instagram's own embed. The invite email has a card "We grow as you grow". See `concepts/trip-planner.md` and `concepts/partner-invites.md`.

## [2026-12-26] feature | Explore a place from the days of a trip

Stops of a plan carry `page`, every place that can be planned has a page, and Bali and Lombok have full ones. Places without a file borrow the country's food, getting around and tips, and say so. No migration. See `concepts/place-pages.md`.

## [2026-12-26] fix | Whole islands to pick, and a booking count that matches its list

`GET /planner/areas` for Indonesia has Bali and Lombok beside their towns. `bookings.total` also counts the ride between two places while it is open. The place-guide prompt asks the model to read its text over. No migration. See `concepts/trip-planner.md`.

## [2026-12-27] fix | No taxi across the sea, and temples by their local names

Travel lines between places, from the stay and from an airport know islands without a road (`src/planner/by-sea.ts`). `confidentMatch` treats "Pura", "Candi" and "Wat" as temple, "Pantai" as beach and so on, so "Pura Luhur Uluwatu" is Google's "Uluwatu Temple". No migration. See `concepts/trip-planner.md`.

## [2026-12-27] lint | Overview, index and ecosystem match the code again

Read against `main` after pull request 42. The overview listed only the first modules; it now has all of them and says that a merge does not deploy. The index names every country with written entry rules. The ecosystem page has the landing page and the app's real role. Still open: [pull request 41](https://github.com/dhanushwrks/travelhues-api/pull/41), because the Thai embassy page the rules link to is gone.

## [2026-12-27] fix | Three days are three days

`POST /planner/wish` read "three days in Bali" as three nights, so the form said 4 days. The prompt says it plainly and `countedAsSaid` in `trip-ai.ts` checks it. Lengths in words ("three days") are also read without the AI. No migration. See `concepts/trip-planner.md`.

## [2026-12-27] feature | Who takes a Priority DM

`GET /creators` says for each creator which Priority DM they offer (`dm`, null when none) and whether payments are open. `ask=dm` puts those who take questions first, for the app's "Ask a creator" page. No migration. See `concepts/creator-commerce.md`.

## [2026-12-27] feature | Each creator can have their own share

Creators keep 85% of what is left after the store or payment fee; 20 founding creators keep 90% for 12 months from the day payments open. Payment fees are admin settings (0 until set). The payment fee and the share are kept with each order and paid trip unlock; older ones do not change. New admin routes for shares and founding creators, all in the admin history. Migration `20270114120000_creator_shares.sql` must run before the deploy; not applied yet. See `concepts/creator-commerce.md`.

## [2026-12-27] feature | Files in a Priority DM

A creator can ask for files in a Priority DM, and the traveller sends PDFs or pictures of up to 10 MB each, as the body of the request. Asking does not answer the DM and does not move its deadline. No migration: the ask is in `orders.details`, the files in `order_messages.attachments`. See `concepts/creator-commerce.md`.

## [2026-12-27] feature | Backup of uploads

`src/file-backup/` keeps a locked copy of every upload in the private bucket `upload-backup`: sent when saved, removed when deleted, compared once a day. `npm run files:restore` brings files back or, with `--check`, tests the backup and the safe copy of the key. Deletions go through `removeFile` in `sealed-files.ts`. Migration `20270115120000_upload_backup.sql` and setting `FILE_BACKUP=on`. Not merged, not deployed, not switched on. Details: [concepts/upload-backup.md](concepts/upload-backup.md).

## [2026-12-27] feature | Replaced pictures are deleted

A new profile picture, cover or intro video deletes the old file, also from the backup, unless something still mentions it. Stories and short videos get the new picture in the database first (`refreshCreator`); before, the old one came back on them after a restart. `npm run files:unused` lists uploads nothing uses, and deletes them only with `--delete`. Not run on the server yet. No migration. See `concepts/personal-data.md`.

## [2026-12-28] fix | No sample videos on the live server

On every start `StoreService` put five sample glimpses on the first creator with a trip, in the database too. Now only the local file store gets them (`ensureDefaultGlimpses`), so the live server shows videos of creators only. Deleting the last glimpse used to read all of them back from the database before saving; it no longer does.

## [2026-12-28] fix | Deleting an account with a trip that has spots

`DELETE /me` failed for owners of a story whose itinerary days use spots: the database removed the spots first and `itinerary_blocks` still pointed at them. Migration `20270116120000_story_delete_rule.sql` checks that rule at the end of the transaction. No code change, no deploy needed. See `concepts/account-deletion.md`.

## [2026-12-28] feature | Entry rules for the UAE, Turkey and Singapore

`entry-rules.ts` has written rules for Indian passports for `AE` (also Dubai, Abu Dhabi), `TR` and `SG`, from u.ae, gdrfad.gov.ae, mfa.gov.tr and ica.gov.sg. `trip-art.ts` knows the drawings of Dubai, Istanbul, Cappadocia and Singapore. No migration. See `concepts/entry-rules.md` for what is not confirmed.

## [2026-12-28] feature | Saved trips, countries for Saved, forgotten passwords

Trips can be kept for later (`saved_trips`, migration `20270117120000_saved_trips.sql`, applied on 28 December). Reels, trips, plans and marks say their country for grouping. `POST /auth/password/forgot` and `/reset` give a new password with an emailed code; they need `RESEND_API_KEY` on the server. See `concepts/trip-planner.md`, `concepts/password-reset.md`.

## [2026-12-28] change | Trips first on a creator's page

The default section order is now `feat`, `trips`, `help`, `group`, `gear`, `reels`. Creators who saved their own order keep it. No migration.

## [2026-12-28] feature | China, Georgia, Armenia and Azerbaijan

The four countries have places, legs, a starting route, budgets, airports, apps, emergency numbers, written entry rules for Indian passports, a country page (`content/countries/`), 28 guide places and their weather (`content/climate.json`). `borders` in `planner.areas.ts` never sends anyone over the closed borders of Azerbaijan. Alipay and WeChat are not in the app stores in India, so the China lists do not offer them. Cities have the short page, none has a full file in `content/places/` yet, and there is no starter trip. New cover keys `china`, `armenia`, `azerbaijan`: apps without the drawings show the dunes. No migration. See `concepts/entry-rules.md` for what is not confirmed.

## [2026-12-28] feature | Creators' days from nearby towns, and by any name

The search for creators' days went by the exact words, so "UAE", "Munnar", "Cappadocia" and Chiang Rai found nothing. `like-places.ts` now goes by country and distance. Still Pro only. No migration and nothing to embed again. See `concepts/pro-and-creator-days.md`.

## [2026-12-28] fix | Photos for four cities

`POST /planner/photo` gives a sight's photo for Beijing, Shanghai, Xi'an and Kazbegi, which have none of their own at Google (`sightFor` in `place-photos.ts`). No migration, no new app needed.

## [2026-12-28] feature | One account for travelling and creating

A creator account can do everything a traveller can: buy (not their own content), save, like, join and be added to trips. `POST /auth/login` no longer refuses creators for `intent: traveler`; no intent is needed. `POST /invites/:token/redeem` opens a creator side on an existing traveller account, proved by its password or by being signed in (then no email or password is sent). Trips made before that stay private through `privateTrips` in `admin_controls`. No migration. See `concepts/partner-invites.md`.

## [2026-12-28] feature | Airports, going back to the stay, a night home, names, searches

Flights in a plan view carry both airports (`leaves`, `lands`) and ways start from them. A day can go back to the stay more than once, also on the last day. `PUT /plans/:id/home-night` adds a day to get home on, `PUT /plans/:id/title` renames a trip, and `GET /plans/:id/places?want=eat|do` searches food or things to do. No migration. See `concepts/trip-planner.md`.

## [2026-12-28] feature | Sri Lanka

Sri Lanka as a full country: page, 13 places with legs, weather, budget, airports (CMB, JAF), apps, two season cards, the free ETA with a Home card, emergency numbers and four Indian missions. `VisaFree` rows can have their own `checkedOn`. No migration. The picture `srilanka` needs the new app; older apps show a stock one. See `concepts/entry-rules.md` and `concepts/trip-planner.md`.

## [2026-12-28] feature | Inviting to a trip by email

`POST /plans/:id/invite/email` mails the invite link of a trip to up to ten people, from `trips@travelhues.in`. Addresses are not stored. `RateLimit.take` can count for longer than a minute and `giveBack` undoes a count. No migration. Deploy before the app that has the email field. See `concepts/trip-planner.md`.

## [2026-12-28] feature | Trips that already happened

`POST /plans`, `POST /planner/drafts` and `PUT /plans/:id/dates` take a first day up to 10 years back; before, they refused anything before today. A trip that is over has nothing to book, prepare or be reminded of, and takes ticks and lines for the journal without being started. `POST /planner/wish` answers with a new field, `past`. No new route, no migration, and older apps keep working. See `concepts/trip-planner.md`, "Trips that already happened".

## [2026-12-28] fix | A booked flight goes first on day 1

A flight saved through `POST /plans/:id/bookings`, or given a time later, went after the places already on day 1. The rule (`isWayOut` in `day-base.ts`) now sits in `byTime`, which every way of saving uses. Bookings can also go on the day they get home. No migration.

## [2026-12-28] fix | No malls among the stays

Google calls some malls lodging too. `pick` in `nearby.ts` leaves out a mall that is not also a hotel, for `want: stay`. No migration.

## [2026-12-28] feature | Past trips are worth keeping

A trip that is over answers with `missing`, the flights and stays nobody wrote down. New routes: `POST /plans/:id/copy` (the same days as a new trip, for anyone who can see it), `POST /plans/:id/journal/write` (Niya's lines for days without words, saved only when they keep them) and `POST /me/studio/trips/from-plan` (a creator's draft itinerary from a trip they took, with their story and the photos they pick). Pictures in a creator's notes can be the cover. No migration. Deploy before the app that uses them; older apps keep working. See `concepts/trip-planner.md`.

## [2026-12-28] feature | Drive, train and tuk tuk, with what a ride costs

The ways between two stops now have a tuk tuk, driving and trains where there are any, and `cost`, `costFrom` and `tip` say what a taxi or tuk tuk costs about and whose fares that is from (`local-rides.ts`). `Taxi or tuk-tuk` is gone: they are two options. People who came in their own car see driving first. No new route, no migration, and older apps show the new ways without the costs. See `concepts/trip-planner.md`, "What a ride costs".

## [2026-12-28] feature | Messages and orders arrive live

`GET /me/orders/live` streams messages, order changes and who is typing to both sides of an order; `POST /orders/:id/typing` and `/seen` are new. Orders carry `unread`, `seenAt` and `last`, and a message can bring its own id so a retry never doubles it. Changes to an order now start from the row as it is, so an answer and a request for files at the same moment both stay. To-dos and earnings read "2 balances due 10 Jan" and "1 DM". No migration. Deploy before the app that uses it; older apps keep working. See `concepts/creator-commerce.md`, "Live orders".

## [2026-12-28] feature | A way home after midnight, tickets of past trips

A flight home that leaves before 05:00 no longer needs a hotel the night before, and can be saved on the day after the trip (`days[].leaves`, `bookings[].after`). One that leaves later that day makes the trip a night longer. Forwarded tickets can start a trip that is over. No migration. See `concepts/trip-planner.md` and `concepts/booking-emails.md`.
