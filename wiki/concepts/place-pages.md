---
title: Pages about places, countries and Indian states
tags: [api, planner, content]
updated: 2026-12-26
---

# Pages about places, countries and Indian states

One page per place, per country and per state of India, with what to see, do, eat, where to stay, how to get around, when to go and what to look out for. Code: `src/places/`. The text is in the repository, under `content/`: it is read when the server starts and goes live with a deploy. No migration, no setting.

## The files

| File | |
|---|---|
| `content/places/<id>.json` | A place we looked into ourselves. `id` is its name in `month-guides/places.ts`, in small letters with dashes |
| `content/countries/<id>.json` | A country or region of the app. Without a file it has no page |
| `content/states/<id>.json` | A state or union territory of India, all 36: places, food, festivals, arts, history, and a permit where one is needed |
| `content/months.json` | The places of each month we prepared, best first |
| `content/dishes.json` | A free photo from Wikimedia Commons for a dish, by its name as the pages write it. Look at the photo first: no meat for a vegetarian dish |
| `content/climate.json` | Weather of all places by month (NASA POWER) |
| `content/centres.json` | Where each place is |

Researched in December 2026 from travel sites and blogs, for January to March 2027. Rules, which `scripts/check-place-guides.mjs` and the tests keep:

- Every line names the page it comes from, and a guide uses at least five different sites (a country four). Blogs are copyrighted: write the facts in our own words, never their sentences.
- No prices, ratings or number of visitors. Months and festivals have dates from a source; when next year is not announced, say so.
- No visa or entry rules unless an official site says them: those live in [[concepts/entry-rules]], kept by hand.
- An activity may link to **one tour's page** on GetYourGuide or Viator (`links`), found by search. Both sites refuse automated checks, so open a few by hand now and then. Names and links only, no prices.

`node scripts/pin-place-guides.mjs [id...]` puts the sights and the named places to eat on the map, by their Wikipedia article (`wiki`), a Wikivoyage listing of the same name, or OpenStreetMap (one request a second, credited under the page). What none of them knows stays off the map. Look at far-off ones; a position set by hand has `pin: true` and stays.

To look into another place: write its file, run both scripts, add it to `content/months.json` when it belongs in a month, and deploy.

## States of India

`states.ts` serves `content/states/`. The rules differ a little from places, and the checker keeps them:

- Every line was checked against one Wikipedia article (`wiki`), which is its source. Food, festivals and crafts share the article of the wider subject when they have none of their own.
- A `photo` is a free one from Wikimedia Commons with its maker, licence and page, and it shows the thing itself. Without one the app draws an icon.
- `permit` only for Arunachal Pradesh, Nagaland, Mizoram, Manipur and Lakshadweep, with the government's own site as source. Look at those sites when you edit it.
- The outlines are in the app, not here.

`GET /planner/guide/states` puts states with a festival this month or next in front (`next`). The app compares someone's location with `india/places` on the phone; the API never gets a location.

## Best months

`best-months.ts` makes twelve levels (`best`, `good`, `fair`, `poor`) from rain and warmth. For a country, and for places without a file of their own that are not beaches, the months a source calls best win, except where the weather of the place itself is poor. It says nothing about prices or crowds, and the app says so.

## With the weekly guides

A month in `content/months.json` shows those places on Home; only what is trending is looked up each week. For other months the weekly run chooses and writes as before. `GET /planner/month-guides` also returns `months`: this one and the next two, as far as they are ready. A card has `page`, the id of its own page, when there is one. See [[concepts/month-guides]].

## Every place of a trip has a page

`plannable.ts` lists every place someone can pick for a trip, not only those of the weekly guides. One without a file has a short page (`full: false`): weather, the rough daily budget, and what the weekly run wrote about it, if anything. What is still empty of food, getting around, good to know and tips comes from the country's file: `wide: {name, parts}` says which, and the app says "for all of Thailand". It is null when the country has no file.

Bali and Lombok are whole islands: `islands` in `month-guides/places.ts`, with their `parts` (Ubud, Seminyak, Gili Trawangan and so on). The weekly run does not choose from them. A part keeps its short page, with `within` as the way to the island.

`pageOf(place, country)` is what a stop of a trip links to (`page: {kind, id, name}` in the plan view): the island, else the place, else the country, else null. It is worked out on each read and stored nowhere.

## Routes

| Route | |
|---|---|
| `GET /planner/guide/places` | `{countries, places}` in short |
| `GET /planner/guide/places/:id` | One place |
| `GET /planner/guide/countries/:id` | One country with its places; 404 without a file |
| `GET /planner/guide/states`, `/states/:id` | The states in short, or one state |
| `GET /planner/guide/india/places` | All places of all states with where they are, for "near you" |
| `POST /planner/guide/places/:id/ask`, `/countries/:id/ask`, `/states/:id/ask` | `{message, history}` gives `{source, answer}`. Niya answers from the page. Counts toward the daily AI allowance |

Partner links of an activity are made when the page is asked for, so a changed partner id works at once. The single tour comes first, then the usual searches ([[concepts/partner-links]]).
