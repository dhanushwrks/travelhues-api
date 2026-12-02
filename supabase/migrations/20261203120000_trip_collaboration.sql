-- Shared trips: travellers (owner + up to 2 invitees), reservations with
-- attachments, and expenses with per-person splits.
-- A "trip" is a story owned by a traveler account. The Nest API (service_role)
-- is the only writer and reader; the publishable key has no table access.
-- Money is stored in paise (1 INR = 100 paise) so splits never drift.

create table public.trip_members (
  story_slug text not null references public.stories (slug) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  added_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (story_slug, user_id)
);

create index trip_members_user_idx on public.trip_members (user_id);

-- At most one owner per trip.
create unique index trip_members_one_owner_idx
  on public.trip_members (story_slug)
  where role = 'owner';

create table public.trip_reservations (
  id text primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  kind text not null check (kind in ('flight', 'stay', 'event', 'other')),
  title text not null,
  provider text not null default '',
  confirmation_code text not null default '',
  start_at text not null default '',
  end_at text not null default '',
  from_place text not null default '',
  to_place text not null default '',
  location text not null default '',
  cost_paise bigint check (cost_paise is null or cost_paise >= 0),
  notes text not null default '',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index trip_reservations_story_idx on public.trip_reservations (story_slug);

create table public.trip_attachments (
  id text primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  reservation_id text not null references public.trip_reservations (id) on delete cascade,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes >= 0),
  storage_name text not null,
  uploaded_by uuid not null,
  created_at timestamptz not null default now()
);

create index trip_attachments_reservation_idx on public.trip_attachments (reservation_id);

create table public.trip_expenses (
  id text primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  title text not null,
  amount_paise bigint not null check (amount_paise > 0),
  paid_by uuid not null,
  split_mode text not null check (split_mode in ('equal', 'quantity', 'percent', 'amount')),
  -- [{ "userId": "...", "value": 2, "amountPaise": 12000 }]
  shares jsonb not null default '[]'::jsonb,
  category text not null default 'other',
  spent_on text not null,
  notes text not null default '',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index trip_expenses_story_idx on public.trip_expenses (story_slug);

create table public.trip_settlements (
  id text primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  from_user_id uuid not null,
  to_user_id uuid not null,
  amount_paise bigint not null check (amount_paise > 0),
  note text not null default '',
  settled_on text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (from_user_id <> to_user_id)
);

create index trip_settlements_story_idx on public.trip_settlements (story_slug);

alter table public.trip_members enable row level security;
alter table public.trip_reservations enable row level security;
alter table public.trip_attachments enable row level security;
alter table public.trip_expenses enable row level security;
alter table public.trip_settlements enable row level security;
