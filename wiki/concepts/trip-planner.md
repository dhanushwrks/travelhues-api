---
title: Trip planner and creator studio
tags: [api, planner, studio]
sources: [Design canvas "TravelHues traveler and creator app mock", rounds 5 and 6]
updated: 2026-12-28
---

# Trip planner and creator studio

Module: `src/planner/` (`PlannerModule`). Migration: `supabase/migrations/20261221120000_trip_planner.sql`. JSON fallback via `PLANNER_PATH` (defaults to `planner.json` next to `STORE_PATH`). Money is integer paise in rows and rupees in JSON.

## Traveler side

A traveler answers a few questions (place, areas, dates, who, budget / pace / interests, how to plan) and gets a **plan** (`trip_plans`) in one of three modes:

| Mode | Source |
|------|--------|
| `creator` | A **trip template** (`trip_templates`). Paid creator templates must be unlocked first (`template_unlocks`, mock payment). |
| `ai` | The answers plus the traveler's own words (`brief`) go to the trip agent (`trip-ai.ts`, Gemini). `POST /planner/drafts` returns the draft; the same route takes `{current, change}` to edit it. Without the agent it returns the built-in draft with `source: catalog`; a `change` then answers 503. |
| `self` | Empty days to fill. Bookings are added later in the trip (older app versions still send flights and stays here). |

### Arrival and departure

`getting-there.ts`. Day 1 starts with the way there and the last day ends with the way home. The app sends `answers.getting = {from, mode, arrive, leave}`, all optional; without it (older apps) nothing changes.

- **Ways**: abroad only a flight. Inside India Flight, Train, Bus, Drive and Taxi, always all five; the islands (Andaman, Lakshadweep) only a flight. The agent adds the usual time of each in words and says which fits best. No fares, train numbers or timetables. The way home follows the way there, so a car they drove comes back.
- **Saved** as a plan item with `details {leg, mode, ways, home, part}` and booking `none`. No own table or column. It moves with the route and the last day.
- **A ticket takes its place**: a flight on that day (inside India also a train or a booked bus) hides it when the trip is read, so removing the ticket brings it back.
- **To do**: open legs are `todo` rows with kind `Flight`, as older apps know it, plus `leg`, `mode` and `modes`. Their own car needs no booking.
- Before the arrival and after the departure the agent's days stay empty.
- `mapUrl` opens the route on Google Maps; a taxi gets the Savaari outstation page. The public page of a trip leaves the journey out.

### Several countries, repeats, nights on the way

`trip-route.ts` holds the shape of a route, `trip-entry.ts` the countries on it. Migration `20270103120000_multi_city_trips.sql` adds `country`, `overnight` and `early` to `trip_plan_stops` and allows 0 nights. **Apply it before deploying.** Old rows need no change: an empty country is the trip's own.

- **Asking**: `answers.countries` (up to 8) and `answers.places` (up to 12, in order): `{place, country, nights, overnight}`. A place may come again, as in Seoul, Busan, Seoul; the same one twice in a row is one stay. `nights: null` is open, `0` is a day trip from the place before it. A country may stand in for a place nobody chose yet: its nights are kept and the agent picks the town. Older apps send `destination` and `areas`, which still work.
- **Days**: each stop takes its nights, plus one for `overnight`. A trip that starts with a night on the way has Day 1 at home (`home: true`), and the landing is on Day 2. The last day sleeps nowhere.
- **Overnight** needs no hotel: `todo` has no stay for that night, `days[].overnight` names where they are going, `days[].arrivals` what lands that morning. `days[].trips` are the day trips.
- **The agent** gets the day-by-day route as fixed (`schedule` in `trip-ai.ts`) when every place has its nights. Without it, it moved nights the traveller had set.
- **A flight in a draft** is saved as `to_book`, so it counts under Bookings.
- **Between countries**, the `todo` row of kind `Move` has `bookAt`: flights for that hop on its date.
- **Questions** (`nudges`, not for viewers): `overnight` (a ticket lands the next day: take that hotel night out), `sameday` (it does not: add the night) and `early` (lands before 09:00: book the night before, or leave the bags). Each action is a body for `PATCH /plans/:id/stops/:stopId`. A journey lands the next day when the ticket says so (`arriveDay`) or it arrives earlier than it leaves.
- `early: before` makes the open stay `nightBefore`, and partner searches start a day earlier.

Left out: one search for a whole multi-city ticket (the flight sheet says to search multi-city when the trip ends near another airport), driving across a border from India, creators' trips over several countries.

### Answers

- **Dates:** `dateMode` `specific` (`startDate`, `endDate`) or `flexible` (`days`, `month`). Flexible plans have empty `startDate` / `endDate`, days labelled "Day 1", and become dated with `PUT /plans/:id/dates`. Trips are 2 to 31 days. The first day may be up to 10 years ago (`startDay` in `planner.parse.ts`, two days of slack): see "Trips that already happened".
- **People:** Solo is 1 and Couple is 2. Friends and Family count `adults`, `children` (2 to 11) and `infants` (under 2), 12 at most.
- **Budget:** Budget / Comfort / Luxury. Old app versions may still send `Splurge`; it is read as Luxury.
- **Areas:** parts of the country in visit order, from `planner.areas.ts` or, for other countries, the agent. Empty means "suggest places". Bali and Lombok can be picked whole (`areasToPick`), each right before its own towns; plans we suggest still use the towns.
- Migration: `20261223120000_easy_trip_planning.sql` (also adds `trip_plan_items.details`: nights, from, to, carrier, number, arrive, url).

Plans hold only what the traveler or the agent added; nothing is invented. The view's `todo` list names what is still open (`Flight`, `Stay`, `Move`). `bookings.total` counts every one of those rows, so "0 of 5 booked" is what the app lists. A ride that needs no booking settles its `Move` and leaves the count.

Items can carry a Google place (`place_id`, `lat`, `lng`, `address`, `maps_url`, `photo_name`) and the traveler's own `note`; files are indexed in `trip_plan_files` and stored on disk under `TRIP_FILES_DIR/plans` (migration `20261222120000_planner_places_files.sql`). The before-you-go list is built from [entry-rules.md](entry-rules.md).

Every stop in a plan response has `lat` / `lng`, so the app's map always has somewhere to open. Known areas have fixed positions in `planner.areas.ts`; places the traveler typed are looked up on Google when the plan is created, opened or its route changes, and remembered in memory (null when Google has no confident match). AI and creator-template places are also looked up when a plan is saved, up to 20 per plan.

