# Domain glossary (API)

HTTP-facing names and modules. UI copy may differ; **travelhues-app** `src/lib/types.ts` mirrors many shapes.

| Term | API / module |
|------|----------------|
| **Story** | `ContentModule`; `GET /stories`, `GET /stories/:slug` |
| **Itinerary** | Nested under story; `GET /stories/:slug/itineraries/:itinerarySlug` |
| **Spot** | Admin writes under `/admin/stories/:slug/spots` |
| **Glimpse** | `GlimpsesModule`; `GET /glimpses` |
| **Creator** | `PeopleModule`; `GET /creators/:username` |
| **Settings** | `GET /settings`, admin `GET|PUT /admin/settings` |
| **Trip traveller** | `trip_members`; roles `owner` (implicit), `editor`, `viewer`; max 2 invitees; `POST /trips/:slug/members` |
| **Reservation** | Flight / stay / event / other with signed-link attachments; `/trips/:slug/reservations` |
| **Trip expense** | Integer paise internally, rupees in JSON; split `equal`, `quantity`, `percent`, `amount`; `/trips/:slug/expenses` |
| **Settlement** | Recorded payment between travellers; `/trips/:slug/settlements` |
| **Listing** | Affiliate stay or activity (`ListingsModule`, `listings` table). Not a creator spot. `GET /listings/nearby` ranks published listings by distance, shared tags and priority; every booking tap goes through `GET /r/listings/:id/book`, which logs a click and adds `sub_id` (or the listing's `subIdParam`). Events in `listing_events`; totals via `listing_event_counts` view. |
| **Creator service** | Priority DM (`dm`), 1:1 call (`call`), custom itinerary (`custom_plan`), plan review (`plan_review`); `creator_services`. See [creator-commerce.md](creator-commerce.md) |
| **Order** | Anything paid: content unlocks and services; `orders`, with mock `payments` for now |
| **Affiliate kit** | A creator's list of items with their own affiliate links; `affiliate_kits`, `kit_items`; buy taps go through `GET /r/kits/items/:id` |
| **Extraction job** | Reel → itinerary draft from travelhues-extractor; `extraction_jobs` |
| **Saved reel / saved place** | A reel a user saved and the Google places picked from it; `saved_reels`, `saved_places`, shared analysis in `reel_sources`. See [reel-places.md](reel-places.md) |
| **Admin token** | Bearer auth on `/admin/*` routes |

Expand with per-module pages under `wiki/modules/`.
