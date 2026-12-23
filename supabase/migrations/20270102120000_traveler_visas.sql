-- The visas each traveller holds: country, entries and the dates on the visa.
-- Never a visa number. Safe to run more than once, and safe while the older API runs.
alter table public.travelers add column if not exists visas jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';
