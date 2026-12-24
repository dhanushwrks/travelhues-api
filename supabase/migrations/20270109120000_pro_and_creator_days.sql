-- Pro passes, and creators' days for finding similar ones.
-- Safe to run more than once, and safe while the older API runs.

create extension if not exists vector with schema extensions;

-- Who has Pro and until when. `gift` is given on the admin desk; a store adds its own source later.
create table if not exists public.pro_passes (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  source text not null default 'gift' check (char_length(source) between 1 and 20),
  starts_at timestamptz not null default now(),
  -- null: until it is taken back.
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row for each open day of a live creator trip. No text: the API reads that from the trip itself.
create table if not exists public.creator_days (
  template_id uuid not null references public.trip_templates (id) on delete cascade,
  day integer not null check (day between 1 and 400),
  country text not null,
  place text not null,
  -- Of the text that was embedded, so a changed day is noticed.
  hash text not null,
  embedding extensions.vector(384) not null,
  updated_at timestamptz not null default now(),
  primary key (template_id, day)
);
create index if not exists creator_days_place on public.creator_days (country, place);

-- Filters first, then sorts by likeness. A few thousand days need no vector index.
create or replace function public.match_creator_days(query extensions.vector(384), in_countries text[], in_places text[], take integer)
returns table (template_id uuid, day integer, hash text, score double precision)
language sql stable security invoker set search_path = ''
as $$
  select d.template_id, d.day, d.hash, 1 - (d.embedding operator(extensions.<=>) query)
  from public.creator_days d
  where d.country = any (in_countries) and (cardinality(in_places) = 0 or d.place = any (in_places))
  order by d.embedding operator(extensions.<=>) query
  limit least(take, 20)
$$;

-- Written and read only by the API with the service key.
alter table public.pro_passes enable row level security;
alter table public.creator_days enable row level security;
revoke all on table public.pro_passes, public.creator_days from anon, authenticated;
grant select, insert, update, delete on table public.pro_passes, public.creator_days to service_role;
revoke all on function public.match_creator_days(extensions.vector, text[], text[], integer) from public, anon, authenticated;
grant execute on function public.match_creator_days(extensions.vector, text[], text[], integer) to service_role;

notify pgrst, 'reload schema';
