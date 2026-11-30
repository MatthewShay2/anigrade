-- Run this once if you created the database before profiles were added.
alter table users add column if not exists bio text not null default '' check (length(bio) <= 160);
alter table users add column if not exists color text not null default '#1b1740' check (color ~ '^#[0-9a-fA-F]{6}$');
alter table users add column if not exists favorites int[] not null default '{}' check (cardinality(favorites) <= 3);
