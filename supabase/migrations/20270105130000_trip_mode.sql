-- During a trip: when it was started and finished, which days are closed with
-- one line about each, and what people visited or skipped. Tables of their own,
-- so nothing about planning changes and it can be applied at any time.

create table if not exists public.trip_progress (
  plan_id uuid primary key references public.trip_plans (id) on delete cascade,
  started_at timestamptz not null default now(),
  started_by uuid references public.profiles (id) on delete set null,
  ended_at timestamptz
);

create table if not exists public.trip_day_logs (
  -- "<plan>:<date>", so that two people closing the same day write one row.
  id text primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  on_date date not null,
  line text not null default '' check (char_length(line) <= 500),
  closed_at timestamptz not null default now(),
  closed_by uuid references public.profiles (id) on delete set null
);

create index if not exists trip_day_logs_plan on public.trip_day_logs (plan_id);

create table if not exists public.trip_item_visits (
  item_id uuid primary key references public.trip_plan_items (id) on delete cascade,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  state text not null check (state in ('visited', 'skipped')),
  marked_at timestamptz not null default now(),
  marked_by uuid references public.profiles (id) on delete set null
);

create index if not exists trip_item_visits_plan on public.trip_item_visits (plan_id);

-- Written and read only by the API with the service key.
alter table public.trip_progress enable row level security;
alter table public.trip_day_logs enable row level security;
alter table public.trip_item_visits enable row level security;
revoke all on table public.trip_progress, public.trip_day_logs, public.trip_item_visits from anon, authenticated;

notify pgrst, 'reload schema';
