---
title: Backup of uploads
tags: [api, security, privacy, deploy]
sources: [src/file-backup/, src/http/sealed-files.ts, supabase/migrations/20270115120000_upload_backup.sql]
updated: 2026-12-27
---

# Backup of uploads

Uploads live on the disk of the one API server, and a locked copy of each is in the private Supabase bucket `upload-backup`. **Not switched on yet**: it needs the steps under "For the owner".

## How it works

- **A new file goes to the bucket right away**, still locked with the server's key ([personal-data](personal-data.md)). Storage being down never fails an upload.
- **Once a day** (and two minutes after a start) everything is compared, and what the bucket misses is sent. After a failure it tries again every hour.
- **A deleted file leaves the bucket right away**, and with it everything `DELETE /me` deletes. The name is noted in `data/removed-files/` first, so a refusal or a restart only delays it: it is tried again every hour.
- **A file that is missing on the server without having been deleted keeps its copy.** That is what a lost disk looks like. The log then says to run the restore.
- A copy is never written over. When sizes differ, one of the two is damaged and the log says so.
- **Not copied**: the key, half-written files, forwarded emails (`booking-emails/`, 30 days at most), and videos in the public `trip-videos` bucket.

**Delete an upload only with `removeFile`** from `sealed-files.ts`. `unlink` would leave the copy behind; a test fails when a new file imports it.

`FILE_BACKUP=on` switches it on, only on the real server: a laptop with the same Supabase keys must not mix its files in. Deletions made while it is off are not noted, so after a pause empty the bucket and switch it on again; it fills itself.

## Why Supabase Storage and not S3

| | Supabase Storage | S3 |
|---|---|---|
| Setup | one migration, one setting | new bucket, wider role for the server, another library |
| Keys | the one the server has | the server's role |
| Cost | free up to 1 GB for all buckets, then the Pro plan ($25 a month, 100 GB) | about $0.025 per GB a month in Mumbai, no free limit to run into |
| When the AWS account is lost | copies are safe | server and copies are lost together |
| When the Supabase project is lost | the files are still on the server | the copies are safe |

On 2026-12-27 all buckets together held 7 MB, and the database knew of 5 trip photos (2 MB) and 8 profile pictures (2 MB each at most) on the server. So Supabase is simpler and costs nothing now. Two things to know:

- Past 1 GB for long, Supabase blocks requests of the **whole** project. The log warns from 500 MB in this bucket.
- Object versioning must stay off for this bucket, or files of deleted accounts would stay as old versions.

**Why the app does not read from the bucket.** The files are locked, so a phone cannot open them from there: every picture would go from the bucket to the server to the phone, slower and against Supabase's traffic limit. With a second server this changes: read from the bucket when a file is not on the disk.

## For the owner

### Keep a safe copy of the key

Without the key nobody can open the files, not even from the backup.

1. Connect to the server (AWS console, Session Manager), become the user that runs the API with `sudo su - ec2-user`, and go to the folder of the API.
2. Open `.env`. If `FILE_KEY` has a value, that is the key. Otherwise it is the one line in `data/file.key`. If both exist, keep both: older files may need the second.
3. Save it in a password manager, as "Travelhues file key". A second copy on paper in a safe place is good.
4. Never put it in Supabase, in GitHub, in an email or in a chat. The bucket is in Supabase, and the key must not be beside it.

### Switch the backup on

1. Run `supabase/migrations/20270115120000_upload_backup.sql` in the Supabase SQL editor. It makes the private bucket.
2. Set `FILE_BACKUP=on` in `.env` on the server, and wherever the master copy of `.env` is kept. Deploy.
3. After five minutes `pm2 logs travelhues-api` shows "Uploads compared with the backup: … 0 failed".
4. Test the safe copy of the key: `npm run files:restore -- --check --ask-key`, and paste it from the password manager. It opens every copy and changes nothing. Repeat this every few months.

### After the server was lost

1. Set up the new server and `.env`, with the safe copy as `FILE_KEY`. If there were two keys, put the second in `data/file.key`.
2. `npm ci && npm run build`, then `npm run files:restore`, before the API starts. It brings back what is missing, writes over nothing, and leaves out what does not open with the key.
3. Start the API. Keep `FILE_KEY` as it is.

## Limits

- Files that were deleted less than an hour before the server was lost, while Supabase was not answering, could come back with a restore.
- The backup follows what the app deletes. Uploads that were never used, and pictures replaced before the app deleted those, stay in both until `npm run files:unused -- --delete` ([how](personal-data.md#replaced-and-unused-uploads)). Run it with `FILE_BACKUP=on`, or the copies stay.
- Failures are only in the server's log; nobody is told.
