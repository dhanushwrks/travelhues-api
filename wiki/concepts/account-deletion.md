# Account deletion

`DELETE /me` (signed in, 204) deletes the person for good. Code: `src/account/account-removal.service.ts`. `POST /me/disable` is the reversible one.

## When it says no (409)

- An order of theirs, bought or sold, is `paid`, `in_progress` or `delivered`.
- They run a group trip that has not ended and someone has paid for.

The message says which, and nothing is changed.

## What goes

- Trip plans with their days, checks and tickets (rows and files on disk), and files they put on other people's plans.
- Saved reels and places, likes, comments, saves, content purchases, unlocks, phone tokens.
- Creator page: stories, short videos, services, hours, kits, templates, products, offers, storefront, extraction jobs, the application and its invite.
- Personal trips, also for the people they were shared with.
- Uploaded photos and videos that nothing else uses.
- The sign-in: sessions, password, Google link. The email can sign up again as a new person.

## What stays

- One nameless `profiles` row ("Deleted account", `deleted-<id>`, no email). Orders point at it. Supabase keeps the bare auth id (soft delete), because removing it cascades into `profiles`.
- Finished orders, payments and payouts. The buyer's text is cleared and their messages become "Message removed".
- Shared expenses on someone else's trip, so they still add up.
- Partner clicks without the person, so commissions still match.
- Trips travelers copied from a creator's template.

## Order of steps

Data, then sign-in, then profile. Each step can run twice, so a failure half way leaves an account that can try again. New tables that hold personal data need a line in the removal service and in this page.
