---
title: Entry rules and the before-you-go list
tags: [api, planner, visa, thailand, indonesia, malaysia, japan, korea, vietnam, hong-kong, schengen, uae, turkey, singapore, china, georgia, armenia, azerbaijan, sri-lanka]
sources: [Royal Thai Embassy New Delhi visa exemption page, tdac.immigration.go.th, thaievisa.go.th; checked 2026-12-21. evisa.imigrasi.go.id, allindonesia.imigrasi.go.id, lovebali.baliprov.go.id, imi.gov.my, High Commission of Malaysia New Delhi notice; checked 2026-12-22. mea.gov.in/vffin (last updated 2026-12-14), immigration.gov.np, indembkathmandu.gov.in, bhutan.travel, immigration.gov.mv, passport.govmu.org list of 2022-06-22, indembastana.gov.in, foreignaffairs.gov.fj, gov.mo; checked 2026-12-22. in.emb-japan.go.jp, mofa.go.jp, services.digital.go.jp, overseas.mofa.go.kr/in-en, e-arrivalcard.go.kr, evisa.gov.vn, vietnam.travel, prearrival.immigration.gov.vn; checked 2026-12-23. immd.gov.hk, gov.hk, home-affairs.ec.europa.eu; checked 2026-12-23]
updated: 2026-12-28
---

# Entry rules and the before-you-go list

Code: `src/planner/entry-rules.ts`. Rules live in code, not the database, so a correction reaches every plan at once. Plans store what a traveler did about each rule: ticked or not, the choice made, and who is going (`trip_plan_checks`: `key`, `done`, `choice`, `travelers`).

## Passport

The traveler's passport is `profiles.country` (the app's onboarding asks "Which passport do you travel on?"; Edit profile calls it "Passport country"). When it is empty the API uses `IN` and says so (`passportAssumed: true`).

## What we hold

