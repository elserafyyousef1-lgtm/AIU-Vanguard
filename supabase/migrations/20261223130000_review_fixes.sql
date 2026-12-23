-- Fixes from the review of the community and the university account.

-- Pictures sent in private chats live in the same bucket: no staff role may list them. (Applied first, on its own.)
drop policy if exists post_media_own_read on storage.objects;
create policy post_media_own_read on storage.objects for select to authenticated using (
  bucket_id in ('post-images','post-files')
  and ((storage.foldername(name))[1] = (select auth.uid())::text
       or ((select public.current_user_role()) in ('owner','admin') and (storage.foldername(name))[1] <> 'messages')));

-- Is this file of mine part of a post? Exact names only: no wildcards, and never about somebody else's files.
create or replace function public.post_file_in_use(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select split_part(p_name, '/', 1) = auth.uid()::text and exists (
    select 1 from public.posts p, (select '/' || p_bucket || '/' || p_name as tail) t
    where p.user_id = auth.uid() and (
      right(p.image_url, length(t.tail)) = t.tail or right(p.file_url, length(t.tail)) = t.tail
      or exists (select 1 from jsonb_array_elements(coalesce(p.file_urls, '[]'::jsonb)) f where right(f->>'url', length(t.tail)) = t.tail)));
$$;

create or replace function public.post_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid   uuid := auth.uid();
  v_base  text := 'https://yipecojgakuwcnlzwkne.supabase.co/storage/v1/object/public/';
  v_plain text := '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$';             -- a "?" in a name would show a different file
  v_free boolean;
  f jsonb;
begin
  if v_uid is null then return NEW; end if;                      -- maintenance from the server
  if TG_OP = 'UPDATE' and NEW.content is not distinct from OLD.content then return NEW; end if;

  v_free := public.can_publish_in(NEW.course_tag);
  if char_length(NEW.content) > 5000 then raise exception 'This post is too long (5000 characters at most).'; end if;
  -- Edits count too, and so does deleting and posting again: every one of them asks the admins to read.
  if not v_free and not public.rate_limit_hit('post:' || v_uid, 30, 86400) then
    raise exception 'That is a lot of changes for one day. Please try again tomorrow.';
  end if;

  if TG_OP = 'UPDATE' then
    if btrim(NEW.content) = '' and NEW.image_url is null and NEW.video_url is null and jsonb_array_length(coalesce(NEW.file_urls, '[]'::jsonb)) = 0 then
      raise exception 'The post is empty.';
    end if;
    -- Changed words are new words: a student's edit goes back to the admins.
    if v_uid = NEW.user_id and not v_free then
      NEW.status := 'pending'; NEW.reviewed_by := null; NEW.reviewed_at := null; NEW.review_note := null;
    end if;
    NEW.updated_at := now();
    return NEW;
  end if;

  NEW.file_url := null;
  NEW.file_urls := coalesce(NEW.file_urls, '[]'::jsonb);
  if jsonb_typeof(NEW.file_urls) <> 'array' or jsonb_array_length(NEW.file_urls) > 10 then
    raise exception 'A post can have up to 10 files.';
  end if;
  if NEW.image_url is not null and not exists (
    select 1 from storage.objects o where o.bucket_id = 'post-images' and o.name ~ v_plain
      and o.name like v_uid::text || '/%' and NEW.image_url = v_base || 'post-images/' || o.name) then
    raise exception 'The picture was not uploaded correctly. Please add it again.';
  end if;
  for f in select * from jsonb_array_elements(NEW.file_urls) loop
    if jsonb_typeof(f->'name') is distinct from 'string' or char_length(f->>'name') not between 1 and 200 or not exists (
      select 1 from storage.objects o where o.bucket_id = 'post-files' and o.name ~ v_plain
        and o.name like v_uid::text || '/%' and f->>'url' = v_base || 'post-files/' || o.name) then
      raise exception 'A file was not uploaded correctly. Please add it again.';
    end if;
  end loop;
  -- Keep the two things a file has, and nothing else that was sent along.
  NEW.file_urls := (select coalesce(jsonb_agg(jsonb_build_object('name', x->>'name', 'url', x->>'url')), '[]'::jsonb)
                    from jsonb_array_elements(NEW.file_urls) x);
  if NEW.video_url is not null and (char_length(NEW.video_url) > 300
     or NEW.video_url !~* '^https?://((www|m)\.)?(youtube\.com|youtu\.be)/') then
    raise exception 'Please enter a valid YouTube link.';
  end if;
  if btrim(NEW.content) = '' and NEW.image_url is null and NEW.video_url is null and jsonb_array_length(NEW.file_urls) = 0 then
    raise exception 'The post is empty.';
  end if;

  if v_free then
    NEW.status := 'published'; NEW.published_at := now();
  else
    if (select count(*) from public.posts p where p.user_id = v_uid and p.status = 'pending') >= 5 then
      raise exception 'You already have 5 posts waiting for approval. Please wait for them first.';
    end if;
    if (select count(*) from public.posts p where p.user_id = v_uid and p.created_at > now() - interval '24 hours') >= 10 then
      raise exception 'That is a lot of posts for one day. Please try again tomorrow.';
    end if;
    NEW.status := 'pending'; NEW.published_at := null;
  end if;
  NEW.reviewed_by := null; NEW.reviewed_at := null; NEW.review_note := null;
  return NEW;
end $$;

-- An edited post that has to be checked again: the bell says so again, but the e-mail is not sent twice in 3 hours.
create or replace function public.notify_post_resent()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update public.notifications set created_at = now(), read_at = null
  where type = 'post_pending' and post_id = NEW.id and created_at > now() - interval '3 hours';
  delete from public.notifications
  where type = 'post_pending' and post_id = NEW.id and created_at <= now() - interval '3 hours';
  insert into public.notifications (user_id, actor_id, type, post_id)
  select p.id, NEW.user_id, 'post_pending', NEW.id from public.profiles p
  where p.role in ('owner','admin') and not exists (
    select 1 from public.notifications n where n.user_id = p.id and n.type = 'post_pending' and n.post_id = NEW.id);
  return NEW;
end $$;

-- University account: no badge while the number in the e-mail and the student ID on the profile disagree,
-- and the admins are told which number it was.
alter table public.university_accounts add column if not exists matches boolean not null default true;
grant select (matches) on public.university_accounts to authenticated;

create or replace function public.university_ok(p_user uuid, p_email text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select split_part(p_email, '@', 1) !~ '^\d{8}$' or not exists (
    select 1 from public.user_private u
    where (u.user_id = p_user and u.student_id <> split_part(p_email, '@', 1))
       or (u.user_id <> p_user and u.student_id = split_part(p_email, '@', 1)));
$$;
revoke all on function public.university_ok(uuid, text) from public, anon, authenticated;

-- A student ID typed or corrected after connecting: check again.
create or replace function public.university_recheck()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update public.university_accounts a set matches = public.university_ok(a.user_id, a.email) where a.user_id = NEW.user_id;
  return NEW;
end $$;
revoke all on function public.university_recheck() from public, anon, authenticated;
drop trigger if exists on_student_id_university on public.user_private;
create trigger on_student_id_university after insert or update of student_id on public.user_private
  for each row execute function public.university_recheck();

create or replace function public.finish_university(p_user uuid, p_nonce text, p_oid uuid, p_email text)
returns text language plpgsql security definer set search_path to 'public', 'private' as $$
declare
  v_ok boolean := public.university_ok(p_user, p_email);
begin
  delete from private.university_tries
   where nonce = p_nonce and user_id = p_user and created_at > now() - interval '15 minutes';
  if not found then return 'expired'; end if;
  if exists (select 1 from public.university_accounts where oid = p_oid and user_id <> p_user) then return 'taken'; end if;

  insert into public.university_accounts (user_id, oid, email, matches) values (p_user, p_oid, left(p_email, 200), v_ok)
  on conflict (user_id) do update set oid = excluded.oid, email = excluded.email, matches = excluded.matches, verified_at = now();
  if v_ok then return 'linked'; end if;

  delete from public.notifications where type = 'university_mismatch' and actor_id = p_user;
  insert into public.notifications (user_id, actor_id, type, meta)
  select p.id, p_user, 'university_mismatch', split_part(p_email, '@', 1) from public.profiles p where p.role in ('owner','admin');
  return 'linked_other_id';
exception when unique_violation then return 'taken';
end $$;
