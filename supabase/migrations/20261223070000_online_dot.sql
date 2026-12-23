-- The green "online" dot in Messages: signed-in users can see who has the site open right now.
-- A private channel, so visitors without an account cannot join it or list who is online.
drop policy if exists online_users_read on realtime.messages;
create policy online_users_read on realtime.messages for select to authenticated
  using (extension = 'presence' and (select realtime.topic()) = 'online-users');
drop policy if exists online_users_join on realtime.messages;
create policy online_users_join on realtime.messages for insert to authenticated
  with check (extension = 'presence' and (select realtime.topic()) = 'online-users');