| Destination | Passport | Rules |
|-------------|----------|-------|
| Thailand (`TH`) | `IN` | Written rules: visa-free 30 days (since 15 September 2026; 60 before), passport valid 6 months, Thailand Digital Arrival Card (free, per traveller, 3 days before landing), proof of funds (20,000 baht per person / 40,000 per family may be asked) |
| Indonesia (`ID`), and Bali as part of it | `IN` | Visa on arrival or e-VOA (IDR 500,000, 30 days, single entry, one per person, apply 14 days to 48 hours before), passport 6 months from landing, All Indonesia arrival card (free, 3 days before), Bali levy (IDR 150,000 once; only on trips with Bali places) |
| Malaysia (`MY`) | `IN` | Landing before 1 January 2027: no visa, 30 days. From 1 January 2027: eVISA before departure (official site only, 7 working days or more ahead, printed copy). Passport 6 months, arrival card within 3 days (moves to MyNIISe from 1 January 2027), funds |
| Japan (`JP`) | `IN` | Visa through VFS, from 3 months before; ₹500 since 1 July 2026 plus the VFS charge; eVISA, one entry, up to 90 days, shown live on the phone at check-in. Visit Japan Web is optional |
| South Korea (`KR`) | `IN` | Visa from the embassy or consulate of the home state; ₹3,600 single, ₹8,100 multiple since 1 August 2026, plus the centre's charge. e-Arrival card, free, within 3 days; on paper for a landing up to 6 January 2027, while the site is closed |
| Vietnam (`VN`) | `IN` | e-Visa, US$25 single or US$50 multiple, up to 90 days. Pre-arrival form online |
| United Arab Emirates (`AE`), also as Dubai or Abu Dhabi | `IN` | Tourist visa of 30 or 60 days through an airline, hotel or agent (Dubai: AED 200 or 300 plus 5%), with insurance and a ticket out. 14 days on arrival with a US green card or a UK or EU residence visa |
| Turkey (`TR`) | `IN` | e-Visa (one entry, one month) with a valid US, UK, Irish or Schengen visa or permit; otherwise a visa from a Turkish mission, a month ahead, with insurance |
| Singapore (`SG`) | `IN` | Visa through an authorised agent or local contact, S$30, in the 30 days before arrival. SG Arrival Card, free, within 3 days including the day of arrival |
| China (`CN`) | `IN` | Visa: form online, approval by email, then the passport to the Embassy in New Delhi or the Consulate in Mumbai (Maharashtra, Karnataka) within 30 days. ₹2,900 single, ₹4,400 double until 31 December 2027, demand draft, 7 working days. Entry within 90 days of the form. Arrival card free, online or at the airport. Police registration within 24 hours outside hotels |
| Georgia (`GE`) | `IN` | e-Visa US$20 + 2%, identity check US$15 within 24 hours, 5 working days. No visa for 90 days in 180 with a valid visa or permit of the 50 countries of Ordinance 256. Insurance of 30,000 GEL is compulsory |
| Armenia (`AM`) | `IN` | e-Visa in 3 working days with a visa or permit of listed countries, or with an invitation. No visa with a US, EU, Schengen or Gulf residence permit valid 6 more months, 1 July 2026 to 1 July 2027. AMD 3,000 (21 days) or 15,000 (120 days) |
| Azerbaijan (`AZ`) | `IN` | e-Visa US$20 in 3 working days, or US$60 in 3 hours; one visit of up to 30 days. On arrival with a Gulf residence permit. Flights only: land borders are closed. Register a stay of over 15 days |
| Sri Lanka (`LK`) | `IN` | ETA online before arrival, free for 40 countries since 25 May 2026. 30 days from the first arrival, two entries within them (`everyVisit`). Longer for a fee. Passport valid 6 months, return ticket, proof of funds without an amount |
| Sri Lanka (`LK`) | others | Sent to eta.gov.lk (`visaSites`). No word of an arrival card: `rulesFor` only names one when the country's own rules have it |
| Thailand, Indonesia, Malaysia, Japan, South Korea, Vietnam | `IN` | Also flights, first stay, insurance, money, eSIM |
| Nepal, Bhutan, Maldives, Mauritius, Philippines, Kazakhstan, Fiji, Macao | `IN` | Written from `visa-free.ts`, see below |
| Thailand | any other | General advice: check the Thai e-Visa site; TDAC, passport, tickets still listed |
| Home country (destination = passport) | | No visa; photo ID |
| Anything else | | "Check visa rules" with general advice |

Dates: `opensOn` / `dueOn` come from the plan's first day (TDAC opens 3 days before, due on arrival; passport by 30 days before). A Thailand trip longer than 30 days flips the visa line to "apply for an e-Visa".

The Malaysia rule depends on the landing date, so `entryGuide(destination, passport, landing)` takes one. Without a date it shows the eVISA rule from 2027.

Not confirmed on an official page: the eVISA fee for Indian passports (we only name the RM 105 processing fee), and what applies to a stay that crosses 31 December 2026. Check both before changing the text. Nor these, read on 2026-12-23: how long a Japan or Korea visa takes (no official time is published), and when to file Vietnam's pre-arrival form or at which airports it is asked (the 3 days come from travel guides; the text says no airport list was found). After 6 January 2027 check that the Korea card is open again and drop the paper version.

Not confirmed for the UAE, Turkey and Singapore, read on 2026-12-28. UAE: the embassy in New York says a US *visa* is enough for 14 days on arrival and AED 100, Dubai immigration says a green card and shows 253, so the text sends people to their airline; a 2025 embassy notice that added residence permits of more countries is no longer online, so it is not mentioned. Turkey: the e-Visa site's own conditions for Indians and the New Delhi embassy site could not be opened, so the visa centre is not named. Singapore: how long a visa lets you stay is not on the pages, so there is no `stay`.

