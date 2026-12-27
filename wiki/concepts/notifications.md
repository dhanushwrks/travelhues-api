# Notifications

The bell on Home and in the creator studio: what happened while someone was away. One inbox a person, for travelers and creators alike.
Push notifications come later and use the same lines (see [Later](#later)).

## Rules

- **Only what someone else did, what finished by itself, or what a date brings.** Nobody is told what they just did.
- **A line opens the thing it is about.** `go` is the page in the app. Opening that page any other way reads the line too (`topic`).
- **One line, not ten.** What one person changes on a trip is one line until it is read ("Added Wat Pho to Day 1, and 3 more changes"). Messages on one order join the same way.
- **Safe on a lock screen.** `title` and `body` never hold booking codes, prices, notes, message text, or passport and visa details.
- **Reminders are said once** (`onceKey`), between 8:00 and 21:00 India time. A new start date counts again.
- **Telling never breaks the action.** When a line cannot be saved, the action still goes through and the server log says so.
- Dealt with is read: a creator's answer reads the lines of that order; a found booking that is added or dismissed takes its line away. Deleting a trip, or leaving it, takes its lines away.
- Lines are kept 60 days, at most 100 a person. Deleting an account deletes its lines, and the lines that name it.

## Events

| Who | When | `kind` | Opens |
|---|---|---|---|
| Everyone on a trip | Someone joined | `trip_people` | the trip |
| The others on a trip | Someone added, moved, booked or removed something, or changed the dates, route or nights, by hand or with Niya. Not the order within a day | `trip_change` | the trip |
| One person | The owner changed what they may do, or took them off | `trip_people` | the trip, or My trips |
| Owner | Someone left | `trip_people` | the trip |
| The others | The owner deleted the trip | `trip_people` | My trips |
| Traveler | A forwarded email was read, or could not be | `booking_found` | the found booking |
| Traveler | A shared reel is ready, or could not be read | `reel` | the reel |
| Owner and editors | 30 and 7 days to go with something left to do; not in a trip's first day | `trip_reminder` | before you go |
| Owner and editors | A step opened today, like an arrival card | `trip_reminder` | before you go |
| Owner and editors | 3 days before a step must be done | `trip_reminder` | before you go |
| Everyone on a trip | It starts tomorrow | `trip_reminder` | the trip |
| Owner | A trip made from a creator's ended, and there is no review yet | `trip_review` | the creator's trip |
| Traveler | A creator accepted, answered, delivered or declined, or did not accept in time; the call link is there; the money goes back | `order`, `order_message` | the order |
| Both | A call starts within an hour | `order_reminder` | the order |
| Traveler | A creator asks for files in a Priority DM (what they ask for stays in the order) | `order_message` | the order |
| Creator | A paid DM; a call or plan request to accept; a message or a file | `order`, `order_message` | the order |
| Creator | 6 hours left to accept or answer; a call tomorrow without a link; a missed deadline | `order_reminder`, `order` | the order |
| Creator | Someone unlocked or used a trip, or bought a guide | `sale` | the trip, or Earn |
| Creator | A first review of a trip | `review` | the trip |

## Routes

Signed in only.

- `GET /me/notifications` → `{ unread, items: [{ id, kind, topic, title, body, go, by: { name, avatarUrl } | null, read, at }] }`, newest first.
- `POST /me/notifications/read` with `{ all: true }`, `{ id }` or `{ topic }` → the same list.

An app shows a plain bell for a `kind` it does not know, and does not follow a `go` it does not know.

## Where it is

- `src/notifications/notifications.service.ts`: `tell`, `settle`, `drop`. It lives in `PlannerCoreModule`, so trips, orders, reels and email can all reach it.
- `src/notifications/trip-reminders.ts`: every half hour. Orders have their own minute sweep (`OrdersService.remind`).
- Table `public.notifications` (`20270105120000_notifications.sql`), read and written only by the API. Until the migration is applied the inbox is empty and nothing else changes.

## Later

- **Push**: a table of device tokens, one sender after `tell`, and a choice of what to get (trips, bookings, creators, reminders). Asked for the first time when it helps, not on the first start.
- Lines for: a creator someone referred has joined, a trip or video TravelHues took down, group trips once people can sign up, a payout once payments are real, the best places of a new month.

Related: [Trip planner](trip-planner.md), [Booking emails](booking-emails.md), [Creator commerce](creator-commerce.md), [Reel places](reel-places.md)
