-- The spider's messages get a time (from when, until when), a mood, a button, and an answer from the student.

alter table public.mascot_messages
  add column if not exists group_id  uuid        not null default gen_random_uuid(),   -- one line sent to five people = five rows, one group
  add column if not exists starts_at timestamptz not null default now(),
  add column if not exists repeats   boolean     not null default false,               -- false: once, gone after it is seen. true: again on every visit until it ends
  add column if not exists mood      text        not null default 'calm',
  add column if not exists link      text,
  add column if not exists can_reply boolean     not null default true;
alter table public.mascot_messages
  alter column expires_at drop not null,                                               -- null = no end
  alter column expires_at drop default,
  add constraint mascot_time_order check (expires_at is null or expires_at > starts_at),
  add constraint mascot_mood_known check (mood in ('calm','happy','serious')),
  add constraint mascot_link_inside check (link is null or (char_length(link) <= 120 and link ~ '^/([A-Za-z0-9][A-Za-z0-9/_-]*)?$'));

alter table public.mascot_seen
  add column if not exists reply      text check (reply is null or char_length(btrim(reply)) between 1 and 240),
  add column if not exists replied_at timestamptz;

grant insert (group_id, starts_at, expires_at, repeats, mood, link, can_reply) on public.mascot_messages to authenticated;
grant insert (reply), update (reply) on public.mascot_seen to authenticated;

-- A message for later stays hidden until its time, and a finished one is gone for the students.
drop policy if exists mascot_read on public.mascot_messages;
create policy mascot_read on public.mascot_messages for select to authenticated
  using ((select public.current_user_role()) in ('owner','admin')
         or ((target_id is null or target_id = (select auth.uid()))
             and starts_at <= now() and (expires_at is null or expires_at > now())));

drop policy if exists mascot_seen_add on public.mascot_seen;
create policy mascot_seen_add on public.mascot_seen for insert to authenticated
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.mascot_messages m
                where m.id = message_id and (m.target_id is null or m.target_id = (select auth.uid()))
                  and (mascot_seen.reply is null or m.can_reply)));
-- One answer per message, and it cannot be changed afterwards.
create policy mascot_seen_answer on public.mascot_seen for update to authenticated
  using (user_id = (select auth.uid()) and reply is null)
  with check (user_id = (select auth.uid()) and reply is not null
    and exists (select 1 from public.mascot_messages m where m.id = message_id and m.can_reply));

create or replace function public.on_mascot_reply() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_author uuid;
begin
  if new.reply is null or (tg_op = 'UPDATE' and old.reply is not null) then return new; end if;
  new.replied_at := now();
  select author_id into v_author from public.mascot_messages where id = new.message_id;
  if v_author is not null and v_author <> new.user_id then
    insert into public.notifications (user_id, actor_id, type, meta) values (v_author, new.user_id, 'spider_reply', left(btrim(new.reply), 120));
  end if;
  return new;
end $$;
revoke all on function public.on_mascot_reply() from public, anon, authenticated;
drop trigger if exists mascot_reply on public.mascot_seen;
create trigger mascot_reply before insert or update of reply on public.mascot_seen for each row execute function public.on_mascot_reply();
