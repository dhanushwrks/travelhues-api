-- Bookings found in confirmations people forward to us, waiting for them to
-- confirm. The email itself is a file on the server and is deleted soon after.
create table if not exists public.booking_emails (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  message_key text not null,
  sender text not null check (char_length(sender) <= 320),
  status text not null check (status in ('unproven', 'waiting', 'ready', 'unreadable', 'empty', 'added', 'dismissed')),
  change text not null default '' check (change in ('', 'changed', 'cancelled')),
  bookings jsonb not null default '[]'::jsonb,
  file_name text not null default '',
  has_raw boolean not null default true,
  attempts integer not null default 0,
  next_try_at timestamptz,
  received_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (user_id, message_key)
);

-- Addresses an account has proven are its own.
create table if not exists public.booking_senders (
  id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  address text not null unique check (char_length(address) <= 320),
  created_at timestamptz not null default now()
);

create index if not exists booking_senders_user on public.booking_senders (user_id);

-- Written and read only by the API with the service key.
alter table public.booking_emails enable row level security;
alter table public.booking_senders enable row level security;
revoke all on table public.booking_emails, public.booking_senders from anon, authenticated;

notify pgrst, 'reload schema';
