// src/lib/chat.ts — open the one conversation between me and someone else (create it if needed).
// A pair has a single thread whoever started it, so look in both directions first.
import type { SupabaseClient } from '@supabase/supabase-js'

export const CANT_MESSAGE = 'You can’t message this person.'

export async function openConversation(supabase: SupabaseClient, me: string, other: string): Promise<{ id?: string; error?: string }> {
  const find = async () => {
    const { data } = await supabase.from('conversations').select('id')
      .or(`and(student_id.eq.${me},staff_id.eq.${other}),and(student_id.eq.${other},staff_id.eq.${me})`)
      .limit(1).maybeSingle()
    return (data as { id: string } | null)?.id
  }
  const existing = await find()
  if (existing) return { id: existing }
  const { data, error } = await supabase.from('conversations').insert({ student_id: me, staff_id: other }).select('id').single()
  if (data) return { id: (data as { id: string }).id }
  if (error?.code === '23505') return { id: await find() }                       // they opened it at the same moment
  if (error?.code === 'P0001') return { error: error.message }                   // daily limit, said by the database
  return { error: error?.code === '42501' ? CANT_MESSAGE : 'Could not start the conversation.' }
}
