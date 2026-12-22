-- Before you go: how each line was settled, documents and links on a line,
-- links on a booking, and the travellers with their passport expiry.
-- Safe to run more than once, and safe while the older API runs.

-- "I'll buy a SIM at the airport", and whose passports the trip checks.
alter table public.trip_plan_checks add column if not exists choice text not null default '';
alter table public.trip_plan_checks add column if not exists travelers jsonb not null default '[]'::jsonb;

-- A file belongs to a booking or to a line of the list, never to both.
alter table public.trip_plan_files alter column item_id drop not null;
alter table public.trip_plan_files add column if not exists check_key text not null default '';
alter table public.trip_plan_files drop constraint if exists trip_plan_files_owner;
alter table public.trip_plan_files add constraint trip_plan_files_owner check ((item_id is not null) <> (check_key <> ''));

create table if not exists public.trip_plan_links (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  item_id uuid references public.trip_plan_items (id) on delete cascade,
  check_key text not null default '',
  url text not null check (url like 'https://%' and char_length(url) <= 1000),
  label text not null check (char_length(label) between 1 and 80),
  added_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint trip_plan_links_owner check ((item_id is not null) <> (check_key <> ''))
);

create index if not exists trip_plan_links_plan on public.trip_plan_links (plan_id);
create index if not exists trip_plan_links_item on public.trip_plan_links (item_id);
create index if not exists trip_plan_links_added_by on public.trip_plan_links (added_by);

-- The country and the expiry date only: never a passport number or a birth date.
create table if not exists public.travelers (
  id uuid primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  is_me boolean not null default false,
  passport_country text not null check (passport_country ~ '^[A-Z]{2}$'),
  passport_expiry date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists travelers_owner on public.travelers (owner_id);
create unique index if not exists travelers_one_me on public.travelers (owner_id) where is_me;

-- Written and read only by the API with the service key.
alter table public.trip_plan_links enable row level security;
alter table public.travelers enable row level security;
revoke all on table public.trip_plan_links from anon, authenticated;
revoke all on table public.travelers from anon, authenticated;

notify pgrst, 'reload schema';
