-- What creators add to a trip: notes to read, a name for each day, and the
-- Instagram page of a video they uploaded. `link_clicks` counts taps on their
-- own booking links.
alter table public.trip_templates
  add column if not exists notes jsonb not null default '[]'::jsonb,
  add column if not exists link_clicks integer not null default 0;

alter table public.trip_plans
  add column if not exists day_titles jsonb not null default '{}'::jsonb;

alter table public.trip_videos
  add column if not exists instagram_url text not null default '';

notify pgrst, 'reload schema';
