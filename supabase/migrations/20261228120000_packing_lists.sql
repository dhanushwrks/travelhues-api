-- What each person packs for a trip. Everyone on a trip has a list of their own.
create table if not exists public.trip_packing_items (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  "group" text not null default 'Other' check ("group" in ('Documents', 'Clothes', 'Toiletries', 'Electronics', 'Health', 'Kids', 'Other')),
  packed boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists trip_packing_items_plan on public.trip_packing_items (plan_id, owner_id);
create index if not exists trip_packing_items_owner on public.trip_packing_items (owner_id);

-- Written and read only by the API with the service key.
alter table public.trip_packing_items enable row level security;
revoke all on table public.trip_packing_items from anon, authenticated;

notify pgrst, 'reload schema';
