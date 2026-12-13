-- v2.0 creator commerce: services, availability, orders with mock payments,
-- refunds, payouts, storefront settings, affiliate kits, packing lists and
-- reel extraction jobs. See ../../wiki/concepts/creator-commerce.md.
--
-- Money is integer paise. The API reads and writes these tables with the
-- service key, so RLS is on with no policies (nothing is exposed to anon).

create extension if not exists btree_gist;

-- One row of platform-wide commerce settings (fee, mock payments).
create table if not exists public.commerce_settings (
  id text primary key default 'default',
  platform_fee_bps integer not null default 1500 check (platform_fee_bps between 0 and 5000),
  payment_provider text not null default 'mock' check (payment_provider in ('mock', 'razorpay')),
  updated_at timestamptz not null default now()
);

-- Creator-only profile settings, kept apart from profiles (which is saved
-- through save_content) so commerce can evolve on its own.
create table if not exists public.creator_settings (
  creator_id uuid primary key references public.profiles (id) on delete cascade,
  status text not null default 'onboarding' check (status in ('onboarding', 'live', 'paused')),
  lives_in text not null default '',
  follower_band text not null default 'default',
  timezone text not null default 'Asia/Kolkata',
  onboarding_step text not null default '',
  cover_preset text not null default '',
  storefront jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

-- Name, handle and one social link an admin fills in when sending an invite.
create table if not exists public.invite_prefills (
  token text primary key references public.creator_invites (token) on delete cascade,
  display_name text not null default '',
  handle text not null default '',
  platform text not null default 'instagram',
  social_url text not null default '',
  created_at timestamptz not null default now()
);

-- Suggested price ranges, set by admins. follower_band 'default' is the fallback.
create table if not exists public.price_bands (
  id text primary key,
  kind text not null check (kind in ('dm', 'call', 'custom_plan', 'plan_review')),
  follower_band text not null,
  low_paise integer not null check (low_paise >= 0),
  high_paise integer not null check (high_paise >= low_paise),
  updated_at timestamptz not null default now(),
  unique (kind, follower_band)
);

create table if not exists public.creator_services (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('dm', 'call', 'custom_plan', 'plan_review')),
  enabled boolean not null default true,
  price_paise integer not null check (price_paise >= 0),
  duration_min integer check (duration_min between 10 and 180),
  sla_hours integer check (sla_hours between 1 and 720),
  max_per_day integer check (max_per_day between 1 and 24),
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (creator_id, kind)
);

-- Weekly hours as {"mon":[{"start":"19:00","end":"21:00"}], ...} in the creator's timezone.
create table if not exists public.creator_availability (
  creator_id uuid primary key references public.profiles (id) on delete cascade,
  timezone text not null default 'Asia/Kolkata',
  weekly jsonb not null default '{}',
  slot_min integer not null default 30 check (slot_min between 10 and 180),
  gap_min integer not null default 10 check (gap_min between 0 and 120),
  horizon_days integer not null default 21 check (horizon_days between 1 and 90),
  updated_at timestamptz not null default now()
);

