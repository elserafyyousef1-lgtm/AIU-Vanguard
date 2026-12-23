// src/lib/avatar.ts — save a new profile photo and return its address.
import { createClient } from '@/lib/supabase/client'

/** The file name is random: with a fixed one, anybody who knew an account's id could open its photo. */
export async function saveAvatar(uid: string, file: File, oldUrl?: string | null): Promise<string> {
  const supabase = createClient()
  const photos = supabase.storage.from('avatars')
  const ext = (file.type.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '')
  const path = `${uid}/avatar-${crypto.randomUUID()}.${ext}`
  const { error } = await photos.upload(path, file, { contentType: file.type })
  if (error) throw error
  const url = photos.getPublicUrl(path).data.publicUrl
  const { error: updErr } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', uid)
  if (updErr) { void photos.remove([path]); throw updErr }
  const old = oldUrl?.split('/avatars/')[1]?.split('?')[0]
  if (old?.startsWith(`${uid}/avatar`)) void photos.remove([old])   // the previous photo, never a gallery picture
  return url
}
