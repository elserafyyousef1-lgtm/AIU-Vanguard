-- Several posts by the same person within three hours send one e-mail, not one each.
create or replace function public.on_notification_email()
returns trigger language plpgsql security definer set search_path to 'public', 'private', 'extensions', 'net' as $$
declare v_secret text; v_day bigint := floor(extract(epoch from now()) / 86400); v_count int;
begin
  if new.email_sent_at is not null or new.email_status is not null then return new; end if;
  if new.type not in ('message','post','material','assignment','grade_released','promotion',
                      'teach_approved','teach_rejected','course_assigned','new_course','new_semester','post_pending') then
    return new;
  end if;
  -- Twenty files uploaded to a course = one e-mail, not twenty. The same for posts waiting for approval,
  -- and for several posts by the same person. Everybody still finds each of them in the bell.
  if (new.type = 'material' and exists (
    select 1 from public.notifications o
    where o.user_id = new.user_id and o.type = 'material' and o.meta is not distinct from new.meta
      and o.email_status in ('queued','sent','no_address','off')
      and o.created_at > now() - interval '3 hours'))
  or (new.type = 'post_pending' and exists (
    select 1 from public.notifications o
    where o.user_id = new.user_id and o.type = 'post_pending'
      and o.email_status in ('queued','sent','no_address','off')
      and o.created_at > now() - interval '3 hours'))
  or (new.type = 'post' and exists (
    select 1 from public.notifications o
    where o.user_id = new.user_id and o.type = 'post' and o.actor_id = new.actor_id
      and o.email_status in ('queued','sent','no_address','off')
      and o.created_at > now() - interval '3 hours')) then
    new.email_status := 'grouped';
    return new;
  end if;
  insert into public.rate_limits as l (bucket, window_start, count) values ('mail:' || new.user_id || '|86400', v_day, 1)
  on conflict (bucket, window_start) do update set count = l.count + 1 returning count into v_count;
  delete from public.rate_limits where bucket = 'mail:' || new.user_id || '|86400' and window_start < v_day - 1;
  if v_count > 25 then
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
