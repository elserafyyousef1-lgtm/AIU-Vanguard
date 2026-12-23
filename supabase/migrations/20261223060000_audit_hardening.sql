-- Fixes for the findings of the full-site audit (2026-12-23). Each block says what was possible before.

-- ── Roles ────────────────────────────────────────────────────────────────────
-- An admin could make somebody "owner", and nobody could take it back.
create or replace function public.protect_roles()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if NEW.role = 'owner' and OLD.role is distinct from 'owner' then
    raise exception 'The owner role cannot be assigned.';
  end if;
  -- The owner's role can NEVER be changed or downgraded
  if OLD.role = 'owner' and NEW.role <> 'owner' then
    raise exception 'The owner role is protected and cannot be changed.';
  end if;
  -- Only an owner or admin may change someone's role
  if NEW.role <> OLD.role then
    if public.current_user_role() not in ('owner', 'admin') then
      raise exception 'You do not have permission to change roles.';
    end if;
    -- Only the owner may grant or revoke admin
    if (NEW.role = 'admin' or OLD.role = 'admin') and public.current_user_role() <> 'owner' then
      raise exception 'Only the owner can manage admin roles.';
    end if;
  end if;
  return NEW;
end $$;

create or replace function public.role_rank(p_role text)
returns int language sql immutable set search_path to 'public' as $$
  select case p_role when 'owner' then 5 when 'admin' then 4 when 'doctor' then 3
                     when 'master' then 2 when 'guider' then 1 else 0 end;
$$;

-- A demoted doctor kept every power on the old courses. From now on lowering a role also removes the
-- course assignments that rank above the new role. (Existing leftovers are the owner's decision.)
create or replace function public.drop_assignments_on_demotion()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.role_rank(NEW.role::text) < public.role_rank(OLD.role::text) then
    delete from public.course_assignments
    where user_id = NEW.id and public.role_rank(role_in_course) > public.role_rank(NEW.role::text);
  end if;
  return NEW;
end $$;
drop trigger if exists on_role_lowered on public.profiles;
create trigger on_role_lowered after update of role on public.profiles
  for each row execute function public.drop_assignments_on_demotion();

-- A master could add a guider row for themself with grading rights.
drop policy if exists ca_master_manage on public.course_assignments;
create policy ca_master_manage on public.course_assignments for all to authenticated
  using ((select public.current_user_role()) = 'master' and role_in_course = 'guider'
         and course in (select public.my_courses_as('master')))
  with check ((select public.current_user_role()) = 'master' and role_in_course = 'guider'
         and course in (select public.my_courses_as('master'))
         and user_id <> (select auth.uid())
         and not (coalesce(capabilities, '{}') && array['grade','exams','publish_results']));

-- A doctor could file a teaching request that was already marked approved.
drop policy if exists tr_doctor_insert on public.teach_requests;
create policy tr_doctor_insert on public.teach_requests for insert to authenticated
  with check ((select auth.uid()) = doctor_id and (select public.current_user_role()) = 'doctor'
              and status = 'pending' and decided_by is null and decided_at is null);

-- ── Sign-up ──────────────────────────────────────────────────────────────────
-- Password sign-up now only accepts what the register form sends (<8 digits>@aiu.edu.eg + the same ID),
-- so nobody can pre-register somebody's Gmail. The owner role is only given while there is no owner.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_student_id text := new.raw_user_meta_data->>'student_id';
  v_role public.user_role := 'student';
begin
  if new.raw_app_meta_data->>'provider' = 'email'
     and (new.email !~ '^[0-9]{8}@aiu\.edu\.eg$' or v_student_id is distinct from split_part(new.email, '@', 1)) then
    raise exception 'Register with your 8-digit student ID.';
  end if;

  if v_student_id = '24100476' and not exists (select 1 from public.profiles where role = 'owner') then
    v_role := 'owner';
  end if;

  insert into public.profiles (id, full_name, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', 'Student'), v_role);

  insert into public.user_private (user_id, student_id)
  values (new.id, v_student_id)
  on conflict (user_id) do update
    set student_id = coalesce(excluded.student_id, user_private.student_id);

  insert into public.notifications (user_id, actor_id, type)
  select new.id, new.id, 'welcome'
  where not exists (select 1 from public.notifications where user_id = new.id and type = 'welcome');
  return new;
end $$;

-- ── Assignments and grades ───────────────────────────────────────────────────
-- "Late" and the hand-in time came from the student's own device. The server decides now.
create or replace function public.submission_rules()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare a public.assignments;
begin
  select * into a from public.assignments where id = coalesce(OLD.assignment_id, NEW.assignment_id);
  if auth.uid() is null or public.has_cap_id(a.course_id, 'grade') then return NEW; end if;

  if TG_OP = 'UPDATE' then
    NEW.assignment_id := OLD.assignment_id;
    NEW.student_id := OLD.student_id;
    if NEW.file_url is not distinct from OLD.file_url and NEW.text_answer is not distinct from OLD.text_answer then
      NEW.attempt := OLD.attempt; NEW.submitted_at := OLD.submitted_at; NEW.is_late := OLD.is_late;
      return NEW;
    end if;
  else
    NEW.attempt := 1;
  end if;

  if a.available_at is not null and now() < a.available_at then
    raise exception 'This assignment is not open yet.' using errcode = 'P0001';
  end if;
  if a.due_at is not null and now() > a.due_at and not coalesce(a.allow_late, false) then
    raise exception 'The deadline has passed.' using errcode = 'P0001';
  end if;
  NEW.submitted_at := now();
  NEW.is_late := a.due_at is not null and now() > a.due_at;
  return NEW;
end $$;
-- Runs after on_submission_resubmit (triggers fire in name order), which counts the attempts.
drop trigger if exists submission_rules on public.submissions;
create trigger submission_rules before insert or update on public.submissions
  for each row execute function public.submission_rules();

-- A master could read (and delete) grade history and private notes without the grading right.
drop policy if exists gh_staff on public.grade_history;
create policy gh_read on public.grade_history for select to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_id and public.has_cap_id(a.course_id, 'grade')));
drop policy if exists subver_staff on public.submission_versions;
drop policy if exists subver_read on public.submission_versions;
create policy subver_read on public.submission_versions for select to authenticated
  using (student_id = (select auth.uid())
         or exists (select 1 from public.assignments a where a.id = assignment_id and public.has_cap_id(a.course_id, 'grade')));
