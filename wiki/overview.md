# travelhues-api overview

The one backend of Travelhues (NestJS, TypeScript): trips and Niya, bookings, entry rules, place pages, creators and their orders, notifications, partner links, the admin desk, and the older stories and videos. Content lives in Supabase (see migrations); tests may use `STORE_PATH` JSON override.

## Run

```bash
npm install
npm run start:dev
```

Listens on **port 4000** on all interfaces. Copy `.env.example` → `.env` (`ADMIN_TOKEN`, Supabase keys).

## Modules

| Module | Path |
|--------|------|
| Trips, Niya, bookings, entry rules, journal, packing, Pro, creator studio | `src/planner/`, see [trip-planner](concepts/trip-planner.md) |
| Pages of places, countries and states, search by meaning | `src/places/`, texts in `content/` |
| Best places by month | `src/month-guides/` |
| Bookings from forwarded emails | `src/booking-mail/` |
| Reels to places, saved places | `src/reels/` |
| Creators' services and orders | `src/commerce/` |
| Invites, approval, callbacks | `src/partner-invites/` |
| Booking partners, links and clicks | `src/partners/` |
| Notifications | `src/notifications/` |
| Creator trips for the website | `src/website/` |
| Deleting an account | `src/account/` |
| Backup of uploads | `src/file-backup/`, see [upload-backup](concepts/upload-backup.md) |
| Google Maps | `src/maps/` |
| Flight deals, ads between videos, creator referrals | `src/flight-deals/`, `src/hue-ads/`, `src/referrals/` |
| Content: stories and finds | `src/content/` |
| Admin | `src/admin/`, and the admin desk in `src/controls/` |
| Glimpses | `src/glimpses/` |
| People / creators | `src/people/` |
| Auth | `src/auth/` |
| Marks, purchases | `src/marks/`, `src/purchases/` |
| Affiliate listings (stays and activities near a spot) | `src/listings/` |
| Trip collaboration (travellers, reservations, expenses) | `src/trips/` (`TripsModule` HTTP; `TripAccessModule` shared roles) |

Route list: repo `README.md`.

## Deploy

`infra/ec2.yaml`, `scripts/deploy.sh`, PM2 via `ecosystem.config.cjs`. Needs a fresh AWS sign-in. Run a new migration before the deploy that uses it. A merge to `main` does not deploy: on 2026-12-27 [pull request 42](https://github.com/dhanushwrks/travelhues-api/pull/42) was merged and still waiting.

## Related

- [ecosystem.md](ecosystem.md)
- [concepts/domain-glossary.md](concepts/domain-glossary.md)
- [SCHEMA.md](SCHEMA.md)
