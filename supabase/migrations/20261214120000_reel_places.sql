-- Reel → saved places. A shared, cached analysis per reel URL (Supadata
-- metadata + transcript, Gemini day-wise places, Google Places matches) and
-- each user's own saved reels and places, grouped by country in the app.
-- See ../../wiki/concepts/reel-places.md.

create table if not exists public.reel_sources (
  id uuid primary key,
  url_key text not null unique,
  platform text not null check (platform in ('instagram', 'youtube', 'tiktok', 'x')),
  url text not null,
  author_handle text not null default '',
  caption text not null default '',
  thumbnail_url text not null default '',
  duration_s integer,
  transcript jsonb,
  analysis jsonb,
  status text not null check (status in ('queued', 'reading', 'finding', 'pinning', 'ready', 'failed')),
  error text not null default '',
  attempts integer not null default 0,
  cost jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists reel_sources_pending on public.reel_sources (status, created_at)
  where status in ('queued', 'reading', 'finding', 'pinning');

create table if not exists public.saved_reels (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  source_id uuid not null references public.reel_sources (id),
  country text not null default '',
  destination text not null default '',
  status text not null check (status in ('processing', 'review', 'saved', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source_id)
);
create index if not exists saved_reels_user on public.saved_reels (user_id, created_at desc);

create table if not exists public.saved_places (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  google_place_id text not null,
  name text not null,
  category text not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  address text not null default '',
  city text not null default '',
  country text not null,
  rating numeric(2, 1),
  maps_url text not null default '',
  photo_name text not null default '',
  saved_reel_id uuid references public.saved_reels (id) on delete set null,
  day integer,
  quote text not null default '',
  tip text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, google_place_id)
);
create index if not exists saved_places_user_country on public.saved_places (user_id, country);

alter table public.reel_sources enable row level security;
alter table public.saved_reels enable row level security;
alter table public.saved_places enable row level security;
