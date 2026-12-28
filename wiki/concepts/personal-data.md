---
title: Files and personal data
tags: [api, security, privacy, admin]
sources: [src/http/sealed-files.ts, src/people/replaced-uploads.ts, src/file-backup/unused-uploads.ts, src/controls/masking.ts, src/store/store.service.ts]
updated: 2026-12-27
---

# Files and personal data

## Uploaded files are encrypted

`src/http/sealed-files.ts` is the only way uploads touch the disk: `saveFile`, `openFile`, `removeFile`, `sealFile`, `sendFile`. Tickets, visas and vouchers, and files sent in a Priority DM (`TRIP_FILES_DIR`, `plans/`), profile pictures and videos (`MEDIA_DIR`) are kept as AES-256-GCM in pieces of 64 KB, each file with its own key made from the server's key. A piece that was changed does not open. Byte ranges still work.

- **The key**: `FILE_KEY` (32 bytes, hex or base64). Without it the server makes one on first use in `FILE_KEY_PATH`, or `file.key` next to `STORE_PATH`, readable only by its own user. **Keep a copy somewhere else: without the key the files are lost** ([how](upload-backup.md#keep-a-safe-copy-of-the-key)). A key next to the files protects a copied file or folder, not someone who has the whole disk; `FILE_KEY` from a secrets store does. When `FILE_KEY` is set later, files locked with `file.key` still open while that file is there.
- **Older files** are locked when the server starts, and can be read meanwhile. After that, an older version of the API cannot read them, so going back means going back with this module.
- **Trip photos** are cleaned first (`src/http/clean-photo.ts`): where, when and with which phone they were taken is not kept. They are in `plans/` with the tickets.
- **Backup**: a locked copy of each file goes to a private bucket and leaves it when the file is deleted, see [[concepts/upload-backup]]. The key never goes there.
- **Not locked by us**: creators' trip videos. They are public, and live in the `trip-videos` storage bucket.

## Replaced and unused uploads

- **A new profile picture, cover or intro video deletes the old file**, after the profile was saved (`dropReplaced` in `people.service.ts`). One that anything still mentions stays: `mentions` on the content, planner, commerce and trips stores reads all they hold. A refused or failed save deletes nothing.
- **Stories and short videos carry a copy of the creator's picture.** `StoreService.refreshCreator` first puts the new one on them, in the database too. When that fails the old file stays, because they still show it, and the next profile change tries again.
- A page somebody has open can point at the old picture until it is loaded again.
- **Not deleted by the app**: an upload that was never used (`POST /media` does not note whose it is), a picture taken off a story, and pictures replaced before this. They stay after the account is deleted, until somebody runs:

```
npm run files:unused                lists them, changes nothing
npm run files:unused -- --delete    deletes them for good, also from the backup
```

Run it on the server, in the folder of the API, after a build. It looks for each file of `MEDIA_DIR` in every table of the migrations and in the JSON files beside `STORE_PATH`. In doubt a file stays: when it is newer than 7 days (by the date on disk, which locking or restoring a file renews), or when only a JSON file mentions it. It stops without a list when a table cannot be read, when the database shows no profiles, or when none of the files is mentioned anywhere. Look at a listed file at `/media/<name>` on the API before deleting: nothing brings it back. Tickets and trip photos are not looked at.

## Personal data

| Who asks | Traveller | Creator |
|----------|-----------|---------|
| Themselves | everything | everything |
| The public page (`/people/:username`) | name, username, bio, pictures. Never email, date of birth, passport country, home city, home airport or countries visited | also country and countries visited, which are on their page |
| An admin | name, username and email partly hidden | name and username as on their page, email partly hidden |

`src/controls/masking.ts` hides them: `A*** K***`, `as***`, `as***@example.com`, `***` for a date of birth. It covers accounts, the waitlist (name and date of birth), referrals, trip reviews, who asked the AI most, and the lines of the history. An admin finds an account by part of a name, or by the **whole** email: part of one finds nothing, or it could be guessed letter by letter.

`POST /admin/desk/people/:id/unmask` and `POST /admin/desk/waitlist/:id/unmask`, both `{reason}`, answer with the full details. The reason is written to the history first. Everyone signs in with the same admin account, so the history says why and when, not who.

A new admin route that returns a person uses `shownName`, `shownHandle` and `maskEmail`. Trips, tickets, and passport and visa dates are never on an admin route.

Invite emails and callback requests also hold names, addresses and phone numbers. They are hidden the same way and deleted on their own dates: [[concepts/partner-invites]]. Addresses that travellers invite to a trip are not kept at all: [[concepts/trip-planner]].

## Where accounts are kept

Profiles, waitlist requests and creator invites are held in memory and changed through `StoreService.updateCommunity`, which writes the rows that changed to `profiles`, `waitlist` and `creator_invites` in the same call. A refused write fails the request and undoes the change, a missing column included. The server reads only the database at start; `data/people.json` beside it is a copy.
