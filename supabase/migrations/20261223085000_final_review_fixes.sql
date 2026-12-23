-- Small faults found by the last review before the release.

-- 1) A block made while somebody was a plain student stayed in force after they became staff, so a TA could
--    not write to their own student. Staff cannot be blocked: old blocks against them no longer count.
create or replace function public.can_message(p_other uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null
     and p_other is not null
     and p_other <> auth.uid()
     and not exists (
       select 1 from public.user_blocks b
       where ((b.blocker_id = auth.uid() and b.blocked_id = p_other)
           or (b.blocker_id = p_other and b.blocked_id = auth.uid()))
         and not public.is_staff_like(b.blocked_id));
$$;

-- 2) "E-mail is down" for the owner: once a day, also when a whole class's e-mails fail at the same moment.
create or replace function public.notify_email_down(p_reason text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform pg_advisory_xact_lock(hashtext('notify_email_down'));
  insert into public.notifications (user_id, type, meta)
  select p.id, 'email_down', left(p_reason, 40) from public.profiles p
  where p.role = 'owner' and not exists (
    select 1 from public.notifications n
    where n.user_id = p.id and n.type = 'email_down' and n.created_at > now() - interval '24 hours');
end $$;
revoke all on function public.notify_email_down(text) from public, anon, authenticated;
grant execute on function public.notify_email_down(text) to service_role;

-- 3) Two quick chat messages could send two e-mails: the first one's row was deleted while its e-mail was
--    still on the way. Now that row is kept and only renewed, so the bell rings again and one e-mail goes out.
create or replace function public.notify_message()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_recipient uuid; v_mailed timestamptz; v_online boolean;
begin
  select case when NEW.sender_id = c.student_id then c.staff_id else c.student_id end
    into v_recipient from public.conversations c where c.id = NEW.conversation_id;
  if v_recipient is null or v_recipient = NEW.sender_id then return NEW; end if;

  update public.notifications set created_at = now()
  where user_id = v_recipient and type = 'message' and conversation_id = NEW.conversation_id
    and read_at is null and email_status = 'queued' and created_at > now() - interval '1 minute';
  if found then return NEW; end if;

  with gone as (
    delete from public.notifications
    where user_id = v_recipient and type = 'message'
      and conversation_id = NEW.conversation_id and read_at is null
    returning email_sent_at)
  select max(email_sent_at) into v_mailed from gone;
  if v_mailed < now() - interval '12 hours' then v_mailed := null; end if;

  select exists (
    select 1 from public.messages m
    where m.conversation_id = NEW.conversation_id and m.id <> NEW.id
      and ((m.sender_id = v_recipient and m.created_at > now() - interval '3 minutes')
        or (m.sender_id = NEW.sender_id and m.read_at > now() - interval '3 minutes')))
    into v_online;

  insert into public.notifications (user_id, actor_id, type, conversation_id, email_sent_at, email_status)
  values (v_recipient, NEW.sender_id, 'message', NEW.conversation_id, v_mailed,
          case when v_mailed is not null then 'grouped' when v_online then 'online' end);
  return NEW;
end $$;
