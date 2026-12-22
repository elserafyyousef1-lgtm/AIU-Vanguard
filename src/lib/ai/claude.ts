// src/lib/ai/claude.ts
// ───────────────────────────────────────────────────────────
// Server-only. The paid Claude key is the MAIN AI for chat, quiz, exam and plan. Gemini (free) is
// only the safety net: no key, no credit left, an outage, or a request Claude can't take.
// Every caller must therefore treat a failure here as "use Gemini", never as an error to show.
// ───────────────────────────────────────────────────────────
import Anthropic from '@anthropic-ai/sdk'
import { callGemini, geminiText } from './gemini'
import { noticeOutOfCredit } from './creditNotice'
import { createClient } from '@/lib/supabase/server'

export const TUTOR_MODEL = 'claude-sonnet-5-6'
type Effort = 'low' | 'medium' | 'high'

// Every request below spends real money, so each student has a daily share of the paid AI. After it
// they simply continue on the free backup. (Counted in Postgres, so it holds across all instances.)
const PAID_PER_DAY = 60

async function hasPaidShare(): Promise<boolean> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return false
  const { data } = await supabase.rpc('rate_limit_hit', { p_bucket: `ai-paid:${user.id}`, p_max: PAID_PER_DAY, p_window: 86_400 })
  return data === true   // limiter down → free backup, never unlimited spending
}

const client = (timeout: number) =>
  process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout, maxRetries: 1 }) : null

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const
type ImageType = (typeof IMAGE_TYPES)[number]

// Starts an answer and waits for its first words. Throws if Claude can't answer (→ use Gemini).
// `rest` throws if the answer is cut off, so a half answer is never presented as a whole one.
export async function startClaude(opts: {
  system: string            // the same for every question in a course → cached
  context: string           // passages + student notes, different for every question
  turns: { role: string; content: string }[]
  image?: { mimeType: string; data: string } | null
  effort?: Effort
  signal?: AbortSignal
}): Promise<{ first: string; rest: AsyncGenerator<string> }> {
  const ai = client(20_000)
  if (!ai) throw new Error('no key')
  const { image } = opts
  if (image && !IMAGE_TYPES.includes(image.mimeType as ImageType)) throw new Error('image type')
  if (!(await hasPaidShare())) throw new Error('daily paid share used')

  const messages: Anthropic.MessageParam[] = opts.turns.map((t, i) => ({
    role: t.role === 'assistant' ? 'assistant' : 'user',
    content: image && i === opts.turns.length - 1
      ? [{ type: 'image', source: { type: 'base64', media_type: image.mimeType as ImageType, data: image.data } }, { type: 'text', text: t.content }]
      : t.content,
  }))
  const system: Anthropic.TextBlockParam[] = []
  if (opts.system.trim()) system.push({ type: 'text', text: opts.system, cache_control: { type: 'ephemeral' } })
  if (opts.context.trim()) system.push({ type: 'text', text: opts.context })

  const events = await ai.messages.create({
    model: TUTOR_MODEL, max_tokens: 8000, stream: true, system, messages,
    output_config: { effort: opts.effort ?? 'low' },
  }, { signal: opts.signal })

  async function* text(): AsyncGenerator<string> {
    let stop: string | null = null
    for await (const e of events) {
      if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') yield e.delta.text
      else if (e.type === 'message_delta') stop = e.delta.stop_reason
    }
    if (stop !== 'end_turn') throw new Error(`cut off: ${stop}`)
  }
  const rest = text()
  const head = await rest.next()
  if (head.done) throw new Error('empty answer')
  return { first: head.value, rest }
}

// Gemini's schema dialect (UPPER-CASE types) → standard JSON Schema.
function jsonSchema(s: any): Record<string, unknown> {
  const type = String(s.type).toLowerCase()
  if (type === 'array') return { type, items: jsonSchema(s.items) }
  if (type !== 'object') return { type }
  return {
    type, required: s.required, additionalProperties: false,
    properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, jsonSchema(v)])),
  }
}

// One JSON answer (quiz / exam / plan). Takes the Gemini request so both AIs get the same prompt.
// Returns the raw JSON text, or the HTTP status that explains the failure.
export async function askJson(
  geminiKey: string, body: any, opts: { timeoutMs: number; effort: Effort },
): Promise<{ raw: string; status: number }> {
  const deadline = Date.now() + opts.timeoutMs
  const ai = client(Math.round(opts.timeoutMs * 0.7))   // leaves time for the backup
  if (ai && (await hasPaidShare().catch(() => false))) {
    try {
      const res = await ai.messages.create({
        model: TUTOR_MODEL, max_tokens: 16_000,
        system: body.systemInstruction.parts[0].text,
        messages: [{ role: 'user', content: body.contents[0].parts[0].text }],
        output_config: { effort: opts.effort, format: { type: 'json_schema', schema: jsonSchema(body.generationConfig.responseSchema) } },
      }, { signal: AbortSignal.timeout(Math.round(opts.timeoutMs * 0.7)) })
      const raw = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
      if (res.stop_reason === 'end_turn' && raw) return { raw, status: 200 }
      console.warn('[ai] claude json stopped:', res.stop_reason)
    } catch (e) {
      console.warn('[ai] claude json failed, using backup:', (e as Error).message?.slice(0, 200))
      await noticeOutOfCredit(e)
    }
  }
  const res = await callGemini(geminiKey, body, { signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())) })
  return res.ok ? { raw: geminiText(await res.json()), status: 200 } : { raw: '', status: res.status }
}
