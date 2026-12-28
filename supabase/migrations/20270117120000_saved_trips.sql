-- Ready-made and creators' trips people keep for later.
-- No link to trip_templates: our own ready-made trips live in the code.
create table if not exists public.saved_trips (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  template_id uuid not null,
  created_at timestamptz not null default now(),
  unique (user_id, template_id)
);

-- Written and read only by the API with the service key.
alter table public.saved_trips enable row level security;
revoke all on table public.saved_trips from anon, authenticated;
grant select, insert, update, delete on table public.saved_trips to service_role;

notify pgrst, 'reload schema';
