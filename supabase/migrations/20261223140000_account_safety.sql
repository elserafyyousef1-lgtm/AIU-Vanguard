-- Sign-in, sign-up and forgotten passwords.

-- ── 1) The student-ID login of an account cannot be swapped ─────────────────────────────────────
-- Applies to the sign-in service only: the owner's functions below run as another database user.
create or replace function public.lock_login_address()
returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user = 'supabase_auth_admin' and old.email ~ '^[0-9]{8}@aiu\.edu\.eg$' and new.email is distinct from old.email then
    raise exception 'The student ID login of an account cannot be changed.';
  end if;
  return new;
end $$;
drop trigger if exists lock_login_address on auth.users;
create trigger lock_login_address before update of email on auth.users
  for each row execute function public.lock_login_address();

-- ── 2) A notice in the bell when a Google account is connected or the password changes ───────────
-- Runs inside sign-in itself, so an error here must never stop anybody from signing in.
create or replace function public.security_notice()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_table_name = 'users' then
    insert into public.notifications (user_id, type, meta) values (new.id, 'security', 'password');
  elsif new.provider = 'google' and exists (
      select 1 from auth.users u where u.id = new.user_id and u.created_at < now() - interval '2 minutes') then   -- not on sign-up
    insert into public.notifications (user_id, type, meta)
    values (new.user_id, 'security', 'google:' || coalesce(new.identity_data->>'email', ''));
  end if;
  return null;
exception when others then
  return null;
end $$;
drop trigger if exists on_password_changed on auth.users;
-- Signing up with Google first stores '' and then null as "no password": that is not a change.
create trigger on_password_changed after update of encrypted_password on auth.users
  for each row when (coalesce(new.encrypted_password, '') <> '' and new.encrypted_password is distinct from old.encrypted_password)
  execute function public.security_notice();
drop trigger if exists on_google_connected on auth.identities;
create trigger on_google_connected after insert on auth.identities
  for each row execute function public.security_notice();

-- ── 3) Forgotten password: a link from the owner, used once, valid for 30 minutes ────────────────
-- Only a fingerprint of the link is stored. The rows stay as the record of who did what and when.
create table if not exists private.password_resets (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null,
  issued_by    uuid not null,
  token_hash   text not null unique,
  keep_google  uuid[] not null default '{}',
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '30 minutes',
  used_at      timestamptz,
  cancelled_at timestamptz
);
create table if not exists private.id_changes (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  changed_by uuid not null,
  old_id     text,
  new_id     text,
  created_at timestamptz not null default now()
);
alter table private.password_resets enable row level security;
alter table private.id_changes enable row level security;
revoke all on private.password_resets, private.id_changes from public, anon, authenticated;

-- The owner may help anybody except themself; nobody may do this to the owner.
create or replace function private.owner_may_help(p_user uuid)
returns void language plpgsql stable security definer set search_path to '' as $$
declare v_role text;
begin
  if public.current_user_role()::text is distinct from 'owner' then
    raise exception 'Only the owner can do this.' using errcode = '42501';
  end if;
  select role::text into v_role from public.profiles where id = p_user;
  if v_role is null then raise exception 'This account no longer exists.'; end if;
  if v_role = 'owner' then raise exception 'The owner account is changed in Settings only.'; end if;
end $$;
revoke all on function private.owner_may_help(uuid) from public;

-- What the owner sees before helping somebody.
create or replace function public.account_access(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform private.owner_may_help(p_user);
  return (
    select jsonb_build_object(
      'id_login', u.email ~ '^[0-9]{8}@aiu\.edu\.eg$',
      'has_password', coalesce(u.encrypted_password, '') <> '',
      'created_at', u.created_at,
      'last_sign_in_at', u.last_sign_in_at,
      'university', (select a.email from public.university_accounts a where a.user_id = u.id),
      'google', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.identity_data->>'email', 'since', i.created_at) order by i.created_at)
                          from auth.identities i where i.user_id = u.id and i.provider = 'google'), '[]'::jsonb))
    from auth.users u where u.id = p_user);
end $$;

create or replace function public.start_password_reset(p_user uuid, p_keep_google uuid[] default '{}')
returns text language plpgsql volatile security definer set search_path to '' as $$
declare
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_sid   text := (select student_id from public.user_private where user_id = p_user);
begin
  perform private.owner_may_help(p_user);
  -- The password belongs to the student-ID login. Without an ID it would sit on the Google address, and that
  -- Google could open the account again after being removed.
  if coalesce(v_sid, '') !~ '^[0-9]{8}$' then
    raise exception 'This account has no student ID yet. Add it first, then create the link.';
  end if;
  if exists (select 1 from auth.users where email = v_sid || '@aiu.edu.eg' and id <> p_user) then
    raise exception 'Another account already signs in with this student ID.';
  end if;
  if (select count(*) from private.password_resets where created_at > now() - interval '24 hours') >= 30 then
    raise exception 'That is enough reset links for one day.';
  end if;
  update private.password_resets set cancelled_at = now()
  where user_id = p_user and used_at is null and cancelled_at is null;
  insert into private.password_resets (user_id, issued_by, token_hash, keep_google)
  values (p_user, auth.uid(), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), coalesce(p_keep_google, '{}'));
  return v_token;
