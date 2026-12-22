-- Travellers telling us about a creator who should be on Travelhues.
-- Only a public name and profile link, never an email or a phone number.
-- Safe to run more than once, and safe while the older API runs.

create table if not exists public.creator_referrals (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  platform text not null check (platform in ('instagram', 'youtube', 'tiktok', 'x', 'facebook', 'website')),
  url text not null check (char_length(url) <= 300),
  -- The link without the parts that differ between copies, to find the same creator again.
  link_key text not null,
  note text not null default '' check (char_length(note) <= 300),
  status text not null default 'new' check (status in ('new', 'contacted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, link_key)
);

create index if not exists creator_referrals_created on public.creator_referrals (created_at desc);

-- Written and read only by the API with the service key.
alter table public.creator_referrals enable row level security;
revoke all on table public.creator_referrals from anon, authenticated;

notify pgrst, 'reload schema';
