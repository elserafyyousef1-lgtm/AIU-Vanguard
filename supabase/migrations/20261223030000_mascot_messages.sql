-- The dashboard spider: the owner and admins write a line, and the spider "says" it to everyone
-- or to the people they picked.
create table if not exists public.mascot_messages (
  id uuid primary key default gen_random_uuid(),
  author_id uuid default auth.uid() references public.profiles(id) on delete set null,
  target_id uuid references public.profiles(id) on delete cascade,      -- null = everyone
  body text not null check (char_length(btrim(body)) between 1 and 240),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);
create index if not exists mascot_messages_live on public.mascot_messages (expires_at desc);
create index if not exists mascot_messages_target on public.mascot_messages (target_id);
create index if not exists mascot_messages_author on public.mascot_messages (author_id);

create table if not exists public.mascot_seen (
  message_id uuid not null references public.mascot_messages(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists mascot_seen_user on public.mascot_seen (user_id);

alter table public.mascot_messages enable row level security;
alter table public.mascot_seen enable row level security;
revoke all on public.mascot_messages, public.mascot_seen from anon, authenticated;
grant select, insert (target_id, body), delete on public.mascot_messages to authenticated;
grant select, insert (message_id) on public.mascot_seen to authenticated;

create policy mascot_read on public.mascot_messages for select to authenticated
  using (target_id is null or target_id = (select auth.uid())
         or (select public.current_user_role()) in ('owner','admin'));
create policy mascot_write on public.mascot_messages for insert to authenticated
  with check (author_id = (select auth.uid()) and (select public.current_user_role()) in ('owner','admin'));
create policy mascot_delete on public.mascot_messages for delete to authenticated
  using ((select public.current_user_role()) in ('owner','admin'));

create policy mascot_seen_read on public.mascot_seen for select to authenticated
  using (user_id = (select auth.uid()) or (select public.current_user_role()) in ('owner','admin'));
create policy mascot_seen_add on public.mascot_seen for insert to authenticated
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.mascot_messages m
                where m.id = message_id and (m.target_id is null or m.target_id = (select auth.uid()))));

alter publication supabase_realtime add table public.mascot_messages;
