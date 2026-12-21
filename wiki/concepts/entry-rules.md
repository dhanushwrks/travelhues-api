---
title: Entry rules and the before-you-go list
tags: [api, planner, visa, thailand]
sources: [Royal Thai Embassy New Delhi visa exemption page, tdac.immigration.go.th, thaievisa.go.th; checked 2026-12-21]
updated: 2026-12-21
---

# Entry rules and the before-you-go list

Code: `src/planner/entry-rules.ts`. Rules live in code, not the database, so a correction reaches every plan at once. Plans only store which rule keys a traveler ticked (`trip_plan_checks.key`).

## Passport

The traveler's passport is `profiles.country` (the app's onboarding asks "Which passport do you travel on?"; Edit profile calls it "Passport country"). When it is empty the API uses `IN` and says so (`passportAssumed: true`).

## What we hold

| Destination | Passport | Rules |
|-------------|----------|-------|
| Thailand (`TH`) | `IN` | Written rules: visa-free 30 days (since 15 September 2026; 60 before), passport valid 6 months, Thailand Digital Arrival Card (free, per traveller, 3 days before landing), proof of funds (20,000 baht per person / 40,000 per family may be asked), return ticket and first stay, insurance and money (optional) |
| Thailand | any other | General advice: check the Thai e-Visa site; TDAC, passport, tickets still listed |
| Home country (destination = passport) | | No visa; photo ID |
| Anything else | | "Check visa rules" with general advice |

Dates: `opensOn` / `dueOn` come from the plan's first day (TDAC opens 3 days before, due on arrival; passport by 30 days before). A Thailand trip longer than 30 days flips the visa line to "apply for an e-Visa".

## Routes

| Route | Auth | Purpose |
|-------|------|---------|
| `GET /planner/entry?destination=&passport=` | optional | Guide with rules, sources and `checkedOn`; passport defaults to the signed-in traveler's |
| `PATCH /plans/:id/checks/:key` | user | Tick a rule (`{done}`) |

Plan views carry `entry` (headline, summary, passport, sources, checkedOn) and `checks` (key, title, sub, steps, links, urgent, optional, opensOn, dueOn, done).

## Keeping it right

When a rule changes: update `entry-rules.ts` (text and `checkedOn`), this page and the log. Only link official sites (embassy, `tdac.immigration.go.th`, `thaievisa.go.th`, Passport Seva).
