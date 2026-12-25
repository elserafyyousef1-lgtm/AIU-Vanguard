-- Notifications from the installed app (Web Push): they arrive in the phone's or the computer's own list, also while
-- the site is closed. Whoever has the app gets them there INSTEAD of by e-mail; everybody else keeps the e-mail.
-- The sending is done by the edge function "push"; this file decides who, what, and what happens when it fails.

-- One row per device that said yes. Nobody reads this table from the site: an address in it is a key to that device.
create table private.push_devices (
  endpoint   text primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  session_id uuid not null,                          -- the sign-in it belongs to
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  seen_at    timestamptz not null default now()      -- the last day the app was opened there
);
create index push_devices_user on private.push_devices(user_id);
alter table private.push_devices enable row level security;   -- and no policy: only the functions below reach it

-- Only while that sign-in is alive: signing out, on the device or everywhere, stops its notifications by itself.
create view private.live_devices as
  select d.* from private.push_devices d
  join auth.sessions s on s.id = d.session_id and s.user_id = d.user_id
  where s.not_after is null or s.not_after > now();

revoke all on private.push_devices, private.live_devices from public, anon, authenticated, service_role;

/* ── for the site ── */

-- The public half of the key that signs our notifications. The browser asks for it when somebody turns them on.
create function public.push_key() returns text
language sql stable security definer set search_path = '' as $$
  select value from private.config where key = 'push_public';
$$;

