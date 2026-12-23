-- What happened on someone's trips, bookings and orders, for the bell on Home.
-- Rows are kept for 60 days. `title` and `body` hold no codes, prices or
-- message text, so the same words are safe on a lock screen later.
create table if not exists public.notifications (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (char_length(kind) <= 40),
  topic text not null default '' check (char_length(topic) <= 120),
  once_key text not null default '' check (char_length(once_key) <= 200),
  actor_id uuid references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) <= 160),
  body text not null default '' check (char_length(body) <= 300),
  go text not null default '' check (char_length(go) <= 200),
  count integer not null default 1,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notifications_user on public.notifications (user_id, updated_at desc);
-- A reminder is said once.
create unique index if not exists notifications_once on public.notifications (user_id, once_key) where once_key <> '';

-- Written and read only by the API with the service key.
alter table public.notifications enable row level security;
revoke all on table public.notifications from anon, authenticated;

notify pgrst, 'reload schema';