Not confirmed for China, Georgia, Armenia and Azerbaijan, read on 2026-12-28. China: how long a tourist visa lets you stay (so there is no `stay`), whether tickets and hotel bookings are asked, how long the online approval takes; an October notice says multiple-entry visas may still need fingerprints. Georgia: how many days the e-Visa gives an Indian passport (the site only says under 90); the Georgian embassy in the UAE sets conditions for UAE visas. Armenia: what the e-Visa site itself charges (the fees are the ministry's). Azerbaijan: the e-Visa site's own list of countries answers 403; that Indians can use it comes from the list of India's Ministry of External Affairs. The page of the Indian mission in Tbilisi answers 403 too, so `emergency.ts` has no mission in Georgia. Armenia's exemption ends on 1 July 2027: change the text then.

Sources: in.china-embassy.gov.cn, en.nia.gov.cn, evisa.gov.ge, gc-pfiles.mfa.gov.ge (Ordinance 256), gnta.ge, india.mfa.am, mfa.am, newdelhi.mfa.gov.az, migration.gov.az, mea.gov.in/vffin.

Not confirmed for Sri Lanka, read on 2026-12-28: whether an arrival card is asked. No official page we could read names one, eservices.immigration.gov.lk answered 503 and airport.lk had a certificate error, and travel sites disagree. The visa line says so. The free ETA has no end date on the official pages; the MEA list agrees on the ETA, the 30 days and two entries, and sends people to eta.gov.lk for the fee. Fire service: gov.uk says 111 (what `emergency.ts` has), Colombo city says 110. The free list also has Nepal, the US and the UK, but we have written no rules for those passports.

Sources: eta.gov.lk/slvisa, immigration.gov.lk (pages_e.php?id=60, 14 and 15), mea.gov.in/vffin, hcicolombo.gov.in, ahcikandy.gov.in, cgijaffna.gov.in, cgihambantota.gov.in, sltda.gov.lk.

## Several countries on a trip

`trip-entry.ts` makes one visit per country (one for all Schengen countries), with the day of landing. `entries` lists the guides in order; `entry` stays the first one, for older apps. Lines for the whole trip (passport, flights, stay, insurance) come once; visa, arrival card, money and eSIM come per country, with `country`, `name` and `rule` (the kind of line) and a key such as `visa@HK`. On a trip to one country the keys are as before. The trip's own country (its `destination`) keeps the plain keys, so ticks survive when a country is added.

**Schengen** (`EU`, Indian passport): one visa for 29 countries, up to 90 days in 180, asked from the country with the most nights. European Commission page, checked 2026-12-23.

**Hong Kong** needs no visa for 14 days, but Indian passport holders register online first (free, valid six months, more than one visit). It is the `before` part of a row in `visa-free.ts`, a line people tick themselves, and one registration covers coming back (`everyVisit`).

## Visa-free for Indian passports

`src/planner/visa-free.ts` feeds the Home cards (`visaFree` on `GET /planner/destinations`) and the list of a trip there. Every step comes from an official page in `sources`.

| Country | Card | Stay |
|---------|------|------|
| Thailand | No visa | 30 days (the embassy; the MEA list still says 60) |
| Nepal | No visa; passport or original voter ID | no limit |
| Bhutan | **Permit**, not visa-free; SDF ₹1,200 a person a night | no limit on the MEA list |
| Maldives | Free visa on arrival, Traveller Declaration within 96 hours | 30 days (Maldives Immigration; the MEA list says 90) |
| Mauritius | No visa | not published, so the card gives none |
| Philippines | No visa; passport valid 6 months after the stay (`passportAfterStay`) | 14 days, cannot be extended |
| Kazakhstan | No visa | 14 days, 42 in any 180 |
| Fiji | No visa | 4 months |
| Macao | No visa; MOP 5,000 or more in funds | 30 days |
| Sri Lanka | **Free ETA online**, not visa-free; its guide is in `entry-rules.ts`, only the card is here, with its own `checkedOn` | 30 days |

Left out on purpose: **Malaysia** (ends 31 December 2026), **Indonesia** (paid visa), **Seychelles** (travel authorisation with a fee), and countries that ask for a US, UK or Schengen visa first.

Not read on an official page: when to file the Philippines eTravel and the Mauritius travel form, so the text sends people to the form for that. The Philippines rule itself was read on the MEA list, not on the embassy site, which blocks automated reading.

A visa line with nothing to get is done on its own (`auto`), until the trip is longer than the stay allowed.

## A line of the list

| Field | Meaning |
|-------|---------|
| `attach` | What can be kept with it ("Visa or e-visa"). Empty: nothing, as on a visa-free line (`visaFree`) unless the trip is longer than the stay allowed |
| `choices`, `choice` | Ways to settle it: insurance (have it, going without), money (ordered, card, there), eSIM (eSIM, roaming, at the airport). A choice marks it done; an empty one opens it again |
| `files`, `savedLinks` | PDFs, pictures and https links, 8 in all. Adding one marks the line done |
| `partners`, `partnersTitle` | "Book now", "Get it now", "Buy forex". Gone once done, except eSIM |
| `auto` | Done because of the trip: flights booked, first stay booked, every passport long enough. Nothing to untick |
| `visas` | On the visa line, when one is needed and the trip has dates: who holds a visa for this country, `ok` (covers landing to the last day), `short` or `none`. The date only for the caller's own people |
| `passports` | Who is going, and `ok`, `renew` or `missing` for each. Other people's travellers come with a name and how they stand, never a date |

People who can only look at a trip get no files, links, choices or passports.

## Apps to download

`src/planner/local-apps.ts` holds the apps worth having per country, each found in the stores by its id. They are one optional line, `apps`, on the list: `{name, why, android, ios}` with the store pages, empty where an app is not in that store. The phone shows only its own store's. A country without apps has no such line.

## Visa support

An open visa line that needs an application offers Atlys (`partnersTitle` "Get visa support"). It is a stand-in: the ordinary page, no commission note, until `ATLYS_AFFILIATE_LINK` is set. Never on a visa-free line, and the official site stays first in the steps.

## Travellers

`travelers`: a name, the passport country, the expiry date and the visas they hold (`visas`: country or `EU` for the Schengen area, `single` or `multiple`, first and last day; 20 at most), owned by one user, with at most one marked as themselves. **Never a passport or visa number.** A body without `visas` leaves them as they are, for older apps. They are deleted with the account. A trip keeps the ids on its passport line; each planner changes only their own.

Tables and columns: migration `20261227120000_before_you_go.sql`. It has to be applied before this version of the API is deployed: saving a tick writes the new columns. `visas`: migration `20270102120000_traveler_visas.sql`, before the deploy.

The visa line is done on its own when every traveller's saved visa covers the trip. Entries are shown, not counted. Which visas of *other* countries also let you in (a US or Schengen visa, say) is not checked.

## Routes

| Route | Auth | Purpose |
|-------|------|---------|
| `GET /planner/entry?destination=&passport=` | optional | Guide with rules, sources and `checkedOn`; passport defaults to the signed-in traveler's |
| `PATCH /plans/:id/checks/:key` | user | `{done}` or `{choice}` |
| `POST /plans/:id/checks/:key/files`, `DELETE .../files/:fileId` | user | `{fileName, dataUrl}` |
| `POST /plans/:id/checks/:key/links`, `DELETE .../links/:linkId` | user | `{url, label}`; also under `/plans/:id/items/:itemId` |
| `PUT /plans/:id/travelers` | user | `{ids}` of your own travellers on this trip |
| `GET`, `POST /me/travelers`, `PUT`, `DELETE /me/travelers/:id` | user | `{name, passportCountry, passportExpiry, isMe, visas?: [{country, entries, validFrom, validUntil}]}` |

Plan views carry `entry` (headline, summary, passport, sources, checkedOn), `entries` (one per country) and `checks`.

## Keeping it right

When a rule changes: update `entry-rules.ts` (text and `checkedOn`), this page and the log. Change `visaFreeCheckedOn` only after reading every page again. Only link official sites (embassy, `tdac.immigration.go.th`, `thaievisa.go.th`, `evisa.imigrasi.go.id`, `malaysiavisa.imi.gov.my`, `u.ae`, `gdrfad.gov.ae`, `mfa.gov.tr`, `evisa.gov.tr`, `ica.gov.sg`, Passport Seva).
