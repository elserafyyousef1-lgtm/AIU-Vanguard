// src/lib/ai/creditNotice.ts
// ───────────────────────────────────────────────────────────
// Server-only. The paid AI credit ran out → tell the owner (bell + their email) to top up.
// Meanwhile every question is answered by the free backup, and because each question tries the paid
// AI first, it comes back by itself the moment the credit is topped up.
// ───────────────────────────────────────────────────────────
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@/lib/supabase/server'

// An empty balance is NOT a 429: it is a 402, or a 400 that names the credit balance / spend limit.
// (The first version of this notice watched for 429 only, so it could never fire for lack of credit.)
export function isOutOfCredit(e: unknown): boolean {
  if (!(e instanceof Anthropic.APIError)) return false
  return e.status === 402 || (e.status !== 429 && /credit balance|usage limit|spend limit|billing/i.test(e.message))
}

export async function noticeOutOfCredit(e: unknown): Promise<void> {
  if (!isOutOfCredit(e)) return
  try {
    // The database function keeps it to one notice a day and only ever writes to the owner.
    const { error } = await createClient().rpc('notify_ai_credit')
    if (error) console.error('[ai] credit notice failed:', error.message)
  } catch (err) { console.error('[ai] credit notice failed:', (err as Error).message) }
}
