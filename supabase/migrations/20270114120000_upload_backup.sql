-- A copy of every upload (tickets, photos, profile pictures), already locked
-- with the server's own key. Private, and without a policy: only the API, with
-- the service key, reads or writes it. Leave object versioning off, or files of
-- deleted accounts would stay as old versions.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('upload-backup', 'upload-backup', false, 52428800, array['application/octet-stream'])
on conflict (id) do update set public = false;
