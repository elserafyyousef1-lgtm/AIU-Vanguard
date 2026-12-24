-- "This university e-mail is mine", proven with a code sent to it. This way needs nobody's permission. The Microsoft
-- button (20261223110000) stays ready for the day the university registers the app: the two have their own switch.
alter table public.university_accounts alter column oid drop not null;   -- only Microsoft gives one
create unique index if not exists university_accounts_email_key on public.university_accounts (lower(email));

-- Every code that was asked for, kept for a day: the newest one of a person can be used, the rest only count.
create table if not exists private.university_codes (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  email      text not null,
  code_hash  text not null,                 -- '' = used
  wrong      int  not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists university_codes_user_idx on private.university_codes (user_id, created_at desc);
alter table private.university_codes enable row level security;

create or replace function private.university_open(p_user uuid, p_key text)
returns boolean language sql stable security definer set search_path to 'public', 'private' as $$
  select coalesce((select c.value = 'on' or (c.value = 'test' and p.role in ('owner','admin'))
                   from private.config c, public.profiles p where c.key = p_key and p.id = p_user), false);
$$;
create or replace function private.university_hash(p_user uuid, p_code text)
returns text language sql immutable set search_path to '' as $$
  select encode(sha256(convert_to(p_user::text || ':' || p_code, 'UTF8')), 'hex');
$$;
revoke all on function private.university_open(uuid, text), private.university_hash(uuid, text) from public, anon, authenticated;

create or replace function public.my_university()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private' as $$
declare
  v_me     uuid := auth.uid();
  v_client text := (select value from private.config where key = 'ms_client_id');
  v_ms     boolean := v_client is not null and private.university_open(v_me, 'ms_state');
  v_code   boolean := private.university_open(v_me, 'code_state');
begin
  if v_me is null then return null; end if;
  return jsonb_build_object(
    'open', v_ms or v_code, 'microsoft', v_ms, 'code', v_code,
    'state', coalesce((select value from private.config where key = 'ms_state'), 'off'),
    'email', (select a.email from public.university_accounts a where a.user_id = v_me),
    -- A code is on its way: whoever left to read their mail finds the box for it when they come back.
    'waiting', (select c.email from (select * from private.university_codes where user_id = v_me order by id desc limit 1) c
                where c.code_hash <> '' and c.wrong < 5 and c.created_at > now() - interval '15 minutes'))
    || case when public.current_user_role()::text = 'owner' then jsonb_build_object('owner', true, 'client_id', v_client,
         'code_state', coalesce((select value from private.config where key = 'code_state'), 'off'),
         'announced', exists (select 1 from private.config where key = 'ms_announced')) else '{}'::jsonb end;
end $$;

-- As before, except that it now asks about the Microsoft way only.
create or replace function public.start_university()
returns jsonb language plpgsql security definer set search_path to 'public', 'private' as $$
declare v_nonce text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null or not coalesce((public.my_university()->>'microsoft')::boolean, false) then
    raise exception 'This is not open yet.' using errcode = '42501';
  end if;
  delete from private.university_tries where created_at < now() - interval '15 minutes';
  if (select count(*) from private.university_tries where user_id = auth.uid()) >= 10 then
    raise exception 'Too many tries. Please wait 15 minutes.';
  end if;
  insert into private.university_tries (nonce, user_id) values (v_nonce, auth.uid());
  return jsonb_build_object('nonce', v_nonce,
    'client', (select value from private.config where key = 'ms_client_id'),
    'tenant', (select value from private.config where key = 'ms_tenant_id'));
end $$;

-- Called only by the university-code function, which mails the code. The browser never gets to see it.
create or replace function public.start_university_code(p_user uuid, p_email text)
returns jsonb language plpgsql security definer set search_path to 'public', 'private' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_code  text;
begin
  if not private.university_open(p_user, 'code_state') then return jsonb_build_object('result', 'off'); end if;
  -- No "+": name+anything@ lands in the same mailbox, so one student could confirm many accounts.
  if length(v_email) > 70 or v_email !~ '^[a-z0-9]+([._-][a-z0-9]+)*@aiu\.edu\.eg$' then
    return jsonb_build_object('result', 'not_university');
  end if;
  -- <student ID>@aiu.edu.eg is only how this site signs people in. Such a mailbox does not exist.
  if v_email ~ '^\d+@' then return jsonb_build_object('result', 'number'); end if;
  if exists (select 1 from public.university_accounts where user_id = p_user and lower(email) = v_email) then
    return jsonb_build_object('result', 'linked');
  end if;

  perform pg_advisory_xact_lock(hashtext('university_codes'));   -- the limits below hold for simultaneous requests too
  delete from private.university_codes where created_at < now() - interval '1 day';
  if exists (select 1 from private.university_codes where user_id = p_user and code_hash <> '' and created_at > now() - interval '1 minute') then
    return jsonb_build_object('result', 'wait');
  end if;
  -- Five a day for one person and for one mailbox (nobody can fill a classmate's inbox), 150 for the whole site:
  -- the mail service allows 300 a day, and the notifications need theirs.
  if (select count(*) from private.university_codes where user_id = p_user) >= 5
     or (select count(*) from private.university_codes where email = v_email) >= 5 then
    return jsonb_build_object('result', 'too_many');
  end if;
  if (select count(*) from private.university_codes) >= 150 then return jsonb_build_object('result', 'busy'); end if;

  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into private.university_codes (user_id, email, code_hash) values (p_user, v_email, private.university_hash(p_user, v_code));
  return jsonb_build_object('result', 'sent', 'email', v_email, 'code', v_code);
end $$;

-- The mail service refused it: that code can never arrive, so it does not count and the next one need not wait.
create or replace function public.cancel_university_code(p_user uuid)
returns void language sql security definer set search_path to 'public', 'private' as $$
  delete from private.university_codes where id = (select max(id) from private.university_codes where user_id = p_user);
$$;

create or replace function public.finish_university_code(p_code text)
returns text language plpgsql security definer set search_path to 'public', 'private' as $$
declare
  v_me   uuid := auth.uid();
  -- Whatever the keyboard gives: Arabic digits, spaces.
  v_code text := regexp_replace(translate(coalesce(p_code, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g');
  v      private.university_codes;
begin
  if v_me is null then raise exception 'Please sign in again.' using errcode = '42501'; end if;
  if not private.university_open(v_me, 'code_state') then return 'off'; end if;
  select * into v from private.university_codes where user_id = v_me order by id desc limit 1 for update;
  if not found or v.code_hash = '' or v.wrong >= 5 or v.created_at < now() - interval '15 minutes' then return 'code_expired'; end if;
  if length(v_code) <> 6 then return 'code_wrong'; end if;      -- a slip, not a guess
  if v.code_hash <> private.university_hash(v_me, v_code) then
    update private.university_codes set wrong = wrong + 1 where id = v.id;
    return case when v.wrong >= 4 then 'code_expired' else 'code_wrong' end;
  end if;

  update private.university_codes set code_hash = '' where id = v.id;
  -- One mailbox, one account. Who can read the mailbox now has it: an old, forgotten account must not keep it.
  delete from public.university_accounts where lower(email) = v.email and user_id <> v_me;
  insert into public.university_accounts as a (user_id, email, matches) values (v_me, v.email, public.university_ok(v_me, v.email))
  on conflict (user_id) do update set oid = case when lower(a.email) = excluded.email then a.oid end,
    email = excluded.email, matches = excluded.matches, verified_at = now();
  return 'linked';
end $$;

-- As before, except for the mailbox that was confirmed by code on another account.
create or replace function public.finish_university(p_user uuid, p_nonce text, p_oid uuid, p_email text)
returns text language plpgsql security definer set search_path to 'public', 'private' as $$
declare
  v_ok boolean := public.university_ok(p_user, p_email);
begin
  delete from private.university_tries
   where nonce = p_nonce and user_id = p_user and created_at > now() - interval '15 minutes';
  if not found then return 'expired'; end if;
  if exists (select 1 from public.university_accounts where oid = p_oid and user_id <> p_user) then return 'taken'; end if;
  -- Confirmed by code on another account: the newest proof of the mailbox wins, as in finish_university_code.
  delete from public.university_accounts where lower(email) = lower(p_email) and user_id <> p_user and oid is null;

  insert into public.university_accounts (user_id, oid, email, matches) values (p_user, p_oid, left(p_email, 200), v_ok)
  on conflict (user_id) do update set oid = excluded.oid, email = excluded.email, matches = excluded.matches, verified_at = now();
  if v_ok then return 'linked'; end if;

  delete from public.notifications where type = 'university_mismatch' and actor_id = p_user;
  insert into public.notifications (user_id, actor_id, type, meta)
  select p.id, p_user, 'university_mismatch', split_part(p_email, '@', 1) from public.profiles p where p.role in ('owner','admin');
  return 'linked_other_id';
exception when unique_violation then return 'taken';
end $$;

create or replace function public.setup_university_code(p_state text)
returns jsonb language plpgsql security definer set search_path to 'public', 'private' as $$
begin
  if coalesce(public.current_user_role()::text, '') <> 'owner' then
    raise exception 'Only the owner can change this.' using errcode = '42501';
  end if;
  if p_state is null or p_state not in ('off','test','on') then raise exception 'Unknown state.'; end if;
  insert into private.config (key, value) values ('code_state', p_state)
  on conflict (key) do update set value = excluded.value;
  return public.my_university();
end $$;

-- The update notice goes out once, when the first of the two ways opens to everybody.
drop trigger if exists announce_university on private.config;
create trigger announce_university after insert or update on private.config
  for each row when (new.key in ('ms_state', 'code_state') and new.value = 'on') execute function private.announce_university();

revoke all on function public.start_university_code(uuid, text), public.cancel_university_code(uuid),
  public.finish_university_code(text), public.setup_university_code(text) from public, anon, authenticated;
grant execute on function public.start_university_code(uuid, text), public.cancel_university_code(uuid) to service_role;
grant execute on function public.finish_university_code(text), public.setup_university_code(text) to authenticated;
