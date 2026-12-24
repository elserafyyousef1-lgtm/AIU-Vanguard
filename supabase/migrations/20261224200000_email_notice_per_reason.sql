-- The owner heard about e-mail trouble once a day whatever the reason, so on 24 Dec 2026 a small problem in the
-- morning (429, too many at once) hid a different one in the afternoon (ip, refused). Now once a day for each reason.
create or replace function public.notify_email_down(p_reason text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform pg_advisory_xact_lock(hashtext('notify_email_down'));
  insert into public.notifications (user_id, type, meta)
  select p.id, 'email_down', left(p_reason, 40) from public.profiles p
  where p.role = 'owner' and not exists (
    select 1 from public.notifications n
    where n.user_id = p.id and n.type = 'email_down' and n.meta is not distinct from left(p_reason, 40)
      and n.created_at > now() - interval '24 hours');
end $$;
