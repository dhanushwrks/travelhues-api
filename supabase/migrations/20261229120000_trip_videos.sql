-- Short videos creators add to their trips. Home plays them one by one.
create table if not exists public.trip_videos (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  -- Checked by the API: a video opens this trip.
  template_id uuid not null references public.trip_templates (id) on delete cascade,
  source text not null check (source in ('upload', 'youtube', 'instagram')),
  url text not null,
  poster text not null default '',
  caption text not null default '' check (char_length(caption) <= 100),
  sample boolean not null default false,
  hidden boolean not null default false,
  promoted boolean not null default false,
  plays integer not null default 0,
  opens integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists trip_videos_creator on public.trip_videos (creator_id);
create index if not exists trip_videos_template on public.trip_videos (template_id);

-- Written and read only by the API with the service key.
alter table public.trip_videos enable row level security;
revoke all on table public.trip_videos from anon, authenticated;

notify pgrst, 'reload schema';
