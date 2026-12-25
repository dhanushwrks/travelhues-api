-- Creators build a trip in the same planner travellers use. Such a plan is the
-- working copy of one of their trips, never a trip they are taking.
alter table public.trip_plans
  add column if not exists builds_template_id uuid references public.trip_templates (id) on delete cascade;

create unique index if not exists trip_plans_builds on public.trip_plans (builds_template_id) where builds_template_id is not null;

notify pgrst, 'reload schema';
