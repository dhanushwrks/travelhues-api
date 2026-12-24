-- The town a traveller lives in, next to the airport they fly from
-- (home_airport). Private, like the airport: only the API reads profiles.

alter table public.profiles
  add column if not exists home_city text not null default ''
  check (char_length(home_city) <= 80);

notify pgrst, 'reload schema';
