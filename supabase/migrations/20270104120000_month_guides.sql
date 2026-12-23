-- Guides to the best places of the coming month, written once a week by the
-- API from open sources. `data` is the guide, null while it is being written.
create table if not exists public.month_guides (
  id text primary key check (char_length(id) <= 80),
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  land text not null,
  place text not null,
  lat double precision not null,
  lng double precision not null,
  position integer not null default 0,
  status text not null default 'writing' check (status in ('writing', 'live', 'review', 'hidden')),
  reason text not null default '',
  high double precision not null default 0,
  rain double precision not null default 0,
  growth integer,
  fingerprint text not null default '',
  data jsonb,
  chosen_at timestamptz not null default now(),
  written_at timestamptz,
  unique (month, land, place)
);

-- Written and read only by the API with the service key.
alter table public.month_guides enable row level security;
revoke all on table public.month_guides from anon, authenticated;

notify pgrst, 'reload schema';
