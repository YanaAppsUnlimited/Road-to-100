-- Road to 100: feedback inbox.
-- If you already ran schema.sql before the feedback section was added, run just this file once:
-- SQL Editor > New query > paste > Run. (It's also included at the end of schema.sql.)
-- Read messages in Table Editor > feedback. Anyone using the app can send feedback, but only you,
-- from the Supabase dashboard, can read it: there is deliberately no read policy for app users.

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
