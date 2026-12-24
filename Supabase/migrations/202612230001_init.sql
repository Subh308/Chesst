-- KnightArena initial schema. Run in the Supabase SQL editor or with Supabase CLI.
create extension if not exists pgcrypto;

create table if not exists public.platform_settings (
  singleton boolean primary key default true check (singleton),
  admin_user_id uuid null references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.platform_settings(singleton) values (true) on conflict (singleton) do nothing;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  avatar_url text,
  role text not null default 'user' check (role in ('user','admin')),
  rating integer not null default 1200 check (rating between 100 and 4000),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists profiles_username_lower_uq on public.profiles (lower(username));
create index if not exists profiles_rating_idx on public.profiles (rating desc, wins desc);

create or replace function public.validate_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare admin_id uuid;
begin
  select admin_user_id into admin_id from public.platform_settings where singleton = true;
  if new.id <> old.id then raise exception 'Profile identity cannot change'; end if;
  if new.role is distinct from old.role and auth.uid() is not null then
    raise exception 'Role changes are restricted';
  end if;
  if lower(new.username) = 'subh308' and new.id is distinct from admin_id then
    raise exception 'This username is reserved';
  end if;
  if new.username !~ '^[A-Za-z0-9_]{3,20}$' then
    raise exception 'Username must be 3–20 characters using letters, numbers, or underscore';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists profiles_validate_update on public.profiles;
create trigger profiles_validate_update before update on public.profiles
for each row execute function public.validate_profile_update();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare desired_username text;
begin
  desired_username := coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1));
  if lower(desired_username) = 'subh308' then
    raise exception 'This username is reserved';
  end if;
  if desired_username !~ '^[A-Za-z0-9_]{3,20}$' then
    desired_username := 'player_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;
  insert into public.profiles(id, username) values (new.id, desired_username);
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  room_code text not null unique,
  time_control text not null default '10+0',
  status text not null default 'pending' check (status in ('pending','accepted','rejected','cancelled')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (from_user <> to_user)
);
create index if not exists challenges_to_status_idx on public.challenges(to_user, status, created_at desc);
create index if not exists challenges_from_status_idx on public.challenges(from_user, status, created_at desc);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique,
  white_user_id uuid not null references public.profiles(id),
  black_user_id uuid references public.profiles(id),
  status text not null default 'waiting' check (status in ('waiting','active','completed','abandoned')),
  result text check (result in ('white_win','black_win','draw')),
  fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  custom_state jsonb not null default '[]'::jsonb,
  move_history jsonb not null default '[]'::jsonb,
  is_custom boolean not null default false,
  admin_mode boolean not null default false,
  draw_offer_by uuid references public.profiles(id) on delete set null,
  time_control text not null default '10+0',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  check (black_user_id is null or black_user_id <> white_user_id)
);
create index if not exists games_white_history_idx on public.games(white_user_id, created_at desc);
create index if not exists games_black_history_idx on public.games(black_user_id, created_at desc);

create table if not exists public.game_moves (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  ply integer not null,
  user_id uuid not null references public.profiles(id),
  uci text not null,
  san text,
  fen_after text not null,
  created_at timestamptz not null default now(),
  unique(game_id, ply)
);

-- Atomically claim an empty private room so two users cannot take the same seat.
create or replace function public.join_game_room(p_room_code text, p_user_id uuid)
returns setof public.games language plpgsql security definer set search_path = public as $$
declare g public.games%rowtype;
begin
  select * into g from public.games where room_code = upper(p_room_code) for update;
  if not found then raise exception 'Room not found'; end if;
  if g.white_user_id = p_user_id or g.black_user_id = p_user_id then return next g; return; end if;
  if g.status <> 'waiting' or g.black_user_id is not null then raise exception 'Room is full'; end if;
  update public.games set black_user_id = p_user_id, status = 'active', started_at = now()
    where id = g.id returning * into g;
  return next g;
end;
$$;
revoke execute on function public.join_game_room(text, uuid) from public, anon, authenticated;
grant execute on function public.join_game_room(text, uuid) to service_role;

-- A single service-role RPC handles rating/stat updates atomically.
create or replace function public.finish_competitive_match(p_game_id uuid, p_result text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g public.games%rowtype;
  white_rating integer;
  black_rating integer;
  white_expected numeric;
  black_expected numeric;
  white_actual numeric;
  black_actual numeric;
  white_delta integer;
  black_delta integer;
begin
  if p_result not in ('white_win','black_win','draw') then raise exception 'Invalid result'; end if;
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'Game not found'; end if;
  if g.status <> 'active' or g.black_user_id is null then raise exception 'Game is not active'; end if;
  if g.is_custom then raise exception 'Custom games are not rated'; end if;
  select rating into white_rating from public.profiles where id = g.white_user_id for update;
  select rating into black_rating from public.profiles where id = g.black_user_id for update;
  white_expected := 1.0 / (1.0 + power(10.0, (black_rating - white_rating)::numeric / 400.0));
  black_expected := 1.0 - white_expected;
  white_actual := case p_result when 'white_win' then 1.0 when 'draw' then 0.5 else 0.0 end;
  black_actual := 1.0 - white_actual;
  white_delta := round(32 * (white_actual - white_expected));
  black_delta := round(32 * (black_actual - black_expected));

  update public.profiles set
    rating = greatest(100, rating + white_delta),
    wins = wins + case when p_result = 'white_win' then 1 else 0 end,
    losses = losses + case when p_result = 'black_win' then 1 else 0 end,
    draws = draws + case when p_result = 'draw' then 1 else 0 end
  where id = g.white_user_id;
  update public.profiles set
    rating = greatest(100, rating + black_delta),
    wins = wins + case when p_result = 'black_win' then 1 else 0 end,
    losses = losses + case when p_result = 'white_win' then 1 else 0 end,
    draws = draws + case when p_result = 'draw' then 1 else 0 end
  where id = g.black_user_id;
  update public.games set status = 'completed', result = p_result, finished_at = now(), draw_offer_by = null, admin_mode = false where id = p_game_id;
  return jsonb_build_object('game_id', p_game_id, 'result', p_result, 'white_delta', white_delta, 'black_delta', black_delta);
end;
$$;

-- Public read-only leaderboard/profile access. The Go API uses its server-only secret key for writes.
alter table public.profiles enable row level security;
alter table public.platform_settings enable row level security;
alter table public.challenges enable row level security;
alter table public.games enable row level security;
alter table public.game_moves enable row level security;

drop policy if exists "profiles are visible" on public.profiles;
create policy "profiles are visible" on public.profiles for select using (true);
drop policy if exists "users update safe profile fields" on public.profiles;
create policy "users update safe profile fields" on public.profiles for update to authenticated
using (auth.uid() = id) with check (auth.uid() = id);

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant update (username, avatar_url) on public.profiles to authenticated;
revoke all on public.platform_settings from anon, authenticated;
revoke all on public.challenges from anon, authenticated;
revoke all on public.games from anon, authenticated;
revoke all on public.game_moves from anon, authenticated;
grant all on public.profiles, public.platform_settings, public.challenges, public.games, public.game_moves to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke execute on function public.finish_competitive_match(uuid, text) from public, anon, authenticated;
grant execute on function public.finish_competitive_match(uuid, text) to service_role;
