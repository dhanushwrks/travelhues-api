-- Invites sent to creators by email, and people who asked us to phone them.
-- Safe to run more than once, and safe while the older API runs.

-- Kept while the invite can be used, then deleted by the API. No foreign key: the API
-- keeps a new invite in its own file first, so `creator_invites` may not have it yet.
create table if not exists public.invite_mails (
  token text primary key,
  email text not null check (char_length(email) <= 200),
  name text not null default '' check (char_length(name) <= 40),
  state text not null check (state in ('sent', 'failed', 'off')),
  problem text not null default '' check (char_length(problem) <= 200),
  sends integer not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists invite_mails_email on public.invite_mails (email);

-- What the admin fills in for a creator, and accounts the creator connects while joining.
-- Deleted with the invite's email.
create table if not exists public.invite_details (
  token text primary key,
  name text not null default '' check (char_length(name) <= 80),
  country text not null default '' check (country ~ '^([A-Z]{2})?$'),
  instagram text not null default '' check (char_length(instagram) <= 40),
  youtube text not null default '' check (char_length(youtube) <= 60),
  channels jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Deleted 30 days after we dealt with it, 90 days when nobody did.
create table if not exists public.callback_requests (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 80),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text not null check (char_length(email) <= 200),
  day date not null,
  slot text not null check (slot in ('morning', 'afternoon', 'evening')),
  time_zone text not null check (char_length(time_zone) <= 60),
  note text not null default '' check (char_length(note) <= 300),
  invited boolean not null default false,
  status text not null default 'new' check (status in ('new', 'called', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists callback_requests_created on public.callback_requests (created_at desc);
create index if not exists callback_requests_email on public.callback_requests (email);

-- Written and read only by the API with the service key.
alter table public.invite_mails enable row level security;
alter table public.invite_details enable row level security;
alter table public.callback_requests enable row level security;
revoke all on table public.invite_mails, public.invite_details, public.callback_requests from anon, authenticated;

notify pgrst, 'reload schema';
