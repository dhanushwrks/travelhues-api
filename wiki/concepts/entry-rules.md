---
title: Entry rules and the before-you-go list
tags: [api, planner, visa, thailand, indonesia, malaysia]
sources: [Royal Thai Embassy New Delhi visa exemption page, tdac.immigration.go.th, thaievisa.go.th; checked 2026-12-21. evisa.imigrasi.go.id, allindonesia.imigrasi.go.id, lovebali.baliprov.go.id, imi.gov.my, High Commission of Malaysia New Delhi notice; checked 2026-12-22. mea.gov.in/vffin (last updated 2026-12-14), immigration.gov.np, indembkathmandu.gov.in, bhutan.travel, immigration.gov.mv, passport.govmu.org list of 2022-06-22, indembastana.gov.in, foreignaffairs.gov.fj, gov.mo; checked 2026-12-22]
updated: 2026-12-22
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
| Thailand, Indonesia, Malaysia | `IN` | Also flights, first stay, insurance, money, eSIM |
| Nepal, Bhutan, Maldives, Mauritius, Philippines, Kazakhstan, Fiji, Macao | `IN` | Written from `visa-free.ts`, see below |
| Thailand | any other | General advice: check the Thai e-Visa site; TDAC, passport, tickets still listed |
| Home country (destination = passport) | | No visa; photo ID |
| Anything else | | "Check visa rules" with general advice |

Dates: `opensOn` / `dueOn` come from the plan's first day (TDAC opens 3 days before, due on arrival; passport by 30 days before). A Thailand trip longer than 30 days flips the visa line to "apply for an e-Visa".

The Malaysia rule depends on the landing date, so `entryGuide(destination, passport, landing)` takes one. Without a date it shows the eVISA rule from 2027.

Not confirmed on an official page: the eVISA fee for Indian passports (we only name the RM 105 processing fee), and what applies to a stay that crosses 31 December 2026. Check both before changing the text.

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
| `passports` | Who is going, and `ok`, `renew` or `missing` for each. Other people's travellers come with a name and how they stand, never a date |

People who can only look at a trip get no files, links, choices or passports.

## Travellers

`travelers`: a name, the passport country and the expiry date, owned by one user, with at most one marked as themselves. **Never a passport number.** They are deleted with the account. A trip keeps the ids on its passport line; each planner changes only their own.

Tables and columns: migration `20261227120000_before_you_go.sql`. It has to be applied before this version of the API is deployed: saving a tick writes the new columns.

## Routes

| Route | Auth | Purpose |
|-------|------|---------|
| `GET /planner/entry?destination=&passport=` | optional | Guide with rules, sources and `checkedOn`; passport defaults to the signed-in traveler's |
| `PATCH /plans/:id/checks/:key` | user | `{done}` or `{choice}` |
| `POST /plans/:id/checks/:key/files`, `DELETE .../files/:fileId` | user | `{fileName, dataUrl}` |
| `POST /plans/:id/checks/:key/links`, `DELETE .../links/:linkId` | user | `{url, label}`; also under `/plans/:id/items/:itemId` |
| `PUT /plans/:id/travelers` | user | `{ids}` of your own travellers on this trip |
| `GET`, `POST /me/travelers`, `PUT`, `DELETE /me/travelers/:id` | user | `{name, passportCountry, passportExpiry, isMe}` |

Plan views carry `entry` (headline, summary, passport, sources, checkedOn) and `checks`.

## Keeping it right

When a rule changes: update `entry-rules.ts` (text and `checkedOn`), this page and the log. Change `visaFreeCheckedOn` only after reading every page again. Only link official sites (embassy, `tdac.immigration.go.th`, `thaievisa.go.th`, `evisa.imigrasi.go.id`, `malaysiavisa.imi.gov.my`, Passport Seva).