drop policy if exists gp_staff on public.grade_private;
create policy gp_staff on public.grade_private for all to authenticated
  using (exists (select 1 from public.grades g join public.assignments a on a.id = g.assignment_id
                 where g.id = grade_id and public.has_cap_id(a.course_id, 'grade')))
  with check (exists (select 1 from public.grades g join public.assignments a on a.id = g.assignment_id
                 where g.id = grade_id and public.has_cap_id(a.course_id, 'grade')));
revoke insert, update, delete on public.grade_history, public.submission_versions from anon, authenticated;

create or replace function public.archive_grade_change()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if (OLD.score is distinct from NEW.score) or (OLD.feedback is distinct from NEW.feedback) then
    insert into public.grade_history (grade_id, assignment_id, student_id, old_score, new_score, old_feedback, changed_by, changed_at)
    values (OLD.id, OLD.assignment_id, OLD.student_id, OLD.score, NEW.score, OLD.feedback, coalesce(auth.uid(), NEW.graded_by), now());
  end if;
  return NEW;
end $$;

-- ── Files ────────────────────────────────────────────────────────────────────
-- One account could fill the whole storage. 60 files a day is far above normal use.
create or replace function public.upload_quota_ok()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.current_user_role() in ('owner','admin')
      or (select count(*) from storage.objects
          where owner_id = auth.uid()::text and created_at > now() - interval '24 hours') < 60;
$$;
revoke execute on function public.upload_quota_ok() from public, anon;
grant execute on function public.upload_quota_ok() to authenticated;

drop policy if exists avatars_own_upload on storage.objects;
create policy avatars_own_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text
              and (select public.upload_quota_ok()));

drop policy if exists msg_images_own_folder on storage.objects;
create policy msg_images_own_folder on storage.objects for insert to authenticated
  with check (bucket_id = 'post-images' and (storage.foldername(name))[1] = 'messages'
              and (storage.foldername(name))[2] = (select auth.uid())::text and (select public.upload_quota_ok()));
-- Deleting a chat message now also deletes its photo.
drop policy if exists msg_images_own_read on storage.objects;
create policy msg_images_own_read on storage.objects for select to authenticated
  using (bucket_id = 'post-images' and (storage.foldername(name))[1] = 'messages'
         and (storage.foldername(name))[2] = (select auth.uid())::text);
drop policy if exists msg_images_own_delete on storage.objects;
create policy msg_images_own_delete on storage.objects for delete to authenticated
  using (bucket_id = 'post-images' and (storage.foldername(name))[1] = 'messages'
         and (storage.foldername(name))[2] = (select auth.uid())::text);

