-- Notifications could be forged: any signed-in student could insert a row of any type for any user
-- (a fake "you were promoted"), and types like 'message' also sent a real e-mail from our address.
-- Every real notification is written by a trigger, so clients need no INSERT at all.

-- ── 1) Notifications: read, mark read, delete — own rows only ──────────────────────────────────
drop policy if exists notif_insert on public.notifications;
revoke insert, update, delete, truncate on public.notifications from anon, authenticated;
grant update (read_at) on public.notifications to authenticated;
grant delete on public.notifications to authenticated;
-- The bell's delete button never worked: there was no DELETE policy, so rows came back on reload.
create policy notif_delete_own on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

-- The one notification the app itself used to insert: "the paid AI credit ran out", once a day.
create or replace function public.notify_ai_credit()
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return; end if;
  perform pg_advisory_xact_lock(hashtext('notify_ai_credit'));
  insert into public.notifications (user_id, actor_id, type, meta)
  select p.id, null, 'message', 'ai_credit' from public.profiles p
  where p.role = 'owner' and not exists (
    select 1 from public.notifications n
    where n.user_id = p.id and n.meta = 'ai_credit' and n.created_at > now() - interval '24 hours');
end $$;
revoke all on function public.notify_ai_credit() from public, anon;
grant execute on function public.notify_ai_credit() to authenticated;

-- ── 2) Chat notifications: one unread entry per conversation, one e-mail until it is read ──────
-- Ten quick messages used to mean ten bell entries and ten e-mails (the mail plan has a daily cap).
create or replace function public.notify_message()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_recipient uuid; v_had_unread boolean;
begin
  select case when NEW.sender_id = c.student_id then c.staff_id else c.student_id end
    into v_recipient from public.conversations c where c.id = NEW.conversation_id;
  if v_recipient is null or v_recipient = NEW.sender_id then return NEW; end if;

  with gone as (
    delete from public.notifications
    where user_id = v_recipient and type = 'message'
      and conversation_id = NEW.conversation_id and read_at is null
    returning 1)
  select exists (select 1 from gone) into v_had_unread;

  -- email_sent_at already set = the e-mail trigger skips it.
  insert into public.notifications (user_id, actor_id, type, conversation_id, email_sent_at)
  values (v_recipient, NEW.sender_id, 'message', NEW.conversation_id,
          case when v_had_unread then now() end);
  return NEW;
end $$;

create or replace function public.on_notification_email()
returns trigger language plpgsql security definer
set search_path to 'public', 'private', 'extensions', 'net' as $$
declare v_secret text;
begin
  if new.email_sent_at is not null then return new; end if;
  if new.type not in ('message','material','assignment','grade_released','promotion',
                       'teach_approved','teach_rejected','course_assigned') then
    return new;
  end if;
  select value into v_secret from private.config where key = 'email_webhook_secret';
  perform net.http_post(
    url := 'https://yipecojgakuwcnlzwkne.supabase.co/functions/v1/notify-email',
    headers := jsonb_build_object('Content-Type','application/json','x-webhook-secret', coalesce(v_secret,'')),
    body := jsonb_build_object('id', new.id)
  );
  return new;
exception when others then
  return new;   -- never fail the insert because of email
end $$;

-- ── 3) Rate limits: nobody can touch another person's counter or reset their own ────────────────
-- Before: anyone (even signed out) could use up another student's AI limit, and calling with a
-- 1-second window wiped the caller's own daily counter for the PAID AI.
create or replace function public.rate_limit_hit(p_bucket text, p_max integer, p_window integer)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare
  v_secs   int    := greatest(p_window, 1);
  v_window bigint := floor(extract(epoch from now()) / v_secs);
  v_bucket text   := p_bucket || '|' || v_secs;      -- each window length has its own counter
  v_count  int;
begin
  if auth.uid() is null or right(p_bucket, 37) <> ':' || auth.uid()::text then return false; end if;
  insert into public.rate_limits (bucket, window_start, count)
  values (v_bucket, v_window, 1)
  on conflict (bucket, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  delete from public.rate_limits where bucket = v_bucket and window_start < v_window - 1;
  return v_count <= p_max;
end $$;
revoke all on function public.rate_limit_hit(text, integer, integer) from public, anon;
grant execute on function public.rate_limit_hit(text, integer, integer) to authenticated;
delete from public.rate_limits where bucket not like '%|%';   -- counters in the old format

-- ── 4) No table needs TRUNCATE / TRIGGER / REFERENCES from the browser, and signed-out visitors
--       never write anything ────────────────────────────────────────────────────────────────────
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
revoke insert, update, delete on all tables in schema public from anon;
alter default privileges in schema public revoke insert, update, delete, truncate, trigger, references on tables from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;