create table if not exists public.availability_blocks (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  reason text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists availability_blocks_creator on public.availability_blocks (creator_id, starts_at);

-- Every paid thing: content unlocks and creator services.
create table if not exists public.orders (
  id uuid primary key,
  buyer_id uuid not null references public.profiles (id),
  creator_id uuid not null references public.profiles (id),
  kind text not null check (kind in ('content', 'dm', 'call', 'custom_plan', 'plan_review')),
  service_id uuid references public.creator_services (id) on delete set null,
  ref jsonb not null default '{}',
  details jsonb not null default '{}',
  amount_paise integer not null check (amount_paise >= 0),
  fee_paise integer not null check (fee_paise >= 0),
  status text not null check (status in (
    'pending_payment', 'paid', 'in_progress', 'delivered', 'completed', 'refunded', 'cancelled', 'expired'
  )),
  refund_reason text not null default '',
  expires_at timestamptz,
  due_at timestamptz,
  paid_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  payout_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_buyer on public.orders (buyer_id, created_at desc);
create index if not exists orders_creator on public.orders (creator_id, status);

create table if not exists public.payments (
  id uuid primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  direction text not null check (direction in ('charge', 'refund')),
  provider text not null default 'mock',
  provider_ref text not null default '',
  amount_paise integer not null check (amount_paise >= 0),
  status text not null check (status in ('created', 'succeeded', 'failed')),
  raw jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists payments_order on public.payments (order_id);

create table if not exists public.order_messages (
  id uuid primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  sender_id uuid not null,
  body text not null default '',
  attachments jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index if not exists order_messages_order on public.order_messages (order_id, created_at);

-- A held or booked call slot. Overlapping live bookings for one creator are refused.
create table if not exists public.call_bookings (
  id uuid primary key,
  order_id uuid not null unique references public.orders (id) on delete cascade,
  creator_id uuid not null references public.profiles (id),
  buyer_id uuid not null references public.profiles (id),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  meeting_url text not null default '',
  status text not null check (status in ('held', 'booked', 'cancelled', 'done')),
  created_at timestamptz not null default now(),
  exclude using gist (
    creator_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status in ('held', 'booked'))
);

-- Recorded only while payments are mocked; nothing is sent to a bank.
create table if not exists public.payouts (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id),
  amount_paise integer not null check (amount_paise >= 0),
  order_ids jsonb not null default '[]',
  status text not null default 'recorded' check (status in ('recorded', 'sent', 'failed')),
  provider_ref text not null default '',
  created_at timestamptz not null default now()
);

-- Affiliate kits: creators paste their own affiliate links for now.
create table if not exists public.affiliate_kits (
  id uuid primary key,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  destination text not null default '',
  note text not null default '',
  cover_url text not null default '',
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  disclosure_accepted_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.kit_items (
  id uuid primary key,
  kit_id uuid not null references public.affiliate_kits (id) on delete cascade,
  category text not null check (category in ('pack', 'gadgets', 'book')),
  title text not null,
  image_url text not null default '',
  store text not null default '',
  url text not null,
  price_paise integer check (price_paise >= 0),
  note text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists kit_items_kit on public.kit_items (kit_id, position);

create table if not exists public.kit_events (
  id uuid primary key,
  kit_id uuid not null references public.affiliate_kits (id) on delete cascade,
  kit_item_id uuid,
  user_id uuid,
  event text not null check (event in ('view', 'click', 'add_to_list')),
  created_at timestamptz not null default now()
);
create index if not exists kit_events_kit on public.kit_events (kit_id, event);

create table if not exists public.packing_items (
  id uuid primary key,
  story_slug text not null references public.stories (slug) on delete cascade,
  title text not null,
  category text not null default 'pack',
  kit_item_id uuid,
  have boolean not null default false,
  added_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists packing_items_story on public.packing_items (story_slug);

-- Reel → itinerary jobs. The travelhues-extractor worker claims queued jobs
-- through the API and writes progress and the reel_extraction/1.1 draft back.
create table if not exists public.extraction_jobs (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  source_urls text[] not null,
  options jsonb not null default '{}',
  status text not null check (status in ('queued', 'running', 'needs_review', 'published', 'failed', 'discarded')),
  progress jsonb not null default '{}',
  draft jsonb,
  story_slug text,
  itinerary_slug text,
  error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists extraction_jobs_user on public.extraction_jobs (user_id, created_at desc);
create index if not exists extraction_jobs_queued on public.extraction_jobs (status, created_at) where status = 'queued';

alter table public.commerce_settings enable row level security;
alter table public.creator_settings enable row level security;
alter table public.invite_prefills enable row level security;
alter table public.price_bands enable row level security;
alter table public.creator_services enable row level security;
alter table public.creator_availability enable row level security;
alter table public.availability_blocks enable row level security;
alter table public.orders enable row level security;
alter table public.payments enable row level security;
alter table public.order_messages enable row level security;
alter table public.call_bookings enable row level security;
alter table public.payouts enable row level security;
alter table public.affiliate_kits enable row level security;
alter table public.kit_items enable row level security;
alter table public.kit_events enable row level security;
alter table public.packing_items enable row level security;
alter table public.extraction_jobs enable row level security;

-- Existing one-off purchases become completed content orders. The creator is
-- the story owner; rows whose owner is unknown are skipped.
insert into public.orders (
  id, buyer_id, creator_id, kind, ref, amount_paise, fee_paise, status, paid_at, completed_at, created_at, updated_at
)
select
  p.id, p.buyer_id, s.owner_id, 'content',
  jsonb_build_object('storySlug', p.story_slug, 'itemKind', p.kind, 'itemId', p.item_id),
  p.price_inr * 100, 0, 'completed', p.created_at, p.created_at, p.created_at, p.created_at
from public.content_purchases p
join public.stories s on s.slug = p.story_slug
where s.owner_id is not null
  and exists (select 1 from public.profiles pr where pr.id = s.owner_id)
on conflict (id) do nothing;

insert into public.commerce_settings (id) values ('default') on conflict (id) do nothing;

insert into public.price_bands (id, kind, follower_band, low_paise, high_paise) values
  ('dm:default', 'dm', 'default', 29900, 69900),
  ('call:default', 'call', 'default', 79900, 149900),
  ('custom_plan:default', 'custom_plan', 'default', 199900, 399900),
  ('plan_review:default', 'plan_review', 'default', 49900, 99900)
on conflict (id) do nothing;
