-- A share of their own for each creator, and what the store or payment
-- provider takes, kept with every sale. See wiki/concepts/creator-commerce.md.
-- Safe to run more than once, and safe while the older API runs. Run it before
-- the deploy: the new API writes these columns on every order.

alter table public.commerce_settings
  -- Basis points of the price for each kind of sale, as {"call": 236}. Not set: nothing is taken off.
  add column if not exists payment_fees jsonb not null default '{}'::jsonb,
  -- Set by an admin. Months of a founding share count from here.
  add column if not exists payments_opened_at timestamptz;

create table if not exists public.creator_shares (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  share_bps integer not null check (share_bps between 5000 and 10000),
  reason text not null check (char_length(reason) between 1 and 120),
  starts_at timestamptz,
  ends_at timestamptz,
  months integer check (months between 1 and 60),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  -- Either its own dates, or months from the day payments open.
  constraint creator_shares_time check (
    (months is null and starts_at is not null and ends_at is not null and ends_at > starts_at)
    or (months is not null and starts_at is null and ends_at is null)
  )
);
create index if not exists creator_shares_creator on public.creator_shares (creator_id);

-- fee_paise stays all that the creator does not get. These say how it was made
-- up. Older rows keep null: nothing about them is worked out again.
alter table public.orders
  add column if not exists payment_fee_paise integer check (payment_fee_paise >= 0),
  add column if not exists share_bps integer check (share_bps between 0 and 10000);

alter table public.template_unlocks
  add column if not exists fee_paise integer check (fee_paise >= 0),
  add column if not exists payment_fee_paise integer check (payment_fee_paise >= 0),
  add column if not exists share_bps integer check (share_bps between 0 and 10000);

-- Written and read only by the API with the service key.
alter table public.creator_shares enable row level security;
revoke all on table public.creator_shares from anon, authenticated;
grant select, insert, update, delete on table public.creator_shares to service_role;

notify pgrst, 'reload schema';
