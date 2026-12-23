-- "This university account is mine", proven by signing in at Microsoft. An ID that was only typed proves nothing.
-- Nothing shows on the site until the owner saves the app's ID in Settings; then only the owner and admins see it
-- (state 'test'), until the owner opens it for everyone (state 'on').
create table public.university_accounts (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  oid         uuid not null unique,          -- Microsoft's permanent ID of the account; the e-mail can change
  email       text not null,
  verified_at timestamptz not null default now()
);
alter table public.university_accounts enable row level security;
revoke all on public.university_accounts from public, anon, authenticated;
grant select (user_id) on public.university_accounts to authenticated;     -- who is verified, never the e-mail
create policy university_accounts_read on public.university_accounts for select to authenticated using (true);

-- One-time codes that tie a Microsoft sign-in to the person who started it here.
create table private.university_tries (
  nonce      text primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index university_tries_user_idx on private.university_tries (user_id);
alter table private.university_tries enable row level security;

-- The university's Microsoft directory. Public information (login.microsoftonline.com/<domain>/.well-known).
insert into private.config (key, value) values ('ms_tenant_id', '37a02594-22f7-411c-9ab1-5bb5e8a6aaed')
on conflict (key) do update set value = excluded.value;

create or replace function public.my_university()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private' as $$
declare
  v_role   text := coalesce(public.current_user_role()::text, '');
  v_client text := (select value from private.config where key = 'ms_client_id');
  v_state  text := coalesce((select value from private.config where key = 'ms_state'), 'off');
begin
  if auth.uid() is null then return null; end if;
  return jsonb_build_object(
    'open',  v_client is not null and (v_state = 'on' or (v_state = 'test' and v_role in ('owner','admin'))),
    'state', v_state,
    'email', (select a.email from public.university_accounts a where a.user_id = auth.uid()))
    || case when v_role = 'owner' then jsonb_build_object('owner', true, 'client_id', v_client) else '{}'::jsonb end;
end $$;

create or replace function public.start_university()
returns jsonb language plpgsql security definer set search_path to 'public', 'private' as $$
declare v_nonce text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null or not coalesce((public.my_university()->>'open')::boolean, false) then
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

-- Called only by the university-verify function, after it has checked Microsoft's signature.
create or replace function public.finish_university(p_user uuid, p_nonce text, p_oid uuid, p_email text)
returns text language plpgsql security definer set search_path to 'public', 'private' as $$
declare
  v_id text; v_number text := split_part(p_email, '@', 1);
begin
  delete from private.university_tries
   where nonce = p_nonce and user_id = p_user and created_at > now() - interval '15 minutes';
  if not found then return 'expired'; end if;
  if exists (select 1 from public.university_accounts where oid = p_oid and user_id <> p_user) then return 'taken'; end if;

  insert into public.university_accounts (user_id, oid, email) values (p_user, p_oid, left(p_email, 200))
  on conflict (user_id) do update set oid = excluded.oid, email = excluded.email, verified_at = now();

  -- The number in the university e-mail against the typed student ID. Nothing is changed by itself: people decide.
  select student_id into v_id from public.user_private where user_id = p_user;
  if v_number ~ '^\d{8}$' and (v_id <> v_number
     or exists (select 1 from public.user_private where student_id = v_number and user_id <> p_user)) then
    insert into public.notifications (user_id, actor_id, type)
    select p.id, p_user, 'university_mismatch' from public.profiles p
    where p.role in ('owner','admin') and not exists (
      select 1 from public.notifications n where n.user_id = p.id and n.actor_id = p_user
        and n.type = 'university_mismatch' and n.read_at is null);
    return 'linked_other_id';
  end if;
  return 'linked';
exception when unique_violation then return 'taken';
end $$;

create or replace function public.disconnect_university()
returns void language sql security definer set search_path to 'public' as $$
  delete from public.university_accounts where user_id = auth.uid();
$$;

create or replace function public.setup_university(p_client_id text, p_state text)
returns jsonb language plpgsql security definer set search_path to 'public', 'private' as $$
declare v_client text := lower(btrim(coalesce(p_client_id, '')));
begin
  if coalesce(public.current_user_role()::text, '') <> 'owner' then
    raise exception 'Only the owner can change this.' using errcode = '42501';
  end if;
  if p_state is null or p_state not in ('off','test','on') then raise exception 'Unknown state.'; end if;
  if v_client <> '' then
    if v_client !~ '^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$' then raise exception 'This is not an Application ID.'; end if;
    if v_client = (select value from private.config where key = 'ms_tenant_id') then
      raise exception 'This is the Directory ID. Copy the Application (client) ID above it.';
    end if;
    insert into private.config (key, value) values ('ms_client_id', v_client)
    on conflict (key) do update set value = excluded.value;
  elsif p_state <> 'off' and not exists (select 1 from private.config where key = 'ms_client_id') then
    raise exception 'Paste the Application ID first.';
  end if;
  insert into private.config (key, value) values ('ms_state', p_state)
  on conflict (key) do update set value = excluded.value;
  return public.my_university();
end $$;

revoke all on function public.my_university(), public.start_university(), public.disconnect_university(),
  public.setup_university(text, text), public.finish_university(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.my_university(), public.start_university(), public.disconnect_university(),
  public.setup_university(text, text) to authenticated;
grant execute on function public.finish_university(uuid, text, uuid, text) to service_role;
