-- Sponsored slides shown between Hues videos (one after every 3 hues).

create table if not exists public.hue_ads (
  id uuid primary key default gen_random_uuid(),
  partner_name text not null,
  partner_avatar_url text not null default '',
  category text not null default 'Partner',
  headline text not null,
  body text not null default '',
  image_url text not null default '',
  video_url text not null default '',
  cta_label text not null default 'Learn more',
  cta_url text not null,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  priority integer not null default 0,
  external_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists hue_ads_status_priority_idx
  on public.hue_ads (status, priority desc, created_at);

create unique index if not exists hue_ads_external_id_idx
  on public.hue_ads (external_id)
  where external_id is not null and external_id <> '';

-- Written only by the API with the service key; no direct client access.
alter table public.hue_ads enable row level security;

notify pgrst, 'reload schema';
