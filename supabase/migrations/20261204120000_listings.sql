-- Affiliate stays and activities shown as "similar / nearby" on creator spots.
-- Every booking tap goes through GET /r/listings/:id/book, which logs a click.

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('stay', 'activity')),
  title text not null,
  summary text not null default '',
  image_url text not null default '',
  partner_name text not null default 'Partner',
  city text not null default '',
  country text not null default '',
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  price_inr integer not null default 0 check (price_inr >= 0),
  price_unit text not null default 'night' check (price_unit in ('night', 'person')),
  rating numeric(2, 1) not null default 0 check (rating between 0 and 5),
  review_count integer not null default 0 check (review_count >= 0),
  tags text[] not null default '{}',
  affiliate_url text not null,
  sub_id_param text not null default 'sub_id',
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  priority integer not null default 0,
  external_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists listings_status_kind_idx
  on public.listings (status, kind);

create index if not exists listings_geo_idx
  on public.listings (lat, lng);

create unique index if not exists listings_external_id_idx
  on public.listings (external_id)
  where external_id is not null and external_id <> '';

create table if not exists public.listing_events (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings (id) on delete cascade,
  profile_id uuid references public.profiles (id) on delete set null,
  event_type text not null check (event_type in ('impression', 'click')),
  spot_id text not null default '',
  surface text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists listing_events_listing_type_idx
  on public.listing_events (listing_id, event_type, created_at);

create or replace view public.listing_event_counts as
  select listing_id, event_type, count(*)::bigint as total
  from public.listing_events
  group by listing_id, event_type;

-- Written only by the API with the service key; no direct client access.
alter table public.listings enable row level security;
alter table public.listing_events enable row level security;
revoke all on table public.listings from anon, authenticated;
revoke all on table public.listing_events from anon, authenticated;
revoke all on public.listing_event_counts from anon, authenticated;

notify pgrst, 'reload schema';
