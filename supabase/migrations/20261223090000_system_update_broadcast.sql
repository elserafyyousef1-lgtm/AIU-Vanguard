-- "The system has been updated": one notice for every account that exists right now.
-- Run once, after the deploy is live. People who register later never get it (they hear the welcome instead).
insert into public.notifications (user_id, type)
select p.id, 'system_update' from public.profiles p
where not exists (select 1 from public.notifications n
                  where n.user_id = p.id and n.type = 'system_update' and n.created_at > now() - interval '1 day');
