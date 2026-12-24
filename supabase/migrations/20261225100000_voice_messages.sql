-- Voice messages in the private chat. The recording lives in a private bucket: only the two people of the
-- conversation can open it, once the message is sent, and only its sender can delete it. Path: {conversation}/{sender}/{random}.{ext}
alter table public.messages
  add column if not exists audio_path text,
  add column if not exists audio_secs smallint,
  add column if not exists audio_wave text;          -- the shape of the voice: 40 hex digits, one for each line
alter table public.messages drop constraint if exists messages_audio_ok;
alter table public.messages add constraint messages_audio_ok check (
  (audio_path is null) = (audio_secs is null)
  and (audio_wave is null or (audio_path is not null and audio_wave ~ '^[0-9a-f]{40}$'))
  and (audio_path is null or (
    image_url is null and audio_secs between 1 and 180
    and audio_path ~ ('^' || conversation_id::text || '/' || sender_id::text || '/[0-9a-f-]{36}\.[a-z0-9]{2,5}$'))));
grant insert (audio_path, audio_secs, audio_wave) on public.messages to authenticated;

create index if not exists messages_audio_path on public.messages (audio_path) where audio_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voice', 'voice', false, 3145728, array['audio/mp4', 'audio/webm', 'audio/ogg'])
on conflict (id) do nothing;

-- Voice messages have their own daily count (100). They must never use up the 60 files a day that a student
-- needs for homework, so the old count now leaves them out.
create or replace function public.voice_quota_ok()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.current_user_role() in ('owner','admin')
      or (select count(*) from storage.objects
          where owner_id = auth.uid()::text and bucket_id = 'voice' and created_at > now() - interval '24 hours') < 100;
$$;
revoke all on function public.voice_quota_ok() from public, anon;
grant execute on function public.voice_quota_ok() to authenticated;
create or replace function public.upload_quota_ok()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.current_user_role() in ('owner','admin')
      or (select count(*) from storage.objects
          where owner_id = auth.uid()::text and bucket_id <> 'voice' and created_at > now() - interval '24 hours') < 60;
$$;

create policy voice_send on storage.objects for insert to authenticated with check (
  bucket_id = 'voice'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and exists (select 1 from public.conversations c
              where c.id::text = (storage.foldername(objects.name))[1]
                and ((c.student_id = (select auth.uid()) and public.can_message(c.staff_id))
                  or (c.staff_id = (select auth.uid()) and public.can_message(c.student_id))))
  and (select public.voice_quota_ok()));
-- The sender, and whoever can read the message it belongs to. A recording that was never sent stays private.
create policy voice_hear on storage.objects for select to authenticated using (
  bucket_id = 'voice'
  and ((storage.foldername(name))[2] = (select auth.uid())::text
       or exists (select 1 from public.messages m where m.audio_path = objects.name)));
create policy voice_delete_own on storage.objects for delete to authenticated using (
  bucket_id = 'voice' and (storage.foldername(name))[2] = (select auth.uid())::text);
