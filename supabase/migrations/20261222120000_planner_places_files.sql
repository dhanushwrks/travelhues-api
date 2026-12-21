-- Trip planner, Thailand launch: Google places on plan items, booking notes,
-- attached tickets and vouchers, and rule keys for the before-you-go list.
-- Safe to run more than once.

alter table public.trip_plan_items
  add column if not exists place_id text not null default '',
  add column if not exists lat double precision,
  add column if not exists lng double precision,
  add column if not exists address text not null default '',
  add column if not exists maps_url text not null default '',
  add column if not exists photo_name text not null default '',
  add column if not exists note text not null default '';

-- Checks are built from the entry rules in the API (src/planner/entry-rules.ts);
-- rows only record which rule keys a traveler has ticked.
alter table public.trip_plan_checks
  add column if not exists key text not null default '';

create unique index if not exists trip_plan_checks_plan_key
  on public.trip_plan_checks (plan_id, key) where key <> '';

-- Files live on the API's disk (TRIP_FILES_DIR/plans); this row is the index.
create table if not exists public.trip_plan_files (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  item_id uuid not null references public.trip_plan_items (id) on delete cascade,
  file_name text not null,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 8000000),
  storage_name text not null,
  uploaded_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists trip_plan_files_plan on public.trip_plan_files (plan_id, item_id);

alter table public.trip_plan_files enable row level security;
