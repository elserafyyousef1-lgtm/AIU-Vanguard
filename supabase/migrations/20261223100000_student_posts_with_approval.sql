-- Everybody can post in the community. A student's post waits until the owner or an admin approves it.
-- Staff keep posting straight away, by exactly the rule that posts_insert_own already had.

alter table public.posts
  add column if not exists status       text not null default 'published',
  add column if not exists published_at timestamptz,
  add column if not exists reviewed_by  uuid references public.profiles(id) on delete set null,
  add column if not exists reviewed_at  timestamptz,
  add column if not exists review_note  text;
alter table public.posts drop constraint if exists posts_status_check;
alter table public.posts add constraint posts_status_check check (status in ('pending','published','rejected'));
update public.posts set published_at = created_at where published_at is null and status = 'published';
create index if not exists posts_feed_idx on public.posts (status, course_tag, published_at desc);
create index if not exists posts_reviewed_by_idx on public.posts (reviewed_by);

-- Who may publish here without asking (the old posting rule, in one place).
create or replace function public.can_publish_in(p_course text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select case
    when p_course is null then public.current_user_role() in ('owner','admin','doctor','master')
    else public.current_user_role() in ('owner','admin')
      or exists (select 1 from public.course_assignments ca where ca.user_id = auth.uid() and ca.course = p_course)
  end;
$$;
revoke all on function public.can_publish_in(text) from public, anon;
grant execute on function public.can_publish_in(text) to authenticated;

-- The database decides the status, never the browser. It also checks that a post only carries files the
-- author really uploaded: otherwise a link could be dangerous, or the picture could be swapped after approval.
create or replace function public.post_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid  uuid := auth.uid();
  v_base text := 'https://yipecojgakuwcnlzwkne.supabase.co/storage/v1/object/public/';
  v_free boolean;
  f jsonb;
begin
  if v_uid is null then return NEW; end if;                      -- maintenance from the server
  if TG_OP = 'UPDATE' and NEW.content is not distinct from OLD.content then return NEW; end if;

  v_free := public.can_publish_in(NEW.course_tag);
  if char_length(NEW.content) > 5000 then raise exception 'This post is too long (5000 characters at most).'; end if;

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
    select 1 from storage.objects o where o.bucket_id = 'post-images'
      and o.name like v_uid::text || '/%' and NEW.image_url = v_base || 'post-images/' || o.name) then
    raise exception 'The picture was not uploaded correctly. Please add it again.';
  end if;
  for f in select * from jsonb_array_elements(NEW.file_urls) loop
    if char_length(coalesce(f->>'name','')) not between 1 and 200 or not exists (
      select 1 from storage.objects o where o.bucket_id = 'post-files'
        and o.name like v_uid::text || '/%' and f->>'url' = v_base || 'post-files/' || o.name) then
      raise exception 'A file was not uploaded correctly. Please add it again.';
    end if;
  end loop;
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
revoke all on function public.post_guard() from public, anon, authenticated;
drop trigger if exists on_post_guard on public.posts;
create trigger on_post_guard before insert or update of content on public.posts
  for each row execute function public.post_guard();

-- Waiting and refused posts are seen by their author and by the owner/admins only.
drop policy if exists posts_read_all on public.posts;
create policy posts_read_all on public.posts for select using (
  (select auth.uid()) is not null and (
    status = 'published' or user_id = (select auth.uid())
    or (select public.current_user_role()) in ('owner','admin')));

drop policy if exists posts_insert_own on public.posts;
create policy posts_insert_own on public.posts for insert with check (
  (select auth.uid()) = user_id and (
    public.can_publish_in(course_tag)
    or (status = 'pending' and (course_tag is null
        or exists (select 1 from public.courses c where c.code = course_tag and c.published)))));

-- Likes and comments belong to posts people can actually see.
drop policy if exists comments_insert_own on public.comments;
create policy comments_insert_own on public.comments for insert with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.posts p where p.id = post_id and p.status = 'published'));
drop policy if exists likes_manage_own on public.post_likes;
create policy likes_manage_own on public.post_likes for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'published'));