-- Submissions: only for a published assignment of a course the student is in; read only by its graders.
drop policy if exists sub_files_write on storage.objects;
create policy sub_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'submissions' and (storage.foldername(name))[2] = (select auth.uid())::text
              and exists (select 1 from public.assignments a
                          where a.id::text = (storage.foldername(objects.name))[1]
                            and a.published and public.is_enrolled_in_course(a.course_id))
              and (select public.upload_quota_ok()));
drop policy if exists sub_files_read on storage.objects;
create policy sub_files_read on storage.objects for select to authenticated
  using (bucket_id = 'submissions'
         and ((storage.foldername(name))[2] = (select auth.uid())::text
              or exists (select 1 from public.assignments a
                         where a.id::text = (storage.foldername(objects.name))[1]
                           and public.has_cap_id(a.course_id, 'grade'))));

-- Course files: whoever manages THIS course (any guider could write into, or wipe, every course).
drop policy if exists course_mat_write on storage.objects;
create policy course_mat_write on storage.objects for insert to authenticated
  with check (bucket_id = 'course-materials'
              and exists (select 1 from public.courses c
                          where c.id::text = (storage.foldername(objects.name))[1] and public.has_cap_id(c.id, 'structure')));
drop policy if exists course_mat_delete on storage.objects;
create policy course_mat_delete on storage.objects for delete to authenticated
  using (bucket_id = 'course-materials'
         and exists (select 1 from public.courses c
                     where c.id::text = (storage.foldername(objects.name))[1] and public.has_cap_id(c.id, 'structure')));
drop policy if exists course_mat_read on storage.objects;
create policy course_mat_read on storage.objects for select to authenticated
  using (bucket_id = 'course-materials'
         and exists (select 1 from public.courses c
                     where c.id::text = (storage.foldername(objects.name))[1] and public.has_cap_id(c.id, 'structure')));

-- Masters and course assistants can post, but attaching a photo or PDF to the post always failed.
drop policy if exists post_media_authors on storage.objects;
create policy post_media_authors on storage.objects for insert to authenticated
  with check (bucket_id in ('post-images','post-files') and (storage.foldername(name))[1] = (select auth.uid())::text
              and ((select public.current_user_role()) = 'master'
                   or exists (select 1 from public.course_assignments ca where ca.user_id = (select auth.uid())))
              and (select public.upload_quota_ok()));

-- ── Community ────────────────────────────────────────────────────────────────
-- Posts and comments were readable without signing in.
alter policy posts_read_all on public.posts using ((select auth.uid()) is not null);
alter policy comments_read_all on public.comments using ((select auth.uid()) is not null);
alter policy likes_read_all on public.post_likes using ((select auth.uid()) is not null);
alter policy comment_likes_read_all on public.comment_likes using ((select auth.uid()) is not null);

-- An author could edit a post's course or like count directly. Likes are now counted by the server only.
create or replace function public.update_likes_count()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if TG_OP = 'INSERT' then
    update public.posts set likes_count = likes_count + 1 where id = NEW.post_id;
  elsif TG_OP = 'DELETE' then
    update public.posts set likes_count = greatest(likes_count - 1, 0) where id = OLD.post_id;
  end if;
  return null;
end $$;
revoke insert, update on public.posts from anon, authenticated;
grant insert (user_id, content, course_tag, image_url, file_url, file_urls, video_url), update (content) on public.posts to authenticated;

-- A student could enroll with the course already marked "completed".
revoke insert on public.enrollments from anon, authenticated;
grant insert (user_id, course) on public.enrollments to authenticated;

-- ── Chat ─────────────────────────────────────────────────────────────────────
-- A deleted message stayed readable in the chat list.
create or replace function public.refresh_conversation_preview()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare m public.messages;
begin
  select * into m from public.messages where conversation_id = OLD.conversation_id order by created_at desc limit 1;
  update public.conversations set
    last_message = case when m.id is null then null
                        else left(coalesce(nullif(m.content, ''), case when m.image_url is not null then '📷 Photo' else '' end), 140) end,
    last_sender_id = m.sender_id
  where id = OLD.conversation_id;
  return null;
end $$;
drop trigger if exists on_message_deleted on public.messages;
create trigger on_message_deleted after delete on public.messages
  for each row execute function public.refresh_conversation_preview();

