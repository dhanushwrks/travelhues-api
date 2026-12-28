# Pro, and plans that learn from creators

Migration `20270109120000_pro_and_creator_days.sql`, edge function `supabase/functions/embed`.

## Pro

`src/planner/pro.service.ts` is the only place that knows who has Pro (`pro_passes`: one row a person, `source`, `starts_at`, `ends_at`; no end means until it is taken back). Guests never have it.

To put something behind Pro: add a line to `proFeatures`, then ask `pro.allows(who, 'key')` where it runs, or `pro.need(who, 'key')` on a route that is Pro only. `need` answers 403 with `code: 'pro_needed'` and the feature. `ProService` comes with `PlannerCoreModule`.

| Route | Purpose |
|---|---|
| `GET /me/pro` | `{active, endsAt, priceInr, onSale, waiting, features: [{key, title, allowed}]}` |
| `POST /me/pro/wait` | They want to hear when Pro opens. Same answer as `GET /me/pro` |
| `PUT /admin/desk/people/:id/pro` | `{days?}`: a gift, for so many days or until taken back |
| `DELETE /admin/desk/people/:id/pro` | Take it back |

What Pro opens today: `creatorDays` (below), `moreNiya` (twice the daily questions, `AiAllowance.pro`) and `noAds` (the app leaves the ads out between videos). Only list what works.

Someone who waits has a row with `source` `waiting` that ends as it starts, so it never opens anything; a gift or a sale replaces it. When the day's questions are used up, the 429 answer and `stopped` have `pro: true` if Pro would give more: the app then shows its Pro page.

Selling Pro is not built: `priceInr` is 299 a month and `onSale` is false, no payment, no store subscription. A payment sets the same row with its own `source`.

## Creators' days

For Pro travellers, a draft looks up to three days creators planned that are like the trip, and Niya learns from them (`creator-days.ts`, `day-vectors.ts`).

- `creator_days` holds a vector, place, country and hash for each day, never the text. Only days anybody may read: all of a free trip, the open days of a paid one. Private trips are never read.
- `CreatorDays.sync` runs at the start and every ten minutes: new and changed days are embedded, others removed. No script to run by hand.
- A match counts only while its trip is live and its day unchanged, checked in memory. A trip taken down is not used from that moment.
- Vectors come from Supabase's own `gte-small` in the `embed` function (mostly English, 384 numbers). It needs no other key. It checks the project's secret key itself.
- Which days count is decided in memory by `likeTowns` (`like-places.ts`), before the search. It goes by the country a place is in, so a trip to "UAE" finds days written under "Dubai", and "Munnar" or "India" those under "Kerala". Accents and a few other names (Cochin, Cappadocia) do not matter. A state or town typed as the whole trip gives only its own days, not all of its country.
- With fewer than three days in the towns they asked for, days from towns within 160 km in a straight line, in the same country, fill the rest. Niya reads "Nearby, about 153 km from Chiang Rai" before them, and uses their places only when the trip goes there or as an easy day trip.
- Towns we hold no position for (`planner.areas.ts`) are looked up on Google Maps (`PlannerService.findTown`, in memory only), at most 12 for a plan and 2 s, at the same time as the search. A late answer counts for the next plan.
- The draft has `inspiredBy: [{id, slug, title, creator}]`: trips Niya says she used, or with a place that is in the plan. The app thanks them by name.
- If the search is slow (3 s and 2 s), off, or finds nothing alike enough, the plan is written without examples.
- Days with only tips (the flight home) are left out.
- Checked with real trips on 2026-12-24: days in the same place score 0.86 to 0.94 whatever was asked, so `alike` hardly filters; the order is what counts. Search takes about 0.2 to 0.6 s.

Tests: `src/planner/creator-days.http.spec.ts`.
