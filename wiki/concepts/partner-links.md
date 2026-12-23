# Partner links

How a tap on a booking button becomes a page at a partner, a click we can count, and later a commission. Code: `src/partners/`.

## The rule

The API builds every partner address. Apps and pages never hold one: they get a link with a `go` object, and send `go` back when it is tapped. There is one way out, so a partner can change without a new app.

- Nothing opens without a tap.
- `disclosure` is shown next to every link with `affiliate: true`.
- A partner's price is shown only when it comes from that partner, fresh, through a way it offers: Viator's API or GetYourGuide's own card. Never typed in, scraped or guessed.

## Partners

`partner-links.ts` holds the registry: a name, what it sells, and a function from a search to its page. Aviasales, Skyscanner (flights), Booking.com (stays), Trip.com (flights and stays), Klook, GetYourGuide, Viator (activities), Airalo (eSIM), BookMyForex (money), Atlys (visa support), Savaari and Booking.com Taxi (rides to the airport), insurance (Policybazaar's ordinary travel page, which earns nothing, until `INSURANCE_AFFILIATE_LINK` and `INSURANCE_NAME` are set). BookMyForex and Atlys also open their ordinary pages until they have a link. None of the three shows the commission note.

A partner without settings opens as a plain link and does not earn. With `<NAME>_AFFILIATE_LINK` or `<NAME>_AFFILIATE_PARAMS` it does. See `.env.example`. We use the exact link the partner account gives, because the tag names could not all be confirmed from public pages.

Savaari and Booking.com Taxi are stand-ins until we have an account: ordinary pages, `affiliate: false`, no commission note. Savaari has a page per city (Bengaluru, Mumbai, Hyderabad, Delhi, Chennai, Kochi, Kolkata) and answers any other city with a general one, so only those seven are linked. Kiwitaxi, Klook, Welcome Pickups and Trip.com transfers could not be read on 2026-12-23 and are left out.

Notes from checking the pages on 2026-12-22: GetYourGuide's open search ignores the words, so its place pages are used. Trip.com finds no hotels by name, so `tripCities` holds its number for each place; places without one, and trips without dates, have no Trip.com link. Agoda dropped the place from the link, so it is left out until there is an account link.

## Routes

| Route | Who | What |
|-------|-----|------|
| `POST /bookings/redirect` | guest | `{...go, surface, tripId?, itemId?}` → `{url, clickId, partner, affiliate, disclosure}`. 40 a minute per person |
| `GET /r/go/:partner` | guest | The same for website links: `words`, `place`, `destination`, `surface`. Answers 302. Robots are not counted |
| `GET /admin/partners?days=30` | admin | Clicks by partner and screen, commissions by currency, which partners are connected |
| `GET /admin/partners/commissions` | admin | The latest 200 |
| `POST /admin/partners/commissions` | admin | `{partner, rows}`, up to 1,000 rows. Good rows are saved, the others come back with a reason. The same booking again is an update |

`surface` names the screen: `find-flights`, `find-stay`, `add-to-day`, `item`, `bookings`, `before-you-go`, `airport-ride`, `home`, `guide:<slug>`.

## Data

`partner_clicks` (partner, trip, creator, screen, a random `ref`) and `partner_commissions` (amount in the smallest unit, `pending` / `confirmed` / `cancelled`). The partner sees only `ref`: `th` and 20 letters and digits, because Viator refuses anything but letters, numbers and dashes. A trip is saved on the click only when it belongs to the person who tapped; the creator is the one whose template the trip came from. A click that cannot be saved is logged, and the page opens anyway.

Both tables have row level security on and no policies: only the API reads them. Migration `20261225120000_partner_links.sql`. Without Supabase they live in `partners.json` next to `STORE_PATH`.

## Tours with prices

`POST /planner/deals` (guests too) takes the same body as `/planner/nearby` and answers `{ place, partner, affiliate, items }`. Each item has `title, photo, price, priceBefore, currency, rating, ratingCount, duration, go`. Code: `src/partners/viator.ts`.

- Needs `VIATOR_API_KEY`, the live one; without it `items` is empty. The sandbox key gives test data only, from the address in `VIATOR_API_BASE`.
- Uses `/search/freetext`, open to basic affiliates, in INR and for the trip's dates, then without dates when nothing is free. Kept 15 minutes. After a 429 nobody asks again until Viator allows it.
- `price` is "from, for one person". `priceBefore` is null unless it is higher. A tour without a price, a name or a viator.com page is left out.
- `go.product` is the tour's code. The click route finds its page again and adds our click as `campaign`. If that fails, a Viator search opens.

`GET /partners/price-card/:tour` is a small page with GetYourGuide's official availability widget: photo, live price, dates. Only for the nine Thailand suggestions in `src/partners/price-card.ts`, checked by hand on 2026-12-22, and only with `GETYOURGUIDE_PARTNER_ID`. Their GetYourGuide link carries it as `card`. GetYourGuide's list widget hides prices, so it is not used.

Stays have no prices: Booking.com's API needs a managed partner contract, and Stay22 had paused new sign-ups on 2026-10-16.

## Made-up offers

Listings, flight deals and hue ads whose links go to example.com are samples. The API hides them (`isSampleLink`), no longer seeds them, and the migration archives them. Nothing is deleted.

## Cards for nearby places

`POST /planner/nearby` (guests too) answers `{ place, source, similar, items }` for `{ want: 'stay' | 'do', destination, place, name?, placeId?, lat?, lng?, start?, end?, adults?, children?, infants? }`. Code: `src/planner/nearby.ts`.

- Places come from Google Nearby Search by popularity, rated 4 or more by at least 20 people, up to 8, without the one on screen. Within 4 km of a stay, 12 km of an activity, or 15 km of a town centre.
- Things to do leave out markets, malls and sculptures, which nobody sells. For a whole town, our own tour for it comes first, without a photo.
- A name that says hostel, resort or guest house looks for the same kind first (`similar: true`), then any stay.
- Each has `bookAt`: Booking.com searched for the hotel's name, Trip.com for its town, or the activity partners.
- No prices. `source` is `google`, `ours` (our own ideas, when Google does not answer) or `none`.
- Cost: one Google call (Enterprise, because of ratings) for a spot and a kind of place, kept 24 hours in memory and shared by everyone. Photos are separate calls. 60 requests a minute per person.
