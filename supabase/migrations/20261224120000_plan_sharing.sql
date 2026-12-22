-- Planning together: an invite link per trip, the partners who joined, and who
-- added each item. Safe to run more than once, and safe while the older API is
-- still running (it ignores these columns).

alter table public.trip_plans
  add column if not exists invite_code text not null default '',
  add column if not exists invite_role text not null default 'editor';

alter table public.trip_plans drop constraint if exists trip_plans_invite_role_check;
alter table public.trip_plans add constraint trip_plans_invite_role_check check (invite_role in ('editor', 'viewer'));

-- Empty means the trip is not shared.
create unique index if not exists trip_plans_invite_code
  on public.trip_plans (invite_code) where invite_code <> '';

create table if not exists public.trip_plan_members (
  id uuid primary key,
  plan_id uuid not null references public.trip_plans (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'editor' check (role in ('editor', 'viewer')),
  created_at timestamptz not null default now(),
  unique (plan_id, user_id)
);

create index if not exists trip_plan_members_user on public.trip_plan_members (user_id);

-- Only the API reads and writes plans; no policies means no direct access.
alter table public.trip_plan_members enable row level security;

alter table public.trip_plan_items
  add column if not exists added_by uuid references public.profiles (id) on delete set null;