-- News about posts.
create or replace function public.notify_new_post()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if NEW.status = 'pending' then
    insert into public.notifications (user_id, actor_id, type, post_id)
    select p.id, NEW.user_id, 'post_pending', NEW.id from public.profiles p where p.role in ('owner','admin');
  elsif NEW.course_tag is null then
    insert into public.notifications (user_id, actor_id, type, post_id)
    select p.id, NEW.user_id, 'post', NEW.id
    from public.profiles p
    where p.role in ('student','rep') and p.id <> NEW.user_id;
  else
    insert into public.notifications (user_id, actor_id, type, post_id)
    select distinct e.user_id, NEW.user_id, 'post', NEW.id
    from public.enrollments e
    join public.profiles p on p.id = e.user_id
    where e.course = NEW.course_tag
      and p.role in ('student','rep')
      and e.user_id <> NEW.user_id;
  end if;
  return NEW;
end $$;

-- An edited post that has to be checked again: tell the admins again.
create or replace function public.notify_post_resent()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  delete from public.notifications where type = 'post_pending' and post_id = NEW.id;
  insert into public.notifications (user_id, actor_id, type, post_id)
  select p.id, NEW.user_id, 'post_pending', NEW.id from public.profiles p where p.role in ('owner','admin');
  return NEW;
end $$;
revoke all on function public.notify_post_resent() from public, anon, authenticated;
drop trigger if exists on_post_resent on public.posts;
create trigger on_post_resent after update of content on public.posts
  for each row when (NEW.status = 'pending' and NEW.content is distinct from OLD.content)
  execute function public.notify_post_resent();

-- Approve or refuse. p_seen = the words the admin had on screen: if the author changed them in the
-- meantime, nothing is approved and the admin is shown the new version.
create or replace function public.review_post(p_post uuid, p_approve boolean, p_seen text, p_note text default null)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v public.posts%rowtype; v_note text := nullif(btrim(coalesce(p_note,'')), '');
begin
  if coalesce(public.current_user_role()::text, '') not in ('owner','admin') then
    raise exception 'Only the owner and admins can review posts.' using errcode = '42501';
  end if;
  select * into v from public.posts where id = p_post for update;
  if not found then return 'gone'; end if;
  if v.status <> 'pending' then return 'already_' || v.status; end if;
  if v.content is distinct from p_seen then return 'changed'; end if;

  update public.posts set
    status = case when p_approve then 'published' else 'rejected' end,
    published_at = case when p_approve then coalesce(published_at, now()) else published_at end,
    reviewed_by = auth.uid(), reviewed_at = now(),
    review_note = case when p_approve then null else left(v_note, 300) end
  where id = p_post;

  update public.notifications set read_at = now() where type = 'post_pending' and post_id = p_post and read_at is null;
  delete from public.notifications where user_id = v.user_id and post_id = p_post and type in ('post_approved','post_rejected');
  insert into public.notifications (user_id, type, post_id, meta)
  values (v.user_id, case when p_approve then 'post_approved' else 'post_rejected' end, p_post,
          case when p_approve then null else left(v_note, 300) end);

  -- The first time a student's post goes live, tell its readers. In the bell only, and never more than
  -- one unread line per person, so a busy day does not bury everything else.
  if p_approve and v.published_at is null then
    with readers as (
      select p.id from public.profiles p where v.course_tag is null
      union select e.user_id from public.enrollments e where e.course = v.course_tag
      union select ca.user_id from public.course_assignments ca where ca.course = v.course_tag
    ), renewed as (
      update public.notifications n set post_id = p_post, actor_id = v.user_id, created_at = now()
      where n.type = 'student_post' and n.read_at is null and n.user_id in (select id from readers)
        and n.user_id not in (v.user_id, auth.uid())
      returning n.user_id
    )
    insert into public.notifications (user_id, actor_id, type, post_id)
    select r.id, v.user_id, 'student_post', p_post from readers r
    where r.id not in (v.user_id, auth.uid()) and r.id not in (select user_id from renewed);
  end if;
  return case when p_approve then 'published' else 'rejected' end;
