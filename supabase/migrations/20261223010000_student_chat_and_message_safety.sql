-- Any signed-in person can chat with any other (student ↔ student included), decided by the owner
-- 2026-12-23. Opening the chat to everyone needs the message rules to be tighter than they were:
--   • the receiver could rewrite the text of a message sent to them (UPDATE was open on every column)
--   • a new conversation could be created with a forged "last message" preview
--   • nothing stopped one student from flooding or harassing another

-- ── 1) Blocking ────────────────────────────────────────────────────────────────────────────────
create table if not exists public.user_blocks (
  blocker_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked on public.user_blocks (blocked_id);
alter table public.user_blocks enable row level security;
revoke all on public.user_blocks from anon, authenticated;
grant select, insert (blocked_id), delete on public.user_blocks to authenticated;

create policy blocks_read_own on public.user_blocks for select to authenticated
  using (blocker_id = (select auth.uid()));
-- Staff and course TAs can't be blocked: students need their messages (grades, enrolment…).
create policy blocks_insert_own on public.user_blocks for insert to authenticated
  with check (blocker_id = (select auth.uid()) and not public.is_staff_like(blocked_id));
create policy blocks_delete_own on public.user_blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

-- May the signed-in user write to this person? Never says WHO blocked whom.
create or replace function public.can_message(p_other uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null
     and p_other is not null
     and p_other <> auth.uid()
     and not exists (
       select 1 from public.user_blocks b
       where (b.blocker_id = auth.uid() and b.blocked_id = p_other)
          or (b.blocker_id = p_other and b.blocked_id = auth.uid()));
$$;
revoke all on function public.can_message(uuid) from public, anon;
grant execute on function public.can_message(uuid) to authenticated;

-- ── 2) Conversations: anyone ↔ anyone, one thread per pair ─────────────────────────────────────
drop policy if exists conv_insert_no_student_pair on public.conversations;
create policy conv_insert_party on public.conversations for insert to authenticated
  with check (
    (student_id = (select auth.uid()) and public.can_message(staff_id))
    or (staff_id = (select auth.uid()) and public.can_message(student_id)));

create unique index if not exists conversations_one_per_pair
  on public.conversations (least(student_id, staff_id), greatest(student_id, staff_id));

revoke insert, update, delete, truncate on public.conversations from anon, authenticated;
grant insert (student_id, staff_id, topic) on public.conversations to authenticated;

-- ── 3) Messages ────────────────────────────────────────────────────────────────────────────────
drop policy if exists msg_insert_no_student_pair on public.messages;
create policy msg_insert_party on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id
        and ((c.student_id = (select auth.uid()) and public.can_message(c.staff_id))
          or (c.staff_id = (select auth.uid()) and public.can_message(c.student_id)))));

-- Only "read" and "liked" can change after sending. The text, picture and sender never can.
revoke insert, update, delete, truncate on public.messages from anon, authenticated;
grant insert (conversation_id, sender_id, content, image_url) on public.messages to authenticated;
grant update (read_at, liked_at) on public.messages to authenticated;
grant delete on public.messages to authenticated;

alter table public.messages add constraint messages_content_len check (char_length(content) <= 4000) not valid;
-- Pictures only from our own storage (an outside link would leak the reader's IP address).
alter table public.messages add constraint messages_image_ours check (
  image_url is null or image_url like 'https://yipecojgakuwcnlzwkne.supabase.co/storage/v1/object/public/post-images/%') not valid;

-- Flood limits, enforced here so they also hold for someone calling the API directly.
create or replace function public.limit_messages()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null and (
    select count(*) from public.messages
    where sender_id = auth.uid() and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Too many messages. Please wait a minute.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.limit_messages() from public, anon, authenticated;
drop trigger if exists messages_rate_limit on public.messages;
create trigger messages_rate_limit before insert on public.messages
  for each row execute function public.limit_messages();

-- student_id is always the person who opened the thread.
create or replace function public.limit_conversations()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null
     and public.current_user_role() = 'student'
     and (select count(*) from public.conversations
          where auth.uid() in (student_id, staff_id) and created_at > now() - interval '1 day') >= 30 then
    raise exception 'Too many new conversations today. Please try again tomorrow.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.limit_conversations() from public, anon, authenticated;
drop trigger if exists conversations_rate_limit on public.conversations;
create trigger conversations_rate_limit before insert on public.conversations
  for each row execute function public.limit_conversations();

-- Chat pictures go in the sender's own folder: post-images/messages/<my id>/…
drop policy if exists msg_images_any_logged_in on storage.objects;
create policy msg_images_own_folder on storage.objects for insert to authenticated
  with check (bucket_id = 'post-images'
    and (storage.foldername(name))[1] = 'messages'
    and (storage.foldername(name))[2] = (select auth.uid())::text);
