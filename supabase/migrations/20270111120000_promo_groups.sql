-- Promo items in groups ("My beach bag"), each with a few words and photos.
-- A group is only its name: the items with the same name belong together.
alter table public.creator_products
  add column if not exists group_name text not null default '',
  add column if not exists description text not null default '',
  add column if not exists photos jsonb not null default '[]';

notify pgrst, 'reload schema';