end $$;
revoke all on function public.review_post(uuid, boolean, text, text) from public, anon;
grant execute on function public.review_post(uuid, boolean, text, text) to authenticated;

-- What somebody outside the site sees when a post is shared with them. Published posts only, no comments,
-- no list of who liked it, and a student's first name only.
create or replace function public.shared_post(p_id uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'id', p.id, 'content', p.content, 'image_url', p.image_url, 'video_url', p.video_url,
    'files', (select coalesce(jsonb_agg(f->>'name'), '[]'::jsonb) from jsonb_array_elements(coalesce(p.file_urls, '[]'::jsonb)) f),
    'course', p.course_tag, 'published_at', p.published_at,
    'author', case when a.role in ('student') then split_part(btrim(a.full_name), ' ', 1) else a.full_name end,
    'role', a.role,
    'likes', (select count(*) from public.post_likes l where l.post_id = p.id),
    'comments', (select count(*) from public.comments c where c.post_id = p.id))
  from public.posts p join public.profiles a on a.id = p.user_id
  where p.id = p_id and p.status = 'published'
    and (p.course_tag is null or exists (select 1 from public.courses c where c.code = p.course_tag and c.published));
$$;
revoke all on function public.shared_post(uuid) from public;
grant execute on function public.shared_post(uuid) to anon, authenticated;

-- ── Pictures and PDFs of posts ─────────────────────────────────────────────
update storage.buckets set allowed_mime_types = array['application/pdf'] where id = 'post-files';

-- Students share one gigabyte of storage: 15 files and 40 MB a day each is plenty for posts.
create or replace function public.post_upload_ok()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.upload_quota_ok() and (
    public.is_staff_like(auth.uid())
    or (select count(*) < 15 and coalesce(sum((o.metadata->>'size')::bigint), 0) < 40 * 1024 * 1024
        from storage.objects o
        where o.owner_id = auth.uid()::text and o.bucket_id in ('post-images','post-files')
          and o.name like auth.uid()::text || '/%' and o.created_at > now() - interval '24 hours'));
$$;
revoke all on function public.post_upload_ok() from public, anon;
grant execute on function public.post_upload_ok() to authenticated;

-- Is this file part of a post (whoever can or cannot see that post)?
create or replace function public.post_file_in_use(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.posts p
    where (p_bucket = 'post-images' and p.image_url like '%/post-images/' || p_name)
       or (p_bucket = 'post-files' and (p.file_url like '%/post-files/' || p_name
           or exists (select 1 from jsonb_array_elements(coalesce(p.file_urls,'[]'::jsonb)) f where f->>'url' like '%/post-files/' || p_name))));
$$;
revoke all on function public.post_file_in_use(text, text) from public, anon;
grant execute on function public.post_file_in_use(text, text) to authenticated;

drop policy if exists post_media_authors on storage.objects;
create policy post_media_authors on storage.objects for insert to authenticated with check (
  bucket_id in ('post-images','post-files')
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.post_upload_ok()));

-- Deleting needs read access too. Authors may remove their own files once no post uses them: a picture that
-- was approved cannot be exchanged for another one.
drop policy if exists post_media_own_read on storage.objects;
create policy post_media_own_read on storage.objects for select to authenticated using (
  bucket_id in ('post-images','post-files')
  and ((storage.foldername(name))[1] = (select auth.uid())::text
       or (select public.current_user_role()) in ('owner','admin','doctor')));
drop policy if exists post_media_own_delete on storage.objects;
create policy post_media_own_delete on storage.objects for delete to authenticated using (
  bucket_id in ('post-images','post-files')
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and not public.post_file_in_use(bucket_id, name));

-- ── E-mail: the owner and admins hear that a post is waiting (one mail, not one per post) ──
create or replace function public.on_notification_email()
returns trigger language plpgsql security definer set search_path to 'public', 'private', 'extensions', 'net' as $$
declare v_secret text;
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
