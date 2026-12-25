-- The API writes these two with every profile. Without them no profile edit
-- was kept: it lived in memory until the next restart.

alter table public.profiles
  add column if not exists has_password boolean not null default false,
  add column if not exists username_changed_at timestamptz;

update public.profiles
set has_password = true
where deleted_at is null
  and exists (select 1 from auth.identities where user_id = profiles.id and provider = 'email');

-- Null means a traveller may still change their handle once. Someone who chose
-- it at sign-up has had that; `user-xxxxxxxx` was given to them.
update public.profiles
set username_changed_at = 'epoch'
where role = 'traveler'
  and username_changed_at is null
  and username <> 'user-' || left(id::text, 8);

notify pgrst, 'reload schema';
