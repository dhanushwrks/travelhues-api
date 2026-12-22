-- Partner links: one row per tap, and the commissions partners report back.
-- Also puts away the made-up offers from before we had partners (archived, not
-- deleted). Safe to run more than once, and safe while the older API runs.

create table if not exists public.partner_clicks (
  id uuid primary key,
  -- Random. The only thing the partner sees.
  ref text not null unique,
  partner text not null,
  vertical text not null,
  surface text not null default 'unknown',
  user_id uuid references public.profiles (id) on delete set null,
  plan_id uuid references public.trip_plans (id) on delete set null,
  item_id text not null default '',
  creator_id uuid references public.profiles (id) on delete set null,
  destination text not null default '',
  place text not null default '',
  affiliate boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists partner_clicks_created on public.partner_clicks (created_at);
create index if not exists partner_clicks_user on public.partner_clicks (user_id);
create index if not exists partner_clicks_plan on public.partner_clicks (plan_id);
create index if not exists partner_clicks_creator on public.partner_clicks (creator_id);

create table if not exists public.partner_commissions (
  id uuid primary key,
  partner text not null,
  booking_ref text not null,
  click_ref text not null default '',
  creator_id uuid references public.profiles (id) on delete set null,
  status text not null check (status in ('pending', 'confirmed', 'cancelled')),
  -- Smallest unit of the partner's currency.
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  booked_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (partner, booking_ref)
);

create index if not exists partner_commissions_creator on public.partner_commissions (creator_id);

create or replace view public.partner_click_days with (security_invoker = true) as
  select (created_at at time zone 'utc')::date as day, partner, vertical, surface, affiliate, count(*)::bigint as clicks
  from public.partner_clicks
  group by 1, 2, 3, 4, 5;

-- Written and read only by the API with the service key.
alter table public.partner_clicks enable row level security;
alter table public.partner_commissions enable row level security;
revoke all on table public.partner_clicks from anon, authenticated;
revoke all on table public.partner_commissions from anon, authenticated;
revoke all on public.partner_click_days from anon, authenticated;

update public.listings set status = 'archived', updated_at = now()
  where affiliate_url ~ '^https?://([^/]+\.)?example\.com(/|$)' and status <> 'archived';
update public.flight_deals set status = 'archived', updated_at = now()
  where affiliate_url ~ '^https?://([^/]+\.)?example\.com(/|$)' and status <> 'archived';

update public.hue_ads set status = 'archived', updated_at = now()
  where cta_url ~ '^https?://([^/]+\.)?example\.com(/|$)' and status <> 'archived';

notify pgrst, 'reload schema';
