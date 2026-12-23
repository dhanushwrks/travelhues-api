-- The journal of a trip: photos by day, and the link that shows it to others.
-- Tables of their own, like trip mode: planning does not change.

create table if not exists public.trip_photos (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  on_date date not null,
  caption text not null default '' check (char_length(caption) <= 200),
  -- False: only for the people on the trip, never on the shared page.
  shared boolean not null default true,
  mime_type text not null,
  size_bytes integer not null,
  storage_name text not null,
  uploaded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists trip_photos_plan on public.trip_photos (plan_id);

-- No row: the journal is not shared.
create table if not exists public.trip_journal_links (
  plan_id uuid primary key references public.trip_plans (id) on delete cascade,
  code text not null unique,
  with_lines boolean not null default true,
  created_at timestamptz not null default now()
);

-- Written and read only by the API with the service key. The pictures are on
-- the API's own disk, encrypted.
alter table public.trip_photos enable row level security;
alter table public.trip_journal_links enable row level security;
revoke all on table public.trip_photos, public.trip_journal_links from anon, authenticated;

notify pgrst, 'reload schema';
