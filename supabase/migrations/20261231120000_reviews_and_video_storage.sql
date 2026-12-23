-- What travelers thought of a creator's trip. One each, only after planning with it.
create table if not exists public.trip_reviews (
  id uuid primary key,
  template_id uuid not null references public.trip_templates (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  text text not null default '' check (char_length(text) <= 600),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (template_id, user_id)
);

create index if not exists trip_reviews_user on public.trip_reviews (user_id);

-- Written and read only by the API with the service key.
alter table public.trip_reviews enable row level security;
revoke all on table public.trip_reviews from anon, authenticated;

-- Trip videos and their pictures, played straight from storage. Anyone can
-- read a file; only the API, with the service key, can add or remove one.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-videos', 'trip-videos', true, 41943040, array['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

notify pgrst, 'reload schema';
