-- Trips to several countries, places visited more than once, nights spent
-- travelling and day trips. Old rows need no change: an empty country means
-- the one the trip was made for.

alter table public.trip_plan_stops
  add column if not exists country text not null default '',
  add column if not exists overnight boolean not null default false,
  add column if not exists early text not null default '';

comment on column public.trip_plan_stops.country is 'Our name of the country; empty on trips from before 2027: the trip''s own.';
comment on column public.trip_plan_stops.overnight is 'The night before this place is spent travelling to it.';
comment on column public.trip_plan_stops.early is 'Landing long before check-in: before (book the night before too) or bags (leave them).';

alter table public.trip_plan_stops drop constraint if exists trip_plan_stops_early_check;
alter table public.trip_plan_stops add constraint trip_plan_stops_early_check check (early in ('', 'before', 'bags'));

-- 0 nights: a day trip, or a place they leave again the same night.
alter table public.trip_plan_stops drop constraint if exists trip_plan_stops_nights_check;
alter table public.trip_plan_stops add constraint trip_plan_stops_nights_check check (nights between 0 and 30);