A plan has **stops** (`trip_plan_stops`: place, nights, stay), **items** per day (`trip_plan_items`: kind, time, price, booking state `none / to_book / booked / attached`, partner, confirmation, source) and **checks** (`trip_plan_checks`: visa, passports, flights, insurance, forex). Changing a stop's nights reflows stay, move and flight-home items. A creator's stay (`ref` = `stay-N`) is sent with `details.nights` of its stop and its name without the nights, so every stay in a plan answers the same way. Flight out and home are booked together.

### The ride to the airport

`src/planner/airport-ride.ts`. Every flight in a plan carries `ride` for people who can edit: the airport it leaves from, when to be there (3 hours before a flight abroad, 2 inside a country; `dayBefore` for the evening before), Google Maps directions (from where the phone is at home, from the stay on the way back), the ride already on the day (`itemId`) and partners to book one with. The airport comes from the ticket (`details.from`), then the title ("BLR to BKK", "Mumbai to Phuket"), then the trip: home airport on the first day, the last stop's on the last. `sure: false` says it was a guess. Airports without a name in the file get no ride. A ride is an ordinary `Commute` item with `details.to` set to the airport code.

`start` says where they set out from: `home` (never its name), `stay`, `place` with a `title`, or null when they are on the way already; `options` are the ways from there when both ends are known.

**Airports as stops.** Every flight in a plan view has `leaves` `{code, name, through}` and `lands` `{code, name, time}`, or null when the airport is not known; everyone on the trip sees them. `through`: they landed there a moment ago and fly on. A way after a flight (`hops`) starts at the airport it lands at. After a night in the air without a stay to wake up in, `start` of the day is that airport (`itemId` is the flight), and `arrivals[].airport` names it. Where an airport is comes from Google at view time and stays in memory only.

### Planning together

A plan has one owner and up to 11 members (`trip_plan_members`, role `editor` or `viewer`; migration `20261224120000_plan_sharing.sql`). The owner turns an invite on (`invite_code`, 8 letters without look-alikes, and the role new people get); turning it off ends the link but keeps the people. Every plan response carries `share`: `role`, `people` and, for those who may see it, `invite`.

- **Editors** do everything except delete the trip, manage people or handle the invite.
- **Viewers** read the days. Codes, notes and tickets are left out of their response, and changes answer 403.
- `GET /trip/:code` is a public page for phones without the app: title, dates, days and place names only. Flights, stays, codes, notes and tickets are never on it. It sends `noindex`.
- `trip_plan_items.added_by` says who added an item; the app shows it on shared trips.

#### Inviting by email

`trip-invite-mail.ts`, templates `src/partner-invites/templates/trip-invite.html` and `.txt` (change both together). `POST /plans/:id/invite/email` turns the invite on with the chosen role and mails its link. A trip has one link, so a new role also counts for links that are out already.

- The answer is `{plan, results: [{email, state, message}]}`. States: `sent`, `member` (already on the trip), `recent`, `limit`, `failed`. The app shows `message` as it is. Whether an address has an account is never said; `member` is only for people the owner sees on the trip.
- Limits, in memory (`RateLimit`, so a restart clears them): 10 addresses at a time, 6 requests a minute, 20 emails a day for a trip, 30 for a person, 5 to one address from everybody, and one an hour to the same address for the same trip. An email that did not go out is not counted. When the mail service itself fails, the rest is not tried.
- Addresses are not stored and not logged; the counters hold a hash. Resend gets the address to deliver to.
- Names, titles and places are typed by people: `plainWords` shortens them and takes out web and email addresses, then the template escapes them. Only the owner's first name is in the email.
- Settings, all optional: `TRIP_MAIL_FROM` (`Travelhues <trips@travelhues.in>` when unset), `API_PUBLIC_URL` (`https://api.travelhues.in`, for the link) and `APP_LINK`, where anybody can get the app. **Set `APP_LINK` when the app is in a store**: until then the email says to ask the person who invited. Without `RESEND_API_KEY` the route answers 503 and changes nothing.

### Niya, the assistant in a trip

`trip-assistant.service.ts`. `POST /plans/:id/ask` answers a question or proposes changes (`add`, `remove`, `move`, `nights`, `addPlace`, `removePlace`, `overnight`) and changes nothing itself. The app sends back the ones the traveler ticked to `POST /plans/:id/changes`, which returns the plan and an `undo` id. It is told what is still to sort: missing flights, nights and moves, and every item still marked `to_book`. Booked items and items with a ticket are never offered for change. Undo (`POST /plans/:id/undo`) is held in memory for 30 minutes, so an API restart ends it, and it is refused when the trip changed since.

`POST /plans/:id/read-bookings` reads every booking in a pasted message or a file and suggests the day for each; `POST /plans/:id/bookings` saves the ones the traveler confirmed, also with undo. `POST /planner/wish` turns a sentence into answers for the start screen. Its `past` is true when they say the trip is over ("we went to Bali last March"); only then are old dates kept, and never a month. Days are counted as written: "three days in Bali" is 3 days, not 3 nights (`countedAsSaid` corrects the AI when that is the only length in the sentence).

**Acting with few words.** `NIYA` in `trip-ai.ts` is one guide: how a trip is built, each action with the few fields it needs, and what to do for common wishes. Rules for the road are added only on a started trip. `askText` writes the trip: every item with its code, but the stay and the time on the road only for the days the message is about (`daysAsked`), entry facts and what is still to sort only when asked about. `swap` is one change for Niya and becomes `remove` and `add` for the app. A new place needs no hour: `bySpot` puts it where the detour is smallest, counting from the stay and back. `placed` looks each new place up, takes away an hour within 60 minutes of a booking, and adds `way` and `unsure` to the change.

### Trip agent

`TripAi` (`src/planner/trip-ai.ts`) uses `GeminiClient.generate` with forced JSON: whole trips, changes to a draft, ideas for one day, areas of a country, and reading a flight or stay confirmation (text, PDF or picture). User text is fenced and treated as data. Confirmations never return names, contact or payment details, and the email is not stored. When the main model is slow or overloaded, a backup model (`GEMINI_BACKUP_MODEL`, default `gemini-flash-lite-latest`) is asked too and the first answer wins. Saving an agent plan looks up at most 20 places in Google.

**Understand, plan, check, mend.** One request does the first two: the answer starts with `wishes`, then the days, then `checks`, one for each wish. A must that names nothing on the plan is `partly` at best. `question` is one thing the AI had to guess, never on a change. Then our own code looks (`plan-check.ts`): places Google does not know, the same place on two days, more than 120 km from where they sleep, over four hours on the road, going back and forth. Days with a problem go out once more (`mend`), but not when the only problem is a name Google does not know, and only when the first answer took under 30 seconds, and count only when they have fewer problems. Hours move later when nobody could be there in time (45 minutes at a place, 90 at an activity, plus the way). Google's answers are held in memory for 30 minutes, so checking and saving a draft ask once. `scripts/niya-samples.mjs` scores 30 requests against a running API.

