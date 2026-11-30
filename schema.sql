create table users (
  id serial primary key,
  name text unique not null check (length(name) between 2 and 20),
  pw_hash text not null,
  bio text not null default '' check (length(bio) <= 160),
  color text not null default '#1b1740' check (color ~ '^#[0-9a-fA-F]{6}$'),
  favorites int[] not null default '{}' check (cardinality(favorites) <= 3),
  equipped jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table anime (
  id int primary key,            -- use the AniList id
  title text not null,
  year int,
  episodes int,
  genres text[] not null default '{}',
  synopsis text,
  poster_url text,
  alt_title text,                -- the romaji title, so both spellings are searchable
  popularity int                 -- AniList popularity, used to rank browsing
);
create table ratings (
  user_id int not null references users on delete cascade,
  anime_id int not null references anime on delete cascade,
  score int not null check (score between 1 and 10),
  review text check (length(review) <= 400),
  created_at timestamptz not null default now(),
  primary key (user_id, anime_id)
);
create table follows (
  follower_id int not null references users on delete cascade,
  followee_id int not null references users on delete cascade,
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create table progress (
  user_id int not null references users on delete cascade,
  anime_id int not null references anime on delete cascade,
  episodes_watched int not null default 0 check (episodes_watched >= 0),
  primary key (user_id, anime_id)
);
create table watchlist (
  user_id int not null references users on delete cascade,
  anime_id int not null references anime on delete cascade,
  primary key (user_id, anime_id)
);
create index on ratings (created_at desc);
create index on ratings (anime_id);

create table episode_ratings (
  user_id int not null references users on delete cascade,
  anime_id int not null references anime on delete cascade,
  episode int not null check (episode >= 1),
  score int check (score between 1 and 10),
  review text check (length(review) <= 400),
  spoiler boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, anime_id, episode),
  check (score is not null or review is not null)
);
create index on episode_ratings (anime_id, episode);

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