end $$;

-- Called from the link, signed out. Everything happens together or not at all, so a failure leaves the link usable.
create or replace function public.finish_password_reset(p_token text, p_password text)
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare
  r private.password_resets;
  v_sid text;
  v_login text;
  v_old text;
  v_contact text;
begin
  if char_length(coalesce(p_password, '')) < 8 then raise exception 'short_password'; end if;
  if octet_length(p_password) > 72 then raise exception 'long_password'; end if;

  select * into r from private.password_resets
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    and used_at is null and cancelled_at is null and expires_at > now()
  for update;
  if r.id is null
     or (select role::text from public.profiles where id = r.issued_by) is distinct from 'owner'
     or coalesce((select role::text from public.profiles where id = r.user_id), 'owner') = 'owner' then
    return jsonb_build_object('result', 'expired');
  end if;

  select student_id, nullif(contact_email, '') into v_sid, v_contact from public.user_private where user_id = r.user_id;
  if coalesce(v_sid, '') !~ '^[0-9]{8}$' then return jsonb_build_object('result', 'expired'); end if;   -- the ID was freed meanwhile
  v_login := v_sid || '@aiu.edu.eg';
  select email into v_old from auth.users where id = r.user_id for update;

  -- A Google page still open somewhere, from before this moment, must lead nowhere.
  delete from auth.flow_state where user_id = r.user_id or linking_target_id = r.user_id;

  -- The new password, on the student-ID login (also for an account that only had a lost Google).
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (r.user_id::text, r.user_id,
          jsonb_build_object('sub', r.user_id::text, 'email', v_login, 'email_verified', false, 'phone_verified', false),
          'email', now(), now(), now())
  on conflict (provider_id, provider) do update
    set identity_data = auth.identities.identity_data || jsonb_build_object('email', v_login), updated_at = now();
  delete from auth.identities where user_id = r.user_id and provider <> 'email' and not (id = any (r.keep_google));
  update auth.users set
    email = v_login,
    encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
    email_confirmed_at = coalesce(email_confirmed_at, now()),
    raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('provider', 'email', 'providers',
      (select jsonb_agg(distinct i.provider) from auth.identities i where i.user_id = r.user_id)),
    confirmation_token = '', recovery_token = '', reauthentication_token = '',
    email_change = '', email_change_token_new = '', email_change_token_current = '', email_change_confirm_status = 0,
    updated_at = now()
  where id = r.user_id;

  -- Whoever else was in the account is out: every session, second factor and forwarding address.
  delete from auth.sessions where user_id = r.user_id;
  delete from auth.mfa_factors where user_id = r.user_id;
  delete from auth.one_time_tokens where user_id = r.user_id;
  update public.user_private set contact_email = null where user_id = r.user_id and contact_email is not null;

  update private.password_resets set used_at = now() where id = r.id;
  return jsonb_build_object('result', 'done', 'user', r.user_id, 'login', v_sid,
    -- Notifications went to the contact address, or else to the Google address that was the login.
    'contact_cleared', v_contact is not null or v_old not ilike '%@aiu.edu.eg');
end $$;

-- An access token lives up to an hour after its session is gone. It must not put a forwarding address back.
create or replace function public.update_my_contact(p_phone text, p_contact_email text)
returns void language plpgsql volatile security definer set search_path to '' as $$
begin
  if not exists (select 1 from auth.sessions where id = (auth.jwt()->>'session_id')::uuid and user_id = auth.uid()) then
    raise exception 'Please sign in again.' using errcode = '42501';
  end if;
  insert into public.user_private (user_id, phone, contact_email)
  values (auth.uid(), nullif(btrim(p_phone), ''), nullif(btrim(p_contact_email), ''))
  on conflict (user_id) do update set phone = excluded.phone, contact_email = excluded.contact_email;
end $$;

-- ── 4) A wrong or taken student ID ───────────────────────────────────────────────────────────────
-- p_id null = free the ID; only for accounts that sign in with Google, which are then asked for it again.
create or replace function public.change_student_id(p_user uuid, p_id text)
returns void language plpgsql volatile security definer set search_path to '' as $$
declare
  v_id text := nullif(btrim(coalesce(p_id, '')), '');
  v_old text;
  v_email text;
