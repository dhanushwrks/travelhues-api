-- Trip planner (traveler round 5) and creator studio (round 6).
--
-- Traveler side: a trip plan starts from five answers (place, dates, people,
-- style, how to plan), then stays per stop decide the nights, and the nights
-- decide the days. Every day carries items; bookable items move from
-- to_book to booked (through a partner) or attached (the traveler's own
-- booking). A plan can start from a trip template (creator or TravelHues).
--
-- Creator side: trip templates built in the studio (stays first, no flights),
-- group trips that reuse a template, a marketplace of affiliate products,
-- brand offers, and the storefront layout (section order, featured trip,
-- which trip each reel opens).
--
-- Money is integer paise. The Nest API is the only reader and writer and uses
-- the service key, so RLS is on with no policies.

create table if not exists public.trip_templates (
  id uuid primary key,
  creator_id uuid references public.profiles (id) on delete cascade,
  slug text not null unique,
  title text not null,
  country text not null,
  places jsonb not null default '[]',
  cover text not null default '',
  mood text not null default '' check (mood in ('', 'Beaches', 'Food', 'Culture', 'Mountains', 'Nature')),
  who text not null default '',
  styles jsonb not null default '[]',
  price_paise integer not null default 0 check (price_paise >= 0),
  free_days integer not null default 2 check (free_days between 0 and 30),
  -- [{place, nights, stayName, stayPick: 'a'|'b'|'own', affiliateUrl, nightlyPaise}]
  stops jsonb not null default '[]',
  -- [{title, sub, place, stay, items: [{name, sub, kind}]}]
  day_plan jsonb not null default '[]',
  reels jsonb not null default '[]',
  add_ons jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft', 'live', 'archived')),
  views integer not null default 0,
  buyers integer not null default 0,
  rating numeric(2, 1),
  saves integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists trip_templates_country on public.trip_templates (lower(country), status);
create index if not exists trip_templates_creator on public.trip_templates (creator_id, status);

create table if not exists public.template_unlocks (
  id uuid primary key,
  template_id uuid not null references public.trip_templates (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  price_paise integer not null default 0 check (price_paise >= 0),
  provider text not null default 'mock' check (provider in ('mock', 'razorpay')),
  created_at timestamptz not null default now(),
  unique (template_id, user_id)
);

create table if not exists public.trip_plans (
  id uuid primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  destination text not null,
  cover text not null default '',
  month text not null default '',
  start_date date not null,
  length_label text not null default '',
  who text not null default 'Couple' check (who in ('Solo', 'Couple', 'Friends', 'Family')),
  travellers integer not null default 2 check (travellers between 1 and 12),
  budget text not null default 'Comfort' check (budget in ('Budget', 'Comfort', 'Splurge')),
  pace text not null default 'Balanced' check (pace in ('Relaxed', 'Balanced', 'Packed')),
  interests jsonb not null default '[]',
  mode text not null check (mode in ('creator', 'ai', 'self')),
  template_id uuid references public.trip_templates (id) on delete set null,
  home_airport text not null default 'BLR',
  story_slug text references public.stories (slug) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists trip_plans_owner on public.trip_plans (owner_id, start_date);

create table if not exists public.trip_plan_stops (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  position integer not null check (position >= 0),
  place text not null,
  nights integer not null check (nights between 1 and 30),
  stay_name text not null default '',
  nightly_paise integer not null default 0 check (nightly_paise >= 0),
  unique (plan_id, position)
);

create table if not exists public.trip_plan_items (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  day integer not null check (day between 1 and 60),
  position integer not null default 0,
  time text not null default '',
  kind text not null check (kind in ('Flight', 'Train', 'Ferry', 'Stay', 'Activity', 'Food', 'Sight', 'Commute', 'Note')),
  title text not null,
  sub text not null default '',
  price_paise integer not null default 0 check (price_paise >= 0),
  -- none: nothing to book. to_book, booked (through a partner), attached (own booking).
  booking text not null default 'none' check (booking in ('none', 'to_book', 'booked', 'attached')),
  partner text not null default '',
  confirmation text not null default '',
  source text not null default 'plan' check (source in ('plan', 'search', 'reel', 'partner', 'note', 'ai', 'template')),
  -- Links a stay or flight item to its stop or leg, so nights and bookings stay in step.
  ref text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists trip_plan_items_plan on public.trip_plan_items (plan_id, day, position);

create table if not exists public.trip_plan_checks (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  position integer not null default 0,
  title text not null,
  sub text not null default '',
  urgent boolean not null default false,
  done boolean not null default false
);
create index if not exists trip_plan_checks_plan on public.trip_plan_checks (plan_id, position);

create table if not exists public.group_trips (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  template_id uuid references public.trip_templates (id) on delete set null,
  slug text not null unique,
  title text not null,
  cover text not null default '',
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  seats integer not null check (seats between 2 and 60),
  price_paise integer not null check (price_paise > 0),
  deposit_pct integer not null default 30 check (deposit_pct between 0 and 100),
  included jsonb not null default '[]',
  excluded jsonb not null default '[]',
  needs jsonb not null default '[]',
  cancellation text not null default 'Moderate' check (cancellation in ('Flexible', 'Moderate', 'Strict')),
  status text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists group_trips_creator on public.group_trips (creator_id, starts_on);

create table if not exists public.group_trip_signups (
  id uuid primary key,
  group_trip_id uuid not null references public.group_trips (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null default '',
  seats integer not null default 1 check (seats between 1 and 10),
  status text not null check (status in ('deposit', 'paid', 'cancelled')),
  paid_paise integer not null default 0 check (paid_paise >= 0),
  created_at timestamptz not null default now(),
  unique (group_trip_id, user_id)
);

create table if not exists public.creator_products (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  category text not null check (category in ('Gear', 'Toiletries', 'Snacks', 'SIM and data', 'Clothing')),
  partner text not null default '',
  url text not null,
  commission_bps integer not null default 0 check (commission_bps between 0 and 5000),
  listed boolean not null default true,
  boosted_until timestamptz,
  clicks integer not null default 0,
  sales integer not null default 0,
  template_ids jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index if not exists creator_products_creator on public.creator_products (creator_id);

create table if not exists public.brand_offers (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  brand text not null,
  title text not null,
  terms text not null default '',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists brand_offers_creator on public.brand_offers (creator_id, status);

create table if not exists public.storefront_layouts (
  creator_id uuid primary key references public.profiles (id) on delete cascade,
  -- Section keys in display order: feat, group, trips, gear, help, reels.
  sections jsonb not null default '["feat","group","trips","gear","help","reels"]',
  hidden jsonb not null default '[]',
  featured_template_id uuid references public.trip_templates (id) on delete set null,
  -- {"<reel id>": "<template id>"}: which trip each reel opens.
  reel_links jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.trip_templates enable row level security;
alter table public.template_unlocks enable row level security;
alter table public.trip_plans enable row level security;
alter table public.trip_plan_stops enable row level security;
alter table public.trip_plan_items enable row level security;
alter table public.trip_plan_checks enable row level security;
alter table public.group_trips enable row level security;
alter table public.group_trip_signups enable row level security;
alter table public.creator_products enable row level security;
alter table public.brand_offers enable row level security;
alter table public.storefront_layouts enable row level security;