### Finding flights and stays

`travel-options.ts` returns links only, with the route, dates and people filled in: Aviasales, Skyscanner and Trip.com for flights, Booking.com and Trip.com for stays. There are no fares or room prices; `options` stays in the answer, empty, for app versions that still read it. `ideasFor(place)` in `planner.catalog.ts` gives activity and food ideas without prices, and `GET /plans/:id/items/:itemId/quotes` answers an empty list for the same old apps.

All links are explained in [partner-links.md](partner-links.md).

### About a place

Two halves that are never mixed (`src/planner/place-details.ts`):

- **A picture for a card**, `POST /planner/photo` with the same body → `{ photo: { name, by, byUrl } }` or `null`. `src/planner/place-photos.ts`. Asking Google for photos alone is free, a search is not: the place id found for a name is kept in `photo-places.json` next to `STORE_PATH`, the photo itself for 12 hours in memory. "Hong islands by speedboat" is also looked up as "Hong islands"; words that name no place ("Lunch", "Free morning") and unsure matches get no picture. Loading the picture (`/places/photo`) is billed by Google per photo and size, once in 12 hours for everyone. The photographer's name goes next to it. Google has no picture of Beijing, Shanghai, Xi'an and Kazbegi themselves, so `sightFor` in the same file names a sight there that stands in.
- **Google's**, `POST /planner/place` `{ placeId?, name, place, destination, kind }` → `{ google }`: rating, week of hours, phone, website, up to 6 photos and 5 reviews with their authors, in Google's order. Read live and never stored: Google's terms let us keep the place id only. Reviews make it the dearest Place Details tier (Enterprise + Atmosphere), so it is only called when a place is opened. `google: null` when Google does not answer.
- **Ours**, `POST /planner/place-guide` → `{ guide }`: what it is, what to expect, usual crowds, best time, time needed, tips. Written by the AI from its own knowledge; nothing from Google is given to it. Google has no crowd data, so `crowd` is an estimate and is labelled so. Empty when the AI does not know the place.

The guide is saved in `plan_items.details.guide` when a Sight, Activity or Food item is added (after the answer is sent), and `POST /plans/:id/items/:itemId/guide` fills it in for older items. Written once per place and shared between plans. A new title drops it.

### AI requests in a day

`src/planner/ai-allowance.ts`. `AI_DAILY_LIMIT` (40) for members, `AI_GUEST_DAILY_LIMIT` (15) by address; place guides are counted apart (`AI_DAILY_GUIDES` 60, `AI_GUEST_DAILY_GUIDES` 20). A day ends at midnight in India. Only answers count, not failures. Used up: 429 with words for the traveler. A new trip and ideas for a day still get our own list, with `stopped: { message, signIn }` saying why (`signIn` when an account gives more); `stopped` is null when the AI only failed. `GET /planner/ai-allowance` → `{ limit, used, left, resetsAt }`. Kept in `ai-usage.json` next to `STORE_PATH`, guests hashed: right for one API process, not for several. The limits per minute still apply, and reels keep their own.

### Where to book an activity

`activity-partners.ts` gives every open Activity, Sight and bookable Food item a `bookAt` list for Klook, GetYourGuide and Viator; open flights and stays get theirs from `travel-options.ts`. It is left out once the item is booked.

- **Klook** and **Viator** open their search with the place and a few key words. Whole titles find nothing on Klook, so the words are cut down (`searches` holds the ones that needed picking by hand).
- **GetYourGuide** opens the place's own page, or the country's.

The before-you-go list carries `partners` on the eSIM, money and insurance lines, and `spending` on the money line: our rough amount a day by country, budget, days and people, which the traveler can change.

### What a trip costs

`trip-budget.ts`: rupees for one person for a day, sharing a room, at Budget, Comfort and Luxury: stay, food, getting around and tickets, without flights and visas. **Our own rough guide**, set on 2026-12-22 by comparing published daily averages (budgetyourtrip.com, travel guides and operators), which differ by up to two times from each other. The app must say it is a rough guide. The least certain are Macao and the Budget and Luxury figures of Bhutan, Mauritius and Fiji. The money line of a trip uses half of it (`dailySpending`).

### Seasons on Home

`seasons.ts`: reasons to go now, such as cherry blossoms or Songkran. `GET /planner/seasons` gives those a traveler can still plan for, starting 21 to 160 days from today, at most eight, best known first: title, when it happens, picture, suggested start and end, and `from`, the Budget total of `tripBudget` for one person without flights. It is our rough guide, never a quoted price. A season already running starts 21 days out. Festivals on a lunar calendar are listed year by year, only once a date is published, and say it can move: **add the next year when it is out** (Paro Tshechu, Onam, Loy Krathong).

Read on 22 December 2026:

