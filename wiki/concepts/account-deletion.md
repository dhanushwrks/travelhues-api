# Account deletion

`DELETE /me` (signed in, 204) deletes the person for good. Code: `src/account/account-removal.service.ts`. `POST /me/disable` is the reversible one.

## When it says no (409)

- An order of theirs, bought or sold, is `paid`, `in_progress` or `delivered`.
- They run a group trip that has not ended and someone has paid for.

The message says which, and nothing is changed.

## What goes

- Trip plans with their days, checks and tickets (rows and files on disk), and files they put on other people's plans.
- Saved reels, places and trips, likes, comments, saves, content purchases, unlocks, phone tokens.
- Travellers with their passport dates and visas, packing lists, links they added, reviews they wrote, and notifications to them or about them.
- Forwarded confirmations, the raw emails on disk, and the addresses they send from.
- Creators they referred.
- Creator page: stories, short videos, trip videos (also in storage), trips and their reviews, services, hours, their own share, kits, templates, products, offers, storefront, extraction jobs, the application and its invite.
- Personal trips, also for the people they were shared with.
- Uploaded photos and videos that nothing else uses. Pictures they replaced went when they replaced them; ones from before that, and uploads never used, are not found here ([why, and the script](personal-data.md#replaced-and-unused-uploads)).
- The sign-in: sessions, password, Google link. The email can sign up again as a new person.

## What stays

- One nameless `profiles` row ("Deleted account", `deleted-<id>`, no email). Orders point at it. Supabase keeps the bare auth id (soft delete), because removing it cascades into `profiles`.
- Finished orders, payments and payouts. The buyer's text is cleared and their messages become "Message removed"; files they sent to a creator are deleted.
- Shared expenses on someone else's trip, so they still add up.
- Partner clicks without the person, so commissions still match.
- Trips travelers copied from a creator's template.
- Lines in the admin history that name the account (the last 300 only).

## Order of steps

Data, then sign-in, then profile. Each step can run twice, so a failure half way leaves an account that can try again. New tables that hold personal data need a line in the removal service and in this page. `account-removal.http.spec.ts` fails when a kind is added to the planner store and not thought of here.

A story goes from the database with its spots and itineraries in one delete. The rule that a day's spot must exist is checked at the end of the transaction (migration `20270116120000_story_delete_rule.sql`); before that, deleting anyone whose trip had spots on its days failed. The tests use the file store, so they cannot catch a database rule like this one: a new reference between a story's own tables needs `on delete cascade` or a deferred check.
