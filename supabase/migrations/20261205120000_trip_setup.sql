-- Trip setup: dates, getting there (bus, train, drive), invites, shared inbox,
-- a document vault, a chat room, and push-token registration.
-- The Nest API (service_role) is the only writer. trip_messages is the
-- exception: members can read rows so Supabase Realtime can stream them.

create table public.trip_details (
  story_slug text primary key references public.stories (slug) on delete cascade,
  start_date text not null default '',
  days integer not null default 1 check (days between 1 and 30),
  origin text not null default '',
  setup_step text not null default 'done' check (setup_step in ('getting-there', 'invite', 'done')),
  source_itinerary jsonb,
  updated_at timestamptz not null default now()
);

alter table public.trip_reservations drop constraint if exists trip_reservations_kind_check;
alter table public.trip_reservations
  add constraint trip_reservations_kind_check
  check (kind in ('flight', 'stay', 'event', 'other', 'bus', 'train', 'drive'));

alter table public.trip_reservations
  add column if not exists direction text not null default '',
  add column if not exists status text not null default 'booked',
  add column if not exists details jsonb not null default '{}'::jsonb,
  add column if not exists source text not null default 'manual';

alter table public.trip_reservations drop constraint if exists trip_reservations_direction_check;
alter table public.trip_reservations
  add constraint trip_reservations_direction_check
  check (direction in ('outbound', 'return', ''));

alter table public.trip_reservations drop constraint if exists trip_reservations_status_check;
alter table public.trip_reservations
  add constraint trip_reservations_status_check
  check (status in ('booked', 'to_book', 'skipped'));

alter table public.trip_reservations drop constraint if exists trip_reservations_source_check;
alter table public.trip_reservations
  add constraint trip_reservations_source_check
  check (source in ('manual', 'suggested', 'simulated_lookup'));

-- Trip-level documents have no reservation. The foreign key stays for files
-- that belong to a booking, and those still disappear with the booking.
alter table public.trip_attachments
  alter column reservation_id drop not null;

create table public.trip_invites (
  id text primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  token text not null,
  role text not null check (role in ('editor', 'viewer')),
  created_by uuid not null,
  expires_at timestamptz not null,
  accepted_by uuid,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index trip_invites_token_idx on public.trip_invites (token);
create index trip_invites_story_idx on public.trip_invites (story_slug);

create table public.trip_inbox (
  id text primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  type text not null check (type in ('link', 'reel', 'post')),
  url text not null,
  og_title text not null default '',
  og_image text not null default '',
  note text not null default '',
  added_by uuid not null,
  day_ref integer,
  created_at timestamptz not null default now()
);

create index trip_inbox_story_idx on public.trip_inbox (story_slug, created_at);

create table public.trip_messages (
  id text primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  sender_id uuid not null,
  kind text not null check (kind in ('text', 'image', 'file', 'link', 'system')),
  body text not null default '',
  attachment_id text not null default '',
  created_at timestamptz not null default now()
);

create index trip_messages_story_created_idx on public.trip_messages (story_slug, created_at);

create table public.device_tokens (
  id text primary key,
  user_id uuid not null,
  token text not null,
  platform text not null check (platform in ('ios', 'android', 'other')),
  provider text not null check (provider in ('fcm', 'install')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index device_tokens_user_token_idx on public.device_tokens (user_id, token);
create index device_tokens_user_idx on public.device_tokens (user_id);

alter table public.trip_details enable row level security;
alter table public.trip_invites enable row level security;
alter table public.trip_inbox enable row level security;
alter table public.trip_messages enable row level security;
alter table public.device_tokens enable row level security;

-- Members (and the owner, who is not a row in trip_members) can read chat.
-- Writes stay on the API, which uses the service role and bypasses RLS.
grant select on table public.trip_messages to authenticated;

create policy trip_messages_member_read
  on public.trip_messages
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.trip_members member
      where member.story_slug = trip_messages.story_slug
        and member.user_id = (select auth.uid())
    )
    or exists (
      select 1
      from public.stories story
      where story.slug = trip_messages.story_slug
        and story.owner_id = (select auth.uid())
    )
  );

alter table public.trip_messages replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.trip_messages;
  end if;
exception
  when duplicate_object then null;
end $$;
