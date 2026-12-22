-- What the admin desk has set: suspended accounts, content taken down, trip costs, AI limits, history.
create table if not exists public.admin_controls (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Written and read only by the API with the service key.
alter table public.admin_controls enable row level security;
revoke all on table public.admin_controls from anon, authenticated;

notify pgrst, 'reload schema';
