-- Easier trip planning: flexible or fixed dates, adults/children/infants, the
-- traveler's own words for the AI planner, "Luxury" instead of "Splurge", and
-- extra facts on flights and stays. Safe to run more than once, and safe while
-- the older API is still running ("Splurge" stays allowed for it).

alter table public.trip_plans
  add column if not exists date_mode text not null default 'specific',
  add column if not exists adults integer not null default 1,
  add column if not exists children integer not null default 0,
  add column if not exists infants integer not null default 0,
  add column if not exists brief text not null default '';

alter table public.trip_plans drop constraint if exists trip_plans_date_mode_check;
alter table public.trip_plans add constraint trip_plans_date_mode_check check (date_mode in ('specific', 'flexible'));
alter table public.trip_plans drop constraint if exists trip_plans_people_check;
alter table public.trip_plans add constraint trip_plans_people_check
  check (adults between 1 and 12 and children between 0 and 11 and infants between 0 and 11);

-- Plans made before this counted everyone together: treat them as adults.
update public.trip_plans set adults = travellers
  where children = 0 and infants = 0 and adults <> travellers;

alter table public.trip_plans drop constraint if exists trip_plans_budget_check;
alter table public.trip_plans add constraint trip_plans_budget_check
  check (budget in ('Budget', 'Comfort', 'Luxury', 'Splurge'));
update public.trip_plans set budget = 'Luxury' where budget = 'Splurge';

-- Nights of a stay, airports and times of a flight, booking link.
alter table public.trip_plan_items
  add column if not exists details jsonb not null default '{}';
