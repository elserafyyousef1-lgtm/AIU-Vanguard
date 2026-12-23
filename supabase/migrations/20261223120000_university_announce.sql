-- The first time the owner opens "University account" to everybody, the update notice goes out again: that is the
-- moment it has something new to say. Once only, and nobody who still has the notice unread gets a second one.
create or replace function private.announce_university()
returns trigger language plpgsql security definer set search_path to 'public', 'private' as $$
begin
  insert into private.config (key, value) values ('ms_announced', now()::text) on conflict (key) do nothing;
  if found then
    insert into public.notifications (user_id, type)
    select p.id, 'system_update' from public.profiles p
    where not exists (select 1 from public.notifications n
                      where n.user_id = p.id and n.type = 'system_update' and n.read_at is null);
  end if;
  return null;
end $$;
revoke all on function private.announce_university() from public, anon, authenticated;

drop trigger if exists announce_university on private.config;
create trigger announce_university after insert or update on private.config
  for each row when (new.key = 'ms_state' and new.value = 'on') execute function private.announce_university();
