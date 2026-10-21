-- Road to 100: database setup for Supabase.
-- Run this whole file once in your Supabase project: SQL Editor > New query > paste > Run.
-- It is safe to run again; it only creates what's missing and replaces the functions and policies.

-- 1. Profiles: one row per account. The username is unique and set at sign-up.
--    "data" holds the player profile (callsign, branch, service status, best score).
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  username   text not null unique check (username ~ '^[a-z0-9_.-]{3,20}$'),
  data       jsonb not null default '{}'::jsonb check (octet_length(data::text) < 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. High score board: everyone can read it, each person can only write their own row.
create table if not exists public.scores (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  callsign text not null check (char_length(callsign) between 2 and 16),
  branch   text not null default '' check (char_length(branch) <= 40),
  best     integer not null default 0 check (best between 0 and 1000000),
  level    integer not null default 1 check (level between 1 and 3),
  won      boolean not null default false,
  at       timestamptz not null default now()
);
create index if not exists scores_best_idx on public.scores (best desc);

-- 3. Appointments and claims: private to each person.
create table if not exists public.vault_items (
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('appts', 'claims')),
  id         text not null check (char_length(id) between 1 and 64),
  data       jsonb not null check (octet_length(data::text) < 20000),
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);

alter table public.profiles    enable row level security;
alter table public.scores      enable row level security;
alter table public.vault_items enable row level security;

drop policy if exists "own profile read"   on public.profiles;
drop policy if exists "own profile update" on public.profiles;
create policy "own profile read"   on public.profiles for select to authenticated using (auth.uid() = user_id);
create policy "own profile update" on public.profiles for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- Profiles are created by the sign-up trigger below, so there's no insert or delete policy.
revoke update on public.profiles from authenticated;
grant  update (data, updated_at) on public.profiles to authenticated; -- usernames can't be changed from the app

drop policy if exists "board is public" on public.scores;
drop policy if exists "own score insert" on public.scores;
drop policy if exists "own score update" on public.scores;
drop policy if exists "own score delete" on public.scores;
create policy "board is public"  on public.scores for select to anon, authenticated using (true);
create policy "own score insert" on public.scores for insert to authenticated with check (auth.uid() = user_id);
create policy "own score update" on public.scores for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own score delete" on public.scores for delete to authenticated using (auth.uid() = user_id);

drop policy if exists "own vault" on public.vault_items;
create policy "own vault" on public.vault_items for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Create the profile row (with its unique username) whenever someone signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id, username)
  values (new.id, lower(new.raw_user_meta_data ->> 'username'));
  return new;
exception when unique_violation then
  raise exception 'username_taken';
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Lets the sign-up form say "that username is taken" before creating the account.
create or replace function public.username_available(u text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.profiles where username = lower(u));
$$;
grant execute on function public.username_available(text) to anon, authenticated;

-- Lets a signed-in person permanently delete their own account and everything in it
-- (Apple requires in-app account deletion for apps that let people create accounts).
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid(); -- profiles, scores and vault_items go with it (on delete cascade)
end $$;
revoke execute on function public.delete_my_account() from public, anon;
grant  execute on function public.delete_my_account() to authenticated;

-- Live updates for the high score board and for your own appointments and claims across devices.
do $$ begin
  begin alter publication supabase_realtime add table public.scores;      exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.vault_items; exception when duplicate_object then null; end;
end $$;

-- Feedback inbox (same as supabase/feedback.sql).
create table if not exists public.feedback (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id    uuid default auth.uid() references auth.users(id) on delete set null,
  kind       text not null default 'Other' check (kind in ('Idea', 'Problem', 'Question', 'Praise', 'Other')),
  message    text not null check (char_length(message) between 3 and 2000),
  reply_to   text check (reply_to is null or char_length(reply_to) <= 254),
  page       text check (page is null or char_length(page) <= 200),
  handled    boolean not null default false
);

alter table public.feedback enable row level security;
drop policy if exists "anyone can send feedback" on public.feedback;
create policy "anyone can send feedback" on public.feedback for insert to anon, authenticated
  with check (user_id is not distinct from auth.uid() and handled = false);
revoke all on public.feedback from anon, authenticated;
grant insert (kind, message, reply_to, page) on public.feedback to anon, authenticated;
