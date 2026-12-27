# Admin desk

`src/controls/`, behind `AdminGuard`. `ControlsService` holds what admins have set in memory and in the table `admin_controls` (one row for each key), or `admin-controls.json` next to `STORE_PATH` without Supabase. Without the table everything reads as "nothing set" and saving answers 503.

| Route | What |
|-------|------|
| `GET /admin/desk` | Numbers, trips for each of the last 30 days (Indian days), creators waiting, and what needs an admin |
| `GET /admin/desk/people?q=&show=` | Accounts (`creators`, `travellers`, `suspended`), at most 100, partly hidden: [personal-data.md](personal-data.md) |
| `POST /admin/desk/people/:id/unmask` `{reason}`, `POST /admin/desk/waitlist/:id/unmask` `{reason}` | Full personal details, written to the history |
| `POST /admin/desk/people/:id/suspend` `{reason}`, `/restore` | See below |
| `GET /admin/desk/content` | Creators' trips, group trips and promo items |
| `POST /admin/desk/content/:kind/:id/take-down` `{reason}`, `/put-back` | `trips`, `groups`, `products` |
| `POST /admin/desk/content/trips/:id/feature` `{on}` | Featured trips come first in `liveTemplates()` |
| `GET /admin/desk/costs`, `PUT /admin/desk/costs/:country` `{perDay: [n, n, n] or null}` | Trip costs; `null` goes back to the figures in `trip-budget.ts` |
| `GET /admin/desk/entry-rules` | Visa rules for an Indian passport, due again 60 days after `checkedOn`. Read only: rules stay in code with their sources |
| `GET`, `PUT /admin/desk/ai` | Today's use, limits (over `AI_DAILY_LIMIT` and the others), `paused` |
| `GET /admin/desk/payouts` | Owed by the rule of `POST /admin/payouts/run`, and what was recorded |
| `GET /admin/desk/history` | The last 300 changes made here, and changes to fees and creators' shares ([creator-commerce.md](creator-commerce.md)) |

**Suspended** is not `profile.disabled`. A person sets `disabled` themselves and signing in lifts it. A suspension is only lifted by an admin: sign-in and every signed-in request are refused. It also sets `disabled`, so everything that hides a switched-off creator hides them too, and restoring puts back what `disabled` was.

**Taken down** content is gone from the catalog, its own page and the storefront. Travellers who already have the trip keep it. A creator who tries to make the trip live again is told the reason.

Not covered: website stories (they have `/admin/stories`) and creator videos (`/admin/trip-videos`).

## Trips on the website

`src/website/`. app.travelhues.in always shows the trips Travelhues wrote (they live in travelhues-app, `src/lib/explore/trips.ts`). Creators' trips come from `GET /website/trips`, which holds only what an admin picked with `POST /admin/website-trips`. Ids are a trip id, or `story/itinerary`. Only free trips of two days or more whose places are on the map can be picked; the list says why others cannot. Each change goes in the history.