-- ── Notifications ────────────────────────────────────────────────────────────
-- 33 files uploaded in one go gave every student 33 bell entries and pushed grades and messages out of
-- the list. Now an unread "new material" entry of the same course is moved to the top instead.
create or replace function public.notify_new_material()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_course text;
begin
  select c.code into v_course from public.weeks w join public.courses c on c.id = w.course_id where w.id = NEW.week_id;
  if v_course is null then return NEW; end if;

  with who as (
    select e.user_id from public.enrollments e join public.profiles p on p.id = e.user_id
    where e.course = v_course and p.role in ('student','rep')
      and (NEW.created_by is null or e.user_id <> NEW.created_by)
  ), latest as (
    select distinct on (n.user_id) n.id from public.notifications n join who using (user_id)
    where n.type = 'material' and n.meta = v_course and n.read_at is null and n.created_at > now() - interval '6 hours'
    order by n.user_id, n.created_at desc
  ), bumped as (
    update public.notifications n set created_at = now(), actor_id = NEW.created_by
    from latest where n.id = latest.id returning n.user_id
  )
  insert into public.notifications (user_id, actor_id, type, meta)
  select user_id, NEW.created_by, 'material', v_course from who
  where user_id not in (select user_id from bumped);
  return NEW;
end $$;

-- Publishing a course told every student "Someone assigned you to …", again on every re-publish.
create or replace function public.notify_new_course()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_meta text := NEW.code || ': ' || NEW.title;
begin
  if NEW.published and (TG_OP = 'INSERT' or not coalesce(OLD.published, false)) then
    insert into public.notifications (user_id, type, meta)
    select p.id, 'new_course', v_meta from public.profiles p
    where p.role in ('student','rep')
      and not exists (select 1 from public.notifications n where n.user_id = p.id and n.type = 'new_course' and n.meta like NEW.code || ':%');
  end if;
  return NEW;
end $$;
create or replace function public.notify_new_semester()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.notifications (user_id, type, meta)
  select p.id, 'new_semester', NEW.title from public.profiles p where p.role in ('student','rep');
  return NEW;
end $$;

-- A demotion was announced as "promoted you 🎉" with the voice.
create or replace function public.notify_promotion()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if NEW.role is distinct from OLD.role then
    insert into public.notifications (user_id, actor_id, type, meta)
    values (NEW.id, auth.uid(),
            case when public.role_rank(NEW.role::text) > public.role_rank(OLD.role::text) then 'promotion' else 'role_changed' end,
            NEW.role::text);
  end if;
  return NEW;
end $$;

-- A doctor assigned from the People page was never told. (Depth 1 = assigned directly; an approved
-- request inserts from another trigger and already sends its own notice.)
create or replace function public.notify_assignment()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if NEW.role_in_course in ('master','guider') or (NEW.role_in_course = 'doctor' and pg_trigger_depth() = 1) then
    insert into public.notifications (user_id, actor_id, type, meta)
    values (NEW.user_id, coalesce(NEW.assigned_by, auth.uid()), 'course_assigned', NEW.course);
  end if;
  return NEW;
end $$;

-- Like, unlike, like again = one notice, not three.
create or replace function public.notify_post_like()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_owner uuid;
begin
  select user_id into v_owner from public.posts where id = NEW.post_id;
  if v_owner is not null and v_owner <> NEW.user_id
     and not exists (select 1 from public.notifications where type = 'like' and actor_id = NEW.user_id and post_id = NEW.post_id and user_id = v_owner) then
    insert into public.notifications (user_id, actor_id, type, post_id) values (v_owner, NEW.user_id, 'like', NEW.post_id);
  end if;
  return NEW;
end $$;

-- An account enrolled in any course could not be deleted: this notice pointed at the vanished profile.
create or replace function public.notify_enroll_removed()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is distinct from OLD.user_id then
    insert into public.notifications (user_id, actor_id, type, meta)
    select OLD.user_id, auth.uid(), 'enroll_removed', OLD.course
    where exists (select 1 from public.profiles where id = OLD.user_id);
  end if;
  return OLD;
end $$;

-- E-mail the two new types as well (they used to go out as 'course_assigned').
create or replace function public.on_notification_email()
returns trigger language plpgsql security definer
set search_path to 'public', 'private', 'extensions', 'net' as $$
declare v_secret text;
begin
  if new.email_sent_at is not null or new.email_status is not null then return new; end if;
  if new.type not in ('message','post','material','assignment','grade_released','promotion',
                      'teach_approved','teach_rejected','course_assigned','new_course','new_semester') then
    return new;
  end if;
  -- Twenty files uploaded to a course = one e-mail, not twenty.
  if new.type = 'material' and exists (
    select 1 from public.notifications o
    where o.user_id = new.user_id and o.type = 'material' and o.meta is not distinct from new.meta
      and o.email_status in ('queued','sent','no_address','off')
      and o.created_at > now() - interval '3 hours') then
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

-- Trigger functions are not meant to be called directly.
revoke execute on function public.drop_assignments_on_demotion(), public.submission_rules(),
  public.refresh_conversation_preview() from public, anon, authenticated;
