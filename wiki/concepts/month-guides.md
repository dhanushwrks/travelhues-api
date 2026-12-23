---
title: Best places of the month
tags: [api, planner, content]
updated: 2026-12-23
---

# Best places of the month

Once a week the server chooses the best places for the coming month and writes a guide to each. The app's Home shows them. Code: `src/month-guides/`. Rows: `month_guides`.

Months prepared by hand (January to March 2027) come from `content/` instead: see [[concepts/place-pages]].

## The weekly run

`MONTH_GUIDES=on` starts it (off without). The server looks every hour; it chooses again when the last choice is a week old. An admin can also run it at once.

1. **Facts** (`sources.ts`): one request at a time, with a pause.
2. **Choosing** (`choose.ts`): up to 12 places from `places.ts`. Weather counts most, then growing interest, how many people read about it, and dated events from `seasons.ts`. Over 8 mm of rain a day is never "best". At most 3 places of a country, 4 of Thailand, and 2 of those beaches or not beaches. Places whose article has too little about transport or sights are left out (`thin`).
3. **Writing** (`write.ts`): Gemini writes from the source texts only. Nothing is asked of it when no source changed since last time.

It can stop at any point (the AI is busy, a source is down) and goes on an hour later where it was. Each place needs one AI request of 11,000 to 28,000 tokens; a run took about five minutes. It uses the same key as people's requests, and stops while an admin has paused the AI.

## Nothing without a source

Every line the AI returns copies the sentence it stands on. `readGuide` finds the source that sentence is in and credits it (the AI often names the wrong one), and drops the line when it is in none, when a number in it is not near the sentence, or when it has a link or a phone number. A reason to go and a festival must also name the month (`speaksOf`). Holidays, "one of the driest months", the climate, the map and what is trending come straight from data, without AI.

A guide goes live by itself when it is complete (`complete`): a summary, 2 things to know, 2 ways to get around, 2 foods, 2 scams or dangers, 3 places on the map. Otherwise it waits as `review` until an admin puts it live. A thin new version never replaces a complete one. What an admin hides stays hidden for that month.

The check proves the sentence exists, not that the AI read it right. People can open the source under each line.

## Sources and what they ask for

| Source | For | Rules |
|---|---|---|
| Wikivoyage | Most text, places on the map | CC BY-SA 4.0: credit with a link, and **our adapted text is shared under the same licence**. The guide page says so. Its pictures have their own licences; we do not use them |
| GOV.UK travel advice | Laws, scams, safety | Open Government Licence, with its credit line. Only `Safety and security` and `Regional risks`: entry rules there are for British people |
| NASA POWER | Climate, averages of 2001 to 2025 | Credit. `T2M_MAX` is the hottest hour of a month, not a usual day: use the mean and half of `T2M_RANGE` |
| Wikipedia page views | Trending: the last 28 days against the 28 before | CC0. It is what people read about, so say that, not "most visited" |
| Google's holiday calendars | Public holidays | Names and dates only |
| Tourism Authority of Thailand news | Thai festivals of the month, once their post is out | Facts in our own words with a link |

Wikimedia allows 10 requests a minute, or 200 to a program that says who runs it. Set `GUIDES_USER_AGENT` to a name with a contact page, such as `Name/1.0 (https://example.com/contact)`. Without it the job works, only slower.

Google's places (popular food, things to do, stays) are never stored: the app asks `POST /planner/nearby` live, with `want: 'eat'` for places to eat, which have no partner links.

## Routes

| Route | |
|---|---|
| `GET /planner/month-guides` | `{month, label, name, guides, months}`: the live cards of the coming month, or of this month while the coming one is not ready. `months` has the same for the coming month and the two after it, as far as they are ready |
| `GET /planner/month-guides/:id` | One guide: climate, why, know, ease, arriving, around, festivals, food, scams, safety, points, trending, sources |
| `GET /admin/month-guides` | All of the month, with their status and what stopped the last run |
| `POST /admin/month-guides/run` | Run now; answers at once |
| `PATCH /admin/month-guides/:id` | `{status}`: `live` or `hidden` |

Migration: `20270104120000_month_guides.sql`. Without it Home simply shows no guides, but the job cannot save, so apply it before setting `MONTH_GUIDES`.

To add a place: it must be in `planner.areas.ts` under the same name, and its Wikivoyage article must be a real one, not a list of places with the same name (`Krabi` is; we use `Ao Nang`).
