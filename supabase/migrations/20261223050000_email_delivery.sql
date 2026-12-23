-- E-mail had been silently dead since 26 July 2026: Brevo rejected every request (401, unknown IP) and
-- nothing recorded it, because people WITHOUT a mailbox were stamped "email_sent_at" and looked sent.
-- Now every notification says what really happened, new posts are e-mailed too, and bursts are grouped.
--   queued → sent | no_address | off | failed      grouped / online = deliberately not e-mailed
alter table public.notifications add column if not exists email_status text;

create or replace function public.on_notification_email()
returns trigger language plpgsql security definer
set search_path to 'public', 'private', 'extensions', 'net' as $$
declare v_secret text;
begin
  if new.email_sent_at is not null or new.email_status is not null then return new; end if;
  if new.type not in ('message','post','material','assignment','grade_released','promotion',
                      'teach_approved','teach_rejected','course_assigned') then
    return new;
  end if;
  -- Twenty files uploaded to a course = one e-mail, not twenty (the bell still lists each one).
  if new.type = 'material' and exists (
    select 1 from public.notifications o
    where o.user_id = new.user_id and o.type = 'material' and o.meta is not distinct from new.meta
      and o.email_status in ('queued','sent','no_address','off')
      and o.created_at > now() - interval '3 hours') then
    new.email_status := 'grouped';
    return new;
  end if;
  select value into v_secret from private.config where key = 'email_webhook_secret';
  perform net.http_post(
    url := 'https://yipecojgakuwcnlzwkne.supabase.co/functions/v1/notify-email',
    headers := jsonb_build_object('Content-Type','application/json','x-webhook-secret', coalesce(v_secret,'')),
    body := jsonb_build_object('id', new.id)
  );
  new.email_status := 'queued';
  return new;
exception when others then
  new.email_status := 'failed';
  return new;   -- never fail the insert because of email
end $$;
drop trigger if exists on_notification_email on public.notifications;
create trigger on_notification_email before insert on public.notifications
  for each row execute function public.on_notification_email();

-- Chat: one unread bell entry per conversation. E-mail unless they are in the chat right now, or were
-- already e-mailed about this same unread conversation in the last 12 hours.
create or replace function public.notify_message()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_recipient uuid; v_mailed timestamptz; v_online boolean;
begin
  select case when NEW.sender_id = c.student_id then c.staff_id else c.student_id end
    into v_recipient from public.conversations c where c.id = NEW.conversation_id;
  if v_recipient is null or v_recipient = NEW.sender_id then return NEW; end if;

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
