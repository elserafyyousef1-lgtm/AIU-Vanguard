// src/lib/ai/creditNotice.ts
// ───────────────────────────────────────────────────────────
// Server-only. The paid AI credit ran out → tell the owner (bell + their email) to top up.
// Meanwhile every question is answered by the free backup, and because each question tries the paid
// AI first, it comes back by itself the moment the credit is topped up.
// ───────────────────────────────────────────────────────────
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@/lib/supabase/server'

const EVERY_SECONDS = 24 * 60 * 60   // one reminder a day, however many students are asking

// An empty balance is NOT a 429: it is a 402, or a 400 that names the credit balance / spend limit.
// (The first version of this notice watched for 429 only, so it could never fire for lack of credit.)
export function isOutOfCredit(e: unknown): boolean {
  if (!(e instanceof Anthropic.APIError)) return false
  return e.status === 402 || (e.status !== 429 && /credit balance|usage limit|spend limit|billing/i.test(e.message))
}

export async function noticeOutOfCredit(e: unknown): Promise<void> {
  if (!isOutOfCredit(e)) return
  try {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data: first } = await supabase.rpc('rate_limit_hit', { p_bucket: 'ai-credit-notice', p_max: 1, p_window: EVERY_SECONDS })
    if (first !== true) return
    const { data: owner } = await supabase.from('profiles').select('id').eq('role', 'owner').limit(1).maybeSingle()
    if (!owner) return
    // 'message' is a type the e-mail trigger already sends; meta tells the bell what it is about.
    const { error } = await supabase.from('notifications').insert({ user_id: owner.id, actor_id: user.id, type: 'message', meta: 'ai_credit' })
    if (error) console.error('[ai] credit notice failed:', error.message)
  } catch (err) { console.error('[ai] credit notice failed:', (err as Error).message) }
}