| Season | Source |
|---|---|
| Japan blossoms | [The Star, 2027 forecast](https://www.thestar.com.my/aseanplus/aseanplus-news/2026/12/17/cherry-blossoms-expected-to-bloom-earlier-across-japan-in-2027-tokyo-to-kick-off-season-on-march-19) |
| Songkran | [Office Holidays](https://www.officeholidays.com/holidays/thailand/songkran-festival) |
| Paro Tshechu, tentative | [Little Bhutan](https://littlebhutan.com/travel-guide/paro-tshechu/) |
| Rhododendrons | [Hop Nepal](https://www.hopnepal.com/blog/best-rhododendron-treks-nepal-spring-blooms) |
| Seoul blossoms | [Klook](https://www.klook.com/blog/best-time-to-visit-seoul) |
| Tulips | [Kazakhstan.travel](https://kazakhstan.travel/en/publications/18/when-and-where-to-enjoy-the-blossoming-of-tulips-in-kazakhstan) |
| Onam | [Drik Panchang](https://www.drikpanchang.com/festivals/onam/onam-thiruvonam-date.html?year=2027) |
| Loy Krathong, provisional | [Thai Holiday Guide](https://www.thaiholidayguide.com/events-calendar/) |
| Kyoto maples | [Japan Specialist](https://japanspecialist.com/w/the-official-japan-autumn-leaves-forecast) |
| Nepal, clear months | [Rough Guides](https://www.roughguides.com/nepal/when-to-go/november/) |
| Bali | [Lonely Planet](https://www.lonelyplanet.com/articles/best-time-to-visit-bali) |
| Andaman | [PADI](https://www.padi.com/diving-in/india/havelock-island-swaraj-dweep/) |
| El Nido | [Girl on a Zebra](https://girlonazebra.com/the-best-time-to-visit-el-nido/) |
| Mirissa whales, Sri Lanka's east coast | [Rough Guides](https://www.roughguides.com/sri-lanka/when-to-go) |

The Korean autumn dates are our own estimate, without a source yet.

### Trip videos

`trip-videos.service.ts`, table `trip_videos` (migration `20261229120000_trip_videos.sql`). A creator's short video that always opens one of their trips. Three sources:

- **upload**: MP4, MOV or WebM up to 40 MB, streamed to `MEDIA_DIR` (default `data/media`) and recognised by its first bytes. `src/http/mp4-start.ts` then moves the file's index to the front, so a phone plays it from the first bytes. When the creator adds it to a trip, `trip-video-files.ts` moves the video and its picture to the public `trip-videos` storage bucket (`<creator id>/<name>`, cached for a year) and saves the bucket's address. If storage refuses, the file stays under `GET /media/:name`. Both answer byte ranges, which iPhones need. A file is only deleted when no video, profile or story still shows it.
- **youtube**: kept only when YouTube's oEmbed says it is public and may be embedded.
- An upload may also name the same reel on Instagram (`instagram` in `POST` and `PATCH /me/studio/videos`, column `instagram_url`); `GET /planner/videos` returns it and the app shows "See it on Instagram".
- **instagram**: kept unless Instagram says other apps may not show it (`InstagramCheck`, Meta's oEmbed, no token needed since June 2026). The app plays it in Instagram's own embed after a tap. Nothing read from the embed is stored and its plays are not counted, because Meta forbids it.

Home gets ten at most: promoted first, then creators take turns, newest first. A video shows while its trip is live and it is not hidden. Plays and opens count once a day for each person, never the creator's own, and only the creator and TravelHues see them. Thirty videos per creator. Rows and files go with the video, the trip or the account.

`scripts/seed-trip-videos.mjs` puts five clips in the bucket, drawn by us, to the test creators' trips. They are marked `sample` and the app labels them. `--remove` takes them away.

### Between two stops

Each day of a plan view has `hops: [{from, to, options}]`: how to get from one pinned stop to the next, by item id. Notes in between are skipped; transport, or a stop without a place, breaks the chain. Up to 1.5 km walking comes first, beyond that a taxi, a tuk tuk and driving, or driving first when they came in their own car (the way there is `Drive`). See "What a ride costs" below. `by-sea.ts` lists islands without a road to the land next to them: between two of them, or to and from the mainland, the only way is `Boat` (kind `Ferry`) without a time, and no way at all beyond 200 km. Where no cars drive (the Gilis, Phi Phi, Komodo) it is a walk up to 3 km, then a boat. Add an island there when one is missing; those with a bridge stay out. Distances and times are worked out from the pins, not asked from Google, so the app says they are typical and links to Google Maps for live ones. After a flight that lands the same day, the hop to the first place starts at its airport, without a time. `start` and `end` (`day-base.ts`): `{title, itemId, booked, placeId, options}`, the stay they leave and the one they go back to; null without a stay, on a free day, after or before a night on the way, and `end` on the last day.

#### What a ride costs

`local-rides.ts` holds the fares, each with the page it was read on. An option can carry `cost` ("₹60 to ₹75", for the whole car; abroad with rupees after it), `costFrom` ("the official fares in Dakshina Kannada") and `tip` (what to do without a number, or "Your own car or a hired one"). All three are optional and older apps ignore them.

- **Only fares somebody has set**: a state, a district, a city, or a taxi company for its own cars. Where we found none there is no number: "See the price in Grab first", "Agree on the price before you get in". Never fill a gap with a guess.
- **The range** is the fare for the distance, up to that fare (or the dearest class) with room on top for traffic and a longer way round. Night fares, tolls and airport fees are not in it, and the app says so.
- **India**: the nearest town in `towns` tells the state. Known: Karnataka (taxis), Bengaluru, Dakshina Kannada, around Mumbai, Pune (autos), Delhi, Kerala, Tamil Nadu and Telangana (autos), Goa (taxis). Elsewhere the range runs from the lowest to the highest of these and says "other parts of India".
- **Tuk tuks** in India, Thailand and Sri Lanka, up to 15 km, not in old Mumbai, Leh, Shimla, Darjeeling and Gangtok.
- **Trains**: `Metro or train` when both ends are in a city that has one, `Train` from 25 km where a railway could go. Then the bus is `Bus`; without a train it stays `Public transport`. We do not know stations or times, so the link opens Google Maps.
- **China** has no `Drive`: a foreign licence is not valid there.

Look at again: **Kerala in January 2027** (the range already covers the fares proposed from 1 January; once they are decided `low` should follow), Karnataka's taxi fares (from 2024, disputed in court), Delhi (from 2023), the Philippines (a new meter fare was asked for), and all of them with the exchange rates by June 2027.

`checkOut` is the stay they leave for good that morning: `{itemId, title, time, booked}`, or null. It is worked out from the nights, so it moves with them. The time is `details.checkOut` of the stay (`HH:MM`; an empty one takes it away), and the check-in is the item's own `time`.

**Back to the stay** is a `Commute` with `details.back: true`, added by the traveler. A day can have several: out, back to freshen up, out again, back for the night. `at` puts one anywhere; two in a row are a 400, and so is one without a stay. Its title, way and `mapUrl` are written again for every view (`stayBehind` in `day-base.ts`): the old stay until they check in at the new one, on the last day the one they leave. The way to what comes after it starts at the stay. `end` is null only when the day closes with a ride back. Each day carries `stays: {woke, sleeps}`.

**A day to get home on.** `PUT /plans/:id/home-night {on}` lets the way home take the night: the last day of the trip keeps the journey, and one day more follows with `homeward: true`, `place: 'Home'` and no stay. `last` stays on the day before it. The same day comes by itself when a booked flight home lands the next day. It is kept with the journey home, so there is no migration.

**A way home after midnight.** A flight, train, ferry or night bus that leaves before 05:00 (`nightUntil` in `getting-there.ts`) belongs to the night before, though its date is the next day.
- **No hotel**: `todo` and `missing` ask for no stay on the night before it, anywhere on the trip. A stay they booked for that night is kept, also on the last day. `days[].leaves` (`{itemId, kind, title, time}` or null) is what they leave with that night.
- **The day after the trip**: a way home on day `last + 1` makes the `homeward` day by itself. Removing it takes the day away. `PUT /home-night {on: false}` is refused while it is there.
- **Later that day** (05:00 or after, or no time read): saving it with `POST /plans/:id/bookings` gives the last place one night more. What was on the old last day keeps its date. Not when they left the day before already: then it is the second flight of the way home.
- `POST /plans/:id/read-bookings` and the forwarded emails say which one before anything is saved: `bookings[].after` is `night` or `day`. Undo puts all of it back.
- **The ride** to the airport is looked for on the evening before too, starts from the last place of that day or the stay, and its booking links carry that date.

### Packing list

`packing.ts` (ideas worked out from country, days, month and children), `packing.service.ts`, table `trip_packing_items` (migration `20261228120000_packing_lists.sql`). Each person on a trip has a list of their own; nobody else sees it, viewers included can keep one. Up to 150 things, no two alike. Removed with the trip, with the account, and when someone leaves the trip.

### Routes

| Route | Auth | Purpose |
|-------|------|---------|
| `GET /planner/destinations` | guest | Destination presets with stops and airports, `budget` (what a trip costs) and `visaFree` (for Indian passports, or null) |
| `GET /planner/seasons` | anyone | Season cards for Home |
| `GET /planner/videos?country=` | anyone | Trip videos for Home; with a country, up to 24 of trips there |
| `GET /planner/experts?country=` | anyone | Creators with a live trip there who offer a service: `{creator, trips, places, rating, reviews, replyHours, services}`, best reviewed first |
| `POST /planner/videos/:id/seen` | anyone | `{what: 'play' or 'open'}` |
| `GET`, `POST /me/studio/videos` | creator | Own videos with counts; `{tripId, url, caption?, poster?}` adds an upload or a public link |
| `POST /me/studio/videos/file` | creator | The video's bytes as the body; answers `{url}` |
| `PATCH`, `DELETE /me/studio/videos/:id` | creator | `{tripId?, caption?}` |
| `GET /admin/trip-videos`, `PATCH .../:id` | admin | `{hidden?, promoted?}` |
| `GET`, `POST /plans/:id/packing` | anyone on the trip | Their own packing list, ideas for this trip and lists of earlier trips; `{items: [{title, group, packed?}]}` adds |
| `POST /plans/:id/packing/copy`, `POST .../unpack` | anyone on the trip | `{from}` another trip's list of theirs; untick everything |
| `PATCH`, `DELETE /plans/:id/packing/:itemId` | anyone on the trip | `{title?, group?, packed?}` |
| `GET /planner/catalog?country&source&mood&q` | guest | Template cards; `source` All / TravelHues / Creators |
| `GET /planner/templates/:id` | optional | Detail; days after `freeDays` locked until unlocked |
| `POST /planner/templates/:id/unlock` | user | Mock unlock |
| `GET /planner/areas?destination` | guest | Parts of a country to choose from, and `modes`: the ways to get there (more than one means inside India) |
| `POST /planner/drafts` | guest | Draft from `{answers}`; `{answers, current, change}` edits it. With `answers.getting` it also returns `there` and `home` |
| `PUT /plans/:id/journey/:leg` | user | `there` or `home`: `{mode, booked?}` picks how they travel, or marks it booked. 400 for a way that does not go there, 409 once booked |
| `POST /planner/flight-options`, `POST /planner/stay-options` | guest | Partner links for the route, or for the nights |
| `POST /planner/read-booking` | user | `{kind: flight\|stay, text?, dataUrl?}` → booking facts to check |
| `GET /planner/search?destination&place&q&kind` | guest | Place and stay search before a plan exists. `kind=Stay` asks Google for places to sleep only, so "Lotte" finds the hotel and not the supermarket |
| `POST /planner/deals` | guest | Tours with a partner's own prices: [partner-links.md](partner-links.md) |
| `POST /planner/nearby` | guest | Real places around what is on screen, with where to book each: [partner-links.md](partner-links.md) |
| `POST /plans/:id/items` | user | Adds to a day. `at` is the place in the day (0 is first; left out, by its time). `replaces` is the id of a stay nobody booked, which goes; a booked one is a 400. Notes and commutes may repeat |
| `POST /plans/:id/days/:day/ideas` | user | Up to 6 ideas for a day, `{ask}` optional |
| `GET /plans/:id/days/:day/commutes` | user | Ways into the area and between the day's pinned places |
| `PUT /plans/:id/route`, `PUT /plans/:id/dates` | user | The whole route, `stops: [{id?, place, nights, country?, overnight?, early?}]`, what is left out stays as it is; set the first date |
| `PUT /plans/:id/title` | user | `{title}`, 80 letters at most; empty calls the trip after its countries again |
| `PUT /plans/:id/home-night` | user | `{on}`: travel home overnight, with a day to get home on |
| `GET /planner/places?place&q` | guest | Built-in places (fallback list) |
| `GET /plans/:id/places?day&q&want` | user | `want=eat`: food only. `want=do`: things to do, with `bookAt`, the same words searched on GetYourGuide, Klook and Viator (links only). Without it: Google Places text search biased to that day's stop (`source: google`); falls back to the built-in list (`source: catalog`) when Google is not set up or fails. 60 searches a minute per user |
| `POST /plans/:id/items/:itemId/files`, `DELETE .../files/:fileId` | user | Tickets and vouchers (`{fileName, dataUrl}`; PDF / JPEG / PNG / WebP / HEIC, 8 MB, 8 per item). A file on an item marks it `attached` |
| `GET /plans/:id/files/:fileId/link`, `GET /plan-files/:id?exp&sig` | user / signed | 10-minute signed link to open a file |
| `GET /planner/entry` | optional | Visa and entry rules, see [entry-rules.md](entry-rules.md) |
| `GET /planner/activities?destination` | guest | Things to do in a country, each with `bookAt` |
| `POST /planner/wish` | guest | A sentence about the trip → answers |
| `POST /plans/:id/ask`, `POST /plans/:id/changes`, `POST /plans/:id/undo` | user | Assistant: propose, apply, take back |
| `POST /plans/:id/read-bookings`, `POST /plans/:id/bookings` | user | Read confirmations, then save them on the right days |
| `GET /me/saved/trips` | user | Trips kept for later, newest first, each with `savedAt`. Hidden and unfinished ones are left out until they are live again |
| `PUT`, `DELETE /planner/templates/:id/saved` | user | Keeps a trip, or takes it out. Table `saved_trips`, one row for a person and a trip |
| `GET /me/bought-trips` | user | Creators' trips this person bought or had made for them, newest first |
| `PUT /plans/:id/days/:day/order` | user | `{ids, moved}`: the whole day in its new order. `moved` may come from another day. Its time is dropped when it no longer fits, a booking's never. A stay cannot change day (400); a day that changed meanwhile is a 409 |
| `PUT /plans/:id/invite` | owner | `{on, role}`: invite link |
| `POST /plans/:id/invite/email` | owner | `{emails, role}`: mails the invite link, see [Inviting by email](#inviting-by-email) |
| `PATCH/DELETE /plans/:id/people/:userId` | owner (or yourself, to leave) | Change a partner's role, remove, leave |
| `GET /plan-invites/:code`, `POST /plan-invites/:code/join` | guest / user | Look at an invite, join |
| `GET /trip/:code` | public | Invite page |
| `GET /me/plans`, `POST /plans`, `GET/DELETE /plans/:id` | user | Plans |
| `PATCH /plans/:id/stops/:stopId` | user | One of `{nights}` (0 is a day trip), `{overnight, takes}` (whose night the journey takes: `here` or `before`) or `{early}` (`before`, `bags` or empty) |
| `POST /plans/:id/items`, `PATCH/DELETE /plans/:id/items/:itemId` | user | Items and booking state |
| `GET /plans/:id/items/:itemId/quotes` | user | Always empty; kept for older apps |
| `GET /plans/:id/days/:day/offers` | user | Picks near the stay, offers by tab |
| `PATCH /plans/:id/checks/:key`, `.../files`, `.../links`, `PUT /plans/:id/travelers` | user | Before-you-go list: [entry-rules.md](entry-rules.md) |
| `GET /creators/:username/page` | guest | Public storefront in the creator's section order; trips come first until they change it (`storefrontSections`) |
| `GET /group-trips/:slug`, `POST /group-trips/:slug/join` | guest / user | Group trip and mock deposit |

The detail response for a template spreads the card and then sets `days` to the day list, so clients count days from that list.

## Thailand launch seed

`scripts/seed-thailand-creators.mjs` (run on the API box with `node --env-file=.env`, then `pm2 reload`) creates the test creators `ploy-suwan` and `rohan-iyer` (`@seed.travelhues.app`, random unsaved passwords; not real people) and upserts five free, live Thailand trips with stable ids for them and `arun-patel`. Trips are free because paid unlocks need `MOCK_PAYMENTS=on` until real payments exist.

## Countries

Thailand, Indonesia and Malaysia have areas (`planner.areas.ts`), legs between them, activities, a starter trip each and written entry rules. The visa-free countries (Nepal, Bhutan, Maldives, Mauritius, Philippines, Kazakhstan, Fiji, Macao) have areas, a starting route and entry rules, but no starter trip yet. Bali is a region of Indonesia: it is hidden from the picker (`within`), and older Bali trips keep working. China, Georgia, Armenia and Azerbaijan (visa needed) and Sri Lanka (free ETA) are at the same level.

**Sri Lanka** has two coasts with opposite seasons: the south and west are dry from December to March, the east and north from about May to September. So Mirissa, Trincomalee, Arugam Bay and Jaffna are `sea` places (their own weather decides), and the best months of the country are January to March with both coasts in the text. The railway is closed on both sides of Kandy after Cyclone Ditwah (slrailwayforum.com on 27 December 2026 and byc.lk on 28 December; the railway's own site did not answer), so the legs have no train to Kandy and send people by road to Nanu Oya for the train to Ella. Put the trains back in `planner.areas.ts` and `sri-lanka.json` when it opens. The ferry from Nagapattinam is not offered: no official page says it runs. Nuwara Eliya has a page but no weather and no month guide: NASA's square lies about 1,200 m below the town and reads about 8 degrees too warm. The trip weather there has the same fault.

## Creator studio

`/me/studio/*`, behind `UserGuard` + `CreatorGuard` (role `tcc`).

| Route | Purpose |
|-------|---------|
| `GET /me/studio` | Stats, earnings and "needs you" to-dos (DMs, calls, custom plans from commerce orders; brand offers; group trips; drafts) |
| `GET /me/studio/setup` | Guided setup progress: `{status, seen, steps [{key, done}], done, total, platformFeePercent, share, keepPercent, paymentsOpen}` ([creator-commerce.md](creator-commerce.md#who-gets-what)). Keys: `page`, `services`, `hours` (only when calls are on), `promo`, `trip`, `live` |
| `GET /me/studio/earnings` | Rows by source: unlocks (the creator's share, kept with each unlock; 80% on older ones), calls, DMs, custom plans, group trips (less 8% fee); booking and product commissions read 0 until partner reports exist |
| `GET /me/studio/builder/presets[/:name]`, `GET /me/studio/builder/catalog?place` | Build-a-trip presets (stay options A / B / own affiliate link) and day catalog |
| `POST /me/studio/trips/build` | Same body as `POST /plans`, with a number of days instead of dates. Makes a draft trip and the plan it is built in; answers with the plan, `buildsTripId` set |
| `POST /me/studio/trips/from-plan` | `{planId, story?, photos?}`: a draft from a trip they took. See "From a trip they took". Answers like `trips/build` |
| `POST /me/studio/trips/:id/plan` | `{planId}`: where the days are changed. Trips from the first builder get their plan now |
| `POST /me/studio/trips/:id/publish` | `{title, price, freeDays, who, mood, status, cover}` (`stays: [{place, url}]` from older apps still works; `cover` must be one of the trip's own pictures): copies the days from the plan into the trip. At least one day needs something on it |
| `POST /me/studio/photo` | `{dataUrl}` gives `{url}`: a picture for a place or a note. Not used within a day: deleted (`PromoPhotos.tidy`) |
| `PUT /me/studio/trips/:id/notes`, `DELETE .../notes/:noteId` | `{id?, kind, title, text, photos}`: something to read with the trip. Answers with the trip |
| `GET/POST /me/studio/trips`, `GET/PATCH /me/studio/trips/:id` | Templates: create, price, free days, publish / draft / archive |
| `GET/POST /me/studio/groups`, `GET/PATCH /me/studio/groups/:id` | Group trips (`group_trips`, `group_trip_signups`): seats, price, deposit %, inclusions, cancellation policy |
| `GET/POST /me/studio/products`, `PATCH/DELETE /me/studio/products/:id` | Promo items: the creator's own affiliate links (`creator_products`), listed / hidden, 7-day boost (mock). `POST {url}` reads the name from the shop page and refuses private hosts; `PATCH` also takes `title`, `category` |
| `PUT /me/studio/products/group`, `POST /me/studio/products/photo` | A group of promo items under one name: `{was, name, items: [{id?, title, description, url, photos}]}`, up to 20 items with 5 photos each. Items left out are deleted; no items deletes the group. The photo route takes `{dataUrl}` and gives `{url}`; hidden photo data such as the place is removed. Columns `group_name`, `description`, `photos` |
| `GET /me/studio/offers`, `POST /me/studio/offers/:id/accept\|decline` | Brand offers (`brand_offers`); two sample offers are seeded on first visit |
| `GET/PUT /me/studio/storefront` | Section order, hidden sections, featured trip, reel → trip links (`storefront_layouts`) |

### Building a trip

Creators build in the travellers' planner (`src/planner/creator-builds.ts`). The working copy is a normal row in `trip_plans` with `builds_template_id` set. It is not a trip anybody takes: it is left out of `GET /me/plans`, reminders, booking emails and the counts for admins. Every new list of plans must leave it out too, with `isBuild`.

- Travellers read the saved days of the trip, never the plan. Changes wait until the creator publishes again; until then the trip says `unpublished`. A draft always shows its plan.
- `outline()` decides what is copied: places, food, activities, tips, reels, things to buy, transport, times and the name of the stay. Never copied: prices, booking codes, notes, the way from the creator's home, rides back to the stay.
- A reel is a note with source `reel`, a thing to buy a note with source `partner`.
- Deleting the plan of a draft archives the draft. A published trip stays.

### From a trip they took

`StudioService.fromPlan`: only the owner, only a trip that is over, not one made from another creator's itinerary. The draft and its working copy get the days as `copyItems` leaves them.

- `story` puts the journal lines the creator wrote (`closedBy`) in a Story note called "How it went, Mar 2026". Lines of travel partners are never used.
- `photos`: up to 5 ids of their own trip photos. Only these become public pictures (`PromoPhotos.keep`), in the story note, with place and time cut out as always. Pictures of notes can be the cover too (`picturesIn`).
- Notes on the days become tips, so the app asks them to read the draft first. Nothing is public until they publish.

### What creators add to a trip

Migration `20270113120000_creator_trip_extras.sql`: `trip_templates.notes`, `trip_templates.link_clicks`, `trip_plans.day_titles`, `trip_videos.instagram_url`.

- **Photos and a booking link** on a sight, activity, meal or stay: `photos` (up to 5) and `bookUrl` in `POST` and `PATCH /plans/:id/items`, only while building. They live in the item's `details`, are copied to the trip when it is published, and from there to each traveller's plan with `by`, the creator's name. A copied item with a link starts as `to_book`.
- **The link never leaves as it is.** Travellers get `creatorLink: {store, by, open}` on plan items (until booked) and `link` on open days and stays of `GET /planner/templates/:id`. `open` is `GET /r/creator-links/:tripId?to=&sig=` (`creator-links.ts`): signed, so it is no open redirect; it adds one to `link_clicks` and answers 302. It is the creator's own affiliate link, not ours, and the app says so.
- **Day names**: `PUT /plans/:id/days/:day/title {title}`; empty takes it off. They move with their day when the route changes and go with their place. In the trip a chosen name has `named: true`; travellers keep it.
- **Notes** (`noteKinds`: things to know, scam alert, getting around, money, story): up to 30 for each trip, saved at once and open to everybody, also before an unlock. A plan made from the trip has `from: {tripId, by, notes}` while the trip can be seen.
- When a creator's account goes, so do their photos, and their photos, links and name are taken off the plans travellers made.

Public page: `GET /creators/:username/page` returns the storefront in the creator's section order with `services` (live creators only), `nextCall`, `stats`, `paymentsOpen`, trips, group trips and `gear`. Gear carries `openPath` (`GET /r/products/:id`, a 302 that counts a click), never the raw link. Hidden creators return 404. The app uses these studio products and layout as the storefront; the commerce kits and shelves are not used by the mobile app.

## Reviews

`trip-reviews.ts`, table `trip_reviews` (migration `20261231120000_reviews_and_video_storage.sql`, which also makes the `trip-videos` bucket). One review per traveler and creator trip, 1 to 5 stars and up to 600 characters, only from someone who has a plan made from that trip. Never the creator. Trip cards (`rating`, `reviews`) and `GET /creators` (`trips`, `rating`, `reviews`, `instagram`) show the average of real reviews only; without any, `rating` is null.

| Route | Who | Purpose |
|---|---|---|
| `GET /planner/templates/:id/reviews` | anyone | `{rating, reviews, items, mine, canReview}` |
| `PUT`, `DELETE /planner/templates/:id/review` | user | `{rating, text}`: write, change or remove your own |
| `GET /admin/trip-reviews`, `PATCH .../:id` | admin | `{hidden}` takes one off; writing it again does not bring it back |

All new tables have RLS on with no policies; only the API's service key reads them.

## Tests

`src/planner/plan-builder.spec.ts`, `src/planner/planner.http.spec.ts` (flexible and dated plans, drafts, booking reader, self plan with reflow and booking; creator build → unlock → plan → group join → products → offers → storefront → earnings; a new creator from an empty page to a paid DM, call and custom plan).

A new trip's cover is the drawing of the place with the most nights (`src/planner/trip-art.ts`, public `trip-art` bucket). Other places keep the destination's bundled drawing, and a creator trip keeps its own cover. Saved trips are not changed.

`src/planner/trip-route.spec.ts` covers routes, days and the agent's schedule; `src/planner/multi-city.http.spec.ts` trips over several countries, repeats, nights on the way, day trips and early landings.

`src/planner/trip-art.spec.ts` covers the picture choice; `src/planner/trip-together.http.spec.ts` covers sharing, roles, the public page, the assistant, undo and saving bookings.

## Related

- [creator-commerce.md](creator-commerce.md) — orders behind calls, DMs and custom plans
- Mobile screens: `travelhues-mapp/wiki/concepts/planner-screens.md`

## Weather of a trip

`GET /plans/:id/weather` (`trip-weather.ts`) gives each dated day its weather, for everyone on the trip: `{days: [{n, place, kind, sky, high, low, words, rainChance, month}], sources}`.

- `forecast`: Google's Weather API, up to ten days ahead, with `GOOGLE_MAPS_SERVER_KEY`. The Weather API must be on in the Google project, and allowed for the key. Kept three hours (Google allows a day). When the key is refused we ask again after an hour. None for Vietnam and China (no coverage) or Indonesia (Google allows no public use there). Japan and Korea need the supplier's name shown: it is in `sources`.
- `usual`: NASA POWER's averages for that month, for any other day, and whenever there is no forecast. An average, so the app must say "usual".

A place we cannot put on the map, and a trip without dates, has no weather. We do not use Open-Meteo: its free service is not for commercial apps.

## During the trip

`trip-mode.ts` (rules), `trip-mode.service.ts`. Migration `20270105130000_trip_mode.sql`: `trip_progress` (one row for a trip that was started), `trip_day_logs` (a closed day and its line, by date) and `trip_item_visits` (`visited` or `skipped`). Tables of their own: before the migration planning works as always and only these routes fail.

| Route | Purpose |
|---|---|
| `PUT`, `DELETE /plans/:id/start` | Start it for everyone, from the day before; take that back. Needs fixed dates |
| `PUT /plans/:id/items/:itemId/visit` | `{state}`: `visited`, `skipped` or empty |
| `PUT /plans/:id/days/:day/close` | `{line, visited, skipped, moved: [{id, day}]}`. Safe to send again. The last day finishes the trip |
| `DELETE /plans/:id/days/:day/close` | Open it again. Ticks stay, and so does what was moved |

- Editors may do all of it. Viewers see ticks and closed days, never the lines.
- A plan has `progress {startedAt, endedAt}`, its days `closedAt` and `line`, its items `visit`.
- "Today" is the phone's: the server only refuses a day that has not begun anywhere on earth.
- Only places to go to and notes can be moved when a day is closed. Stays and journeys follow the route.
- New dates take closed days along. A trip that is now far away counts as not started.
- A trip that is over takes ticks and lines without being started. Closing its last day then sets no `endedAt`.

### Trips that already happened

A trip whose last day is over everywhere on earth (`isOver` in `trip-mode.ts`, 12 hours behind UTC) is a completed trip, whether it was planned here or added afterwards. Nothing is stored for it, so no migration: new dates to come make it a trip to plan again.

- `todo`, `nudges`, `checks` and the weather are empty, and items have no partner links, ride or creator link. Apps that do not know past trips show nothing to book or prepare for them either.
- `missing` lists what nobody wrote down: flights, stays, ways between places. The same rows as `todo`, without `bookAt`, and empty for people who only look. The app asks about them ("Where did you stay in Krabi?"); it is never a thing to buy.
- `POST /plans/:id/copy` (`{startDate}`, or `{month?}` without dates) makes a new trip of the same days for whoever can see it (`trip-copy.ts`). It works for coming trips too. It takes places, stays, rides, notes and times. It leaves out the way from and back home, what they skipped, prices, codes, tickets, booking notes, photos and journal. Stays, flights, trains, ferries and tours that had a booking become `to_book`. A trip made from a paid itinerary can only be copied by people who unlocked it.
- `bookings` counts only what is booked ("2 bookings kept"), and `dateRange` ends with the year.
- `POST /plans` adds no journeys to sort, and `POST /planner/drafts` ignores `getting`. Both use `mayBeOver`, which is over as soon as it is somewhere on earth: people who came back yesterday are not asked how to get there.
- Niya writes down what they say they did and adds one or two well-known places to a day they say nothing about, to keep or take out (`BEEN` in `trip-ai.ts`). Our checks do not repair these days and creators' days are not used. Without the AI the days are empty, never our own ideas.
- In a trip that is over, Niya (`over`, `lookingBack`) only changes what they say they did.

Tests: `src/planner/past-trip.http.spec.ts`, `past-trip-value.http.spec.ts`.

### Niya on the way

`under-way.ts`. The app sends `now: {date, time}` (the phone's clock) with `POST /plans/:id/ask`. On a day of a started trip Niya is told the hour, the last place ticked and what is left today. A new stop for an hour of today that is gone is offered without the hour, so the one it replaces is not removed for nothing. Moves to such an hour, anything for visited places, or that change the route up to today are dropped by code, not by the prompt. Without `now`, with an impossible clock, or before the start, she answers as always. Without the AI the answer is what is left today.

- Someone on a started trip gets twice the daily questions (`AiAllowance.travelling`), for the owner and editors, until the trip ends.
- The place of the phone is never sent: the app promises that. Food and "what now" go by the stops.
- She writes no phone numbers. Trouble is sent to the help page.

### Help

`emergency.ts`: emergency numbers per country and the missions of India, on every plan as `help: [{country, countryName, names, numbers, missions, checkedOn, sources}]`, so a phone that opened the trip has them without a connection. Numbers are from the UK government's travel advice; missions from their own sites, or the list of the Ministry of External Affairs when a site could not be read (Indonesia, Maldives, Mauritius, Nepal, and the second mission of a country). Missions only for an Indian passport. A country without numbers has empty lists, never a guess. Look at them again by June 2027 and change `helpCheckedOn`.

Tests: `src/planner/trip-mode.http.spec.ts`, `emergency.spec.ts`.

## The journal

`trip-journal.service.ts` (routes), `trip-photos.ts` (files, links), `journal-page.ts` (the shared page), `http/clean-photo.ts`. Migration `20270106120000_trip_journal.sql`: `trip_photos` (by date, like closed days) and `trip_journal_links` (a row is a journal that is shared).

| Route | Purpose |
|---|---|
| `GET /plans/:id/journal` | `{canShare, shared, code, withLines, photos: [{id, day, caption, shared, url, mine, by, canRemove}]}`. Every change below answers with it too |
| `POST /plans/:id/photos` | `{id?, day, dataUrl, caption?, shared?}`. `id` is a UUID made on the phone: the same photo sent again after a lost answer is kept once. JPEG or PNG under 8 MB, 300 for a trip, not for a day to come |
| `PATCH`, `DELETE /plans/:id/photos/:photoId` | `{caption?, shared?, day?}`, by who added it or the owner. The owner cannot share what someone kept private |
| `POST /plans/:id/journal/write` | `{memories?, days?}` gives `{source: ai\|builtin\|none, days: [{n, line}], empty: [n]}` for the days without a line. Saves nothing |
| `PUT /plans/:id/journal/share` | `{on, withLines?, fresh?}`, owner only |
| `GET /trip-photos/:id?exp&sig` | The picture for the app; the link works for three to six hours |
| `GET /journal/:code`, `/journal/:code/photos/:id` | The shared page and its pictures. Both stop at once when the link, or the photo, is not shared any more |

- **Niya writes it** (`journal-writer.ts`, `TripAi.journal`): only for a trip that is over, by people who can edit it. She gets what is on the day (places, ticks, stay, notes, photo captions) and what they typed in `memories`, never codes. A day with nothing on it is in `empty`, never made up. Lines they have are never in the answer. Without the AI each line is a plain sentence of the day's places. One request counts, only when it worked. The app saves what they keep with `PUT /plans/:id/days/:n/close`; ticks stay.
- Works for a trip that was never started, so people can keep a trip that is over.
- Location, time, phone and live-photo video are cut out of every photo before it is saved; only its turn and colours stay. Files are encrypted with the tickets (`TRIP_FILES_DIR/plans`).
- The shared page has the title, dates, places, the owner's first name, visited places, shared photos and, if chosen, the lines. Never bookings, stays, flights, codes, notes or who else was there. Not for search engines.
- View-only partners do not see the journal. New dates take photos along. Deleting the trip deletes the files; deleting an account deletes the person's photos and their journal links.

Tests: `src/planner/trip-journal.http.spec.ts`.

## The country of a trip

`homeCountry` on a trip card, `homeCountries` on a plan's `summary` and `homeCountry` on a mark (`homeCountry()` in `getting-there.ts`) is what saved things are grouped by: India for Kerala, Indonesia for Bali, United Arab Emirates for Dubai. `country` and `countries` stay as the traveller sees them.
