-- Run once on an existing database to add the shop.
alter table users add column if not exists equipped jsonb not null default '{}';
create table if not exists user_items (
  user_id int not null references users on delete cascade,
  item_id text not null,
  acquired_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create table if not exists purchases (
  stripe_session_id text primary key,   -- makes the webhook safe to receive twice
  user_id int not null references users on delete cascade,
  items text[] not null,
  amount_cents int not null,
  created_at timestamptz not null default now()
);