-- This device wants the notifications of whoever is signed in on it. Also called when the app opens, to stay fresh.
create function public.save_push_device(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := (select auth.uid()); v_session uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
begin
  if v_user is null or v_session is null then raise exception 'sign in first' using errcode = '42501'; end if;
  -- Only the push services of the browsers themselves: our server posts to this address.
  if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~
     '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|([a-z0-9-]+\.)?push\.apple\.com)/[^\s@\\]+$'
     or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'not a push address' using errcode = '22023';
  end if;
  insert into private.push_devices as d (endpoint, user_id, session_id, p256dh, auth)
  values (p_endpoint, v_user, v_session, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh, seen_at = now()
    where d.auth = excluded.auth;                    -- the same device, not somebody who only knows its address
  if not found then raise exception 'not a push address' using errcode = '22023'; end if;
  delete from private.push_devices where user_id = v_user and endpoint in (
    select endpoint from private.push_devices where user_id = v_user order by seen_at desc, created_at desc offset 10);
end $$;

create function public.remove_push_device(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from private.push_devices where endpoint = p_endpoint and user_id = (select auth.uid());
$$;

revoke execute on function public.push_key(), public.save_push_device(text, text, text), public.remove_push_device(text) from public, anon, service_role;
grant execute on function public.push_key(), public.save_push_device(text, text, text), public.remove_push_device(text) to authenticated;

/* ── for the edge function only ── */

-- The key pair is made by the edge function itself, once. Nobody ever sees or types the private half.
create function public.push_keys(p_public text default null, p_private text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_public is not null and p_private is not null and not exists (select 1 from private.config where key like 'push\_p%') then
    insert into private.config (key, value) values ('push_public', p_public), ('push_private', p_private);
  end if;
  return (select jsonb_object_agg(replace(key, 'push_', ''), value) from private.config where key in ('push_public', 'push_private'));
end $$;

-- Everything needed to write these notifications, with the devices they go to.
create function public.push_batch(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id, 'type', n.type, 'meta', n.meta, 'at', n.created_at,
    'conversation', n.conversation_id, 'post', n.post_id, 'course', p.course_tag,
    'actor', a.full_name, 'avatar', a.avatar_url,
    'text', case n.type
      when 'message' then (select case when m.audio_path is not null then '🎤 Voice message' || coalesce(' (' || m.audio_secs / 60 || ':' || lpad((m.audio_secs % 60)::text, 2, '0') || ')', '')
                                       when coalesce(m.content, '') = '' and m.image_url is not null then '📷 Photo'
                                       else left(m.content, 300) end
                           from public.messages m where m.conversation_id = n.conversation_id and m.sender_id = n.actor_id
                           order by m.created_at desc limit 1)
      when 'comment' then left(c.content, 300) when 'reply' then left(c.content, 300)
      else left(p.content, 300) end,
    'image', case when n.type in ('post', 'student_post') then p.image_url end,
    'quiet', (select u.settings ->> 'sound' = 'false' from public.profiles u where u.id = n.user_id),   -- "Sound" is off in Settings
    'devices', (select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
                from private.live_devices d where d.user_id = n.user_id))), '[]'::jsonb)
  from public.notifications n
  left join public.profiles a on a.id = n.actor_id
  left join public.posts p on p.id = n.post_id
  left join public.comments c on c.id = n.comment_id
  where n.id = any (p_ids) and n.read_at is null;
$$;

-- One e-mail instead of many: twenty files uploaded to a course = one, not twenty. The same for posts waiting for
-- approval, and for several posts by the same person. And never more than 25 a day. Everybody still finds each of them
-- in the bell. True = no e-mail for this one. (These rules were inside on_notification_email() until now.)
create function private.mail_grouped(n public.notifications) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_day bigint := floor(extract(epoch from now()) / 86400); v_count int;
begin
  if n.type in ('material', 'post_pending', 'post') and exists (
    select 1 from public.notifications o
    where o.user_id = n.user_id and o.type = n.type and o.id <> n.id
      and case n.type when 'material' then o.meta is not distinct from n.meta when 'post' then o.actor_id = n.actor_id else true end
      and o.email_status in ('queued', 'sent', 'no_address', 'off')
      and o.created_at > now() - interval '3 hours') then
    return true;
  end if;
  insert into public.rate_limits as l (bucket, window_start, count) values ('mail:' || n.user_id || '|86400', v_day, 1)
  on conflict (bucket, window_start) do update set count = l.count + 1 returning count into v_count;
  delete from public.rate_limits where bucket = 'mail:' || n.user_id || '|86400' and window_start < v_day - 1;
  return v_count > 25;
end $$;
revoke execute on function private.mail_grouped(public.notifications) from public, anon, authenticated;

-- After sending: forget the devices that no longer exist, and whatever reached no device at all goes out by e-mail.
create function public.push_done(p_gone text[], p_undelivered uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.notifications; v_mail boolean; v_secret text;
begin
  delete from private.push_devices where endpoint = any (p_gone);
  for v in select * from public.notifications
           where id = any (p_undelivered) and email_status = 'push' and read_at is null order by created_at for update loop
    v_mail := not private.mail_grouped(v);
    update public.notifications set email_status = case when v_mail then 'queued' else 'grouped' end where id = v.id;
    continue when not v_mail;
    v_secret := coalesce(v_secret, (select value from private.config where key = 'email_webhook_secret'), '');
    perform net.http_post(
      url := 'https://yipecojgakuwcnlzwkne.supabase.co/functions/v1/notify-email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_secret),
      body := jsonb_build_object('id', v.id));
  end loop;
end $$;

revoke execute on function public.push_keys(text, text), public.push_batch(uuid[]), public.push_done(text[], uuid[]) from public, anon, authenticated;
grant execute on function public.push_keys(text, text), public.push_batch(uuid[]), public.push_done(text[], uuid[]) to service_role;

/* ── when a notification is written ── */

-- One call for the whole statement: a notice to 80 people is not 80 calls. Nobody has the app = no call at all.
create function public.on_notification_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_secret text;
begin
  select array_agg(f.id) into v_ids from fresh f
  where f.type <> 'welcome' and exists (select 1 from private.live_devices d where d.user_id = f.user_id);
  if v_ids is null then return null; end if;
  select value into v_secret from private.config where key = 'email_webhook_secret';
  for i in 0 .. (cardinality(v_ids) - 1) / 50 loop
    perform net.http_post(
      url := 'https://yipecojgakuwcnlzwkne.supabase.co/functions/v1/push',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', coalesce(v_secret, '')),
      body := jsonb_build_object('ids', to_jsonb(v_ids[i * 50 + 1 : (i + 1) * 50])));
  end loop;
  return null;
exception when others then
  raise warning 'push: %', sqlerrm;
  return null;   -- never fail a message or a post because of its notification
end $$;
revoke execute on function public.on_notification_push() from public, anon, authenticated;
create trigger on_notification_push after insert on public.notifications
  referencing new table as fresh for each statement execute function public.on_notification_push();

-- The e-mail steps aside for whoever has the app and opened it in the last week. (An app that was not opened for
-- longer may be on a computer that is closed, or a phone nobody uses any more: then both go out.) Everything else in here is as it was.
create or replace function public.on_notification_email() returns trigger
language plpgsql security definer set search_path to 'public', 'private', 'extensions', 'net' as $function$
declare v_secret text;
begin
  if new.email_sent_at is not null or new.email_status is not null then return new; end if;
  if new.type not in ('message','post','material','assignment','grade_released','promotion',
                      'teach_approved','teach_rejected','course_assigned','new_course','new_semester','post_pending') then
    return new;
  end if;
  if exists (select 1 from private.live_devices d where d.user_id = new.user_id and d.seen_at > now() - interval '7 days') then
    new.email_status := 'push';
    return new;
  end if;
  if private.mail_grouped(new) then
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
end $function$;