begin
  perform private.owner_may_help(p_user);
  if v_id !~ '^[0-9]{8}$' then raise exception 'The student ID must be exactly 8 digits.'; end if;
  select email into v_email from auth.users where id = p_user;
  select student_id into v_old from public.user_private where user_id = p_user;
  if v_id is not distinct from v_old then return; end if;
  if v_id is null and v_email ~ '^[0-9]{8}@aiu\.edu\.eg$' then
    raise exception 'This account signs in with its student ID, so it needs one.';
  end if;
  if exists (select 1 from public.user_private where student_id = v_id and user_id <> p_user)
     or exists (select 1 from auth.users where email = v_id || '@aiu.edu.eg' and id <> p_user) then
    raise exception 'Another account already has this student ID.';
  end if;

  insert into public.user_private (user_id, student_id) values (p_user, v_id)
  on conflict (user_id) do update set student_id = excluded.student_id;
  if v_email ~ '^[0-9]{8}@aiu\.edu\.eg$' then
    update auth.users set email = v_id || '@aiu.edu.eg', updated_at = now(),
      raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('student_id', v_id, 'email', v_id || '@aiu.edu.eg')
    where id = p_user;
    update auth.identities set updated_at = now(),
      identity_data = identity_data || jsonb_build_object('email', v_id || '@aiu.edu.eg', 'student_id', v_id)
    where user_id = p_user and provider = 'email';
  end if;
  insert into private.id_changes (user_id, changed_by, old_id, new_id) values (p_user, auth.uid(), v_old, v_id);
end $$;

revoke all on function public.lock_login_address(), public.security_notice() from public, anon, authenticated;
revoke all on function public.account_access(uuid), public.start_password_reset(uuid, uuid[]), public.change_student_id(uuid, text) from public, anon;
grant execute on function public.account_access(uuid), public.start_password_reset(uuid, uuid[]), public.change_student_id(uuid, text) to authenticated;
revoke all on function public.finish_password_reset(text, text) from public;
grant execute on function public.finish_password_reset(text, text) to anon, authenticated;

-- ── 5) The paid AI: many new accounts together cannot use up the credit ──────────────────────────
-- 60 paid answers a day per person (15 on the first day), 800 a day for the whole site. After that the free AI answers.
create or replace function public.ai_paid_hit()
returns boolean language plpgsql volatile security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_day bigint := floor(extract(epoch from now()) / 86400);
  v_max int;
  v_count int;
begin
  if v_uid is null then return false; end if;
  select case when created_at > now() - interval '24 hours' then 15 else 60 end into v_max from auth.users where id = v_uid;
  if v_max is null then return false; end if;

  insert into public.rate_limits as l (bucket, window_start, count) values ('ai-paid:' || v_uid || '|86400', v_day, 1)
  on conflict (bucket, window_start) do update set count = l.count + 1 returning count into v_count;
  if v_count > v_max then return false; end if;

  insert into public.rate_limits as l (bucket, window_start, count) values ('ai-paid:site|86400', v_day, 1)
  on conflict (bucket, window_start) do update set count = l.count + 1 returning count into v_count;
  delete from public.rate_limits where bucket in ('ai-paid:site|86400', 'ai-paid:' || v_uid || '|86400') and window_start < v_day - 1;
  if v_count = 801 then
    insert into public.notifications (user_id, type, meta) select id, 'security', 'ai_cap' from public.profiles where role = 'owner';
  end if;
  return v_count <= 800;
end $$;
revoke all on function public.ai_paid_hit() from public, anon;
grant execute on function public.ai_paid_hit() to authenticated;

-- ── 6) E-mails: at most 25 a day to one person ───────────────────────────────────────────────────
create or replace function public.on_notification_email()
returns trigger language plpgsql security definer set search_path to 'public', 'private', 'extensions', 'net' as $$
declare v_secret text; v_day bigint := floor(extract(epoch from now()) / 86400); v_count int;
begin
  if new.email_sent_at is not null or new.email_status is not null then return new; end if;
  if new.type not in ('message','post','material','assignment','grade_released','promotion',
                      'teach_approved','teach_rejected','course_assigned','new_course','new_semester','post_pending') then
    return new;
  end if;
  -- Twenty files uploaded to a course = one e-mail, not twenty. The same for posts waiting for approval.
  if (new.type = 'material' and exists (
    select 1 from public.notifications o
    where o.user_id = new.user_id and o.type = 'material' and o.meta is not distinct from new.meta
      and o.email_status in ('queued','sent','no_address','off')
      and o.created_at > now() - interval '3 hours'))
  or (new.type = 'post_pending' and exists (
    select 1 from public.notifications o
    where o.user_id = new.user_id and o.type = 'post_pending'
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
