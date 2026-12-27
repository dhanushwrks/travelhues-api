# TravelHues ecosystem

Five repositories share product vocabulary and API contracts. Each repo has its own `wiki/`; keep this page aligned across repos when links or ports change.

| Repo | Role | Default local |
|------|------|----------------|
| `travelhues-mapp` | The product: Flutter app for travellers and creators, Android first | `flutter run` |
| `travelhues-api` | The one backend: NestJS API + Supabase | `npm run start:dev` → port **4000** |
| `travelhues-admin` | Admin website, admin.travelhues.in | `npm run dev -- --port 3002` |
| `travelhues-app` | Public website app.travelhues.in: trips, places, creators, joining by invite. No sign-in | `npm run dev` → port **3000** |
| `travelhues-landingpage` | travelhues.in: landing page, waitlist, privacy, terms. No wiki of its own | `node build.mjs` |

Typical checkout layout: sibling folders under the same parent directory.

## Integration

- App and admin call this API via `NEXT_PUBLIC_API_URL`.
- Admin routes require `Authorization: Bearer` with a pass from `POST /admin/login` (email and password, 12 hours, 5 tries a minute) or `ADMIN_TOKEN` for scripts. The server keeps only `ADMIN_EMAIL` and a scrypt `ADMIN_PASSWORD_HASH`; changing either signs everyone out.
- Public routes: see [overview.md](overview.md) and repo `README.md`.
- Content schema: `supabase/migrations/`.

## Wiki workflow

1. Put immutable inputs in `raw/`.
2. Own API/module documentation here; link from app/admin wiki for UI-only behavior.
3. On route or schema changes, update this wiki before sibling repos.
