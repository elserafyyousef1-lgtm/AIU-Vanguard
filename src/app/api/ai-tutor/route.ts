// src/app/api/ai-tutor/route.ts
// ═══════════════════════════════════════════════════════════
// SECURE AI PROXY (Claude — paid key; Gemini free tier as the backup)
// The browser talks to THIS route. This route talks to the AI.
// The API key never leaves the server — students never see it.
// ═══════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server'
import { retrieveCourseContext } from '@/lib/ai/retrieval'
import { masteryNote } from '@/lib/ai/mastery'
import { retrievalQuery } from '@/lib/ai/ragQuery'
import { cleanHistory } from '@/lib/ai/history'
import { callGemini, geminiText } from '@/lib/ai/gemini'
import { CUT_MARK } from '@/lib/ai/cut'
import { startClaude } from '@/lib/ai/claude'
import { noticeOutOfCredit } from '@/lib/ai/creditNotice'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const maxDuration = 60

// Rate limiting is enforced in Postgres (public.rate_limit_hit) so the limit is GLOBAL
// across all serverless instances — an in-memory Map would only limit per instance, which
// an attacker rotating instances could bypass. 20 requests / 60s / user.
const RATE_LIMIT = 20
const RATE_WINDOW_SECONDS = 60

export async function POST(req: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return NextResponse.json(
      { error: 'AI service is not configured. Please contact the administrator.' },
      { status: 503 }
    )
  }

  // Require a signed-in user — the AI tutor is not a public endpoint.
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Please sign in to use the AI tutor.' }, { status: 401 })
  }

  // Global (cross-instance) rate limit via Postgres. Fail-open if the limiter itself errors.
  const { data: rlOk } = await supabase.rpc('rate_limit_hit', {
    p_bucket: `ai:${user.id}`, p_max: RATE_LIMIT, p_window: RATE_WINDOW_SECONDS,
  })
  if (rlOk === false) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment and try again.' },
      { status: 429 }
    )
  }

  let body: {
    system?: string
    messages?: { role: string; content: string }[]
    courseSlug?: string
    image?: { mimeType?: string; data?: string }
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request format.' }, { status: 400 })
  }

  const { system, messages, courseSlug, image } = body

  // `system` comes from the browser and is paid for on every call. The site's own prompts are
  // 12–16k characters, so anything over 24k was not written by the tutor panel.
  if (typeof system !== 'string' || system.length > 24_000) {
    return NextResponse.json({ error: 'Invalid request format.' }, { status: 400 })
  }

  const history = cleanHistory(messages)
  if ('error' in history) return NextResponse.json({ error: history.error }, { status: 400 })
  const turns = history.turns

  // Optional attached image (Vision). Validate hard: must be an image mime and within a size
  // cap (~5MB of base64) so a caller can't push a huge blob through the shared key.
  let imagePart: { inlineData: { mimeType: string; data: string } } | null = null
  if (image) {
    const mime = typeof image.mimeType === 'string' ? image.mimeType : ''
    const data = typeof image.data === 'string' ? image.data : ''
    if (!mime.startsWith('image/') || !data || data.length > 7_000_000) {
      return NextResponse.json({ error: 'Invalid or too-large image. Please use an image under 5 MB.' }, { status: 400 })
    }
    imagePart = { inlineData: { mimeType: mime, data } }
  }

  // RAG: ground the answer in uploaded course materials (best-effort, never blocks).
  const [{ context: ragContext, sources, hasMaterials }, mastery] = await Promise.all([
    retrieveCourseContext(courseSlug, retrievalQuery(turns)),
    masteryNote(courseSlug),
  ])
  // Honesty signal: was this answer grounded in the course's own materials, or general knowledge?
  // 'none' = the course has nothing uploaded, so we don't nag the student about it.
  const groundedState = ragContext ? 'grounded' : (hasMaterials ? 'ungrounded' : 'none')
  const extra = (ragContext
    ? `\n\n--- COURSE MATERIALS (authoritative; use as the primary source. If the answer is not in them, rely on your own knowledge and make clear what is certain) ---\n${ragContext}`
    : '') + mastery
  const groundedSystem = (system || '') + extra

  // Sources travel in a header (base64 UTF-8) so they arrive with the response start, separate from
  // the text. The client renders them as "from <document>" chips: proof it used real materials.
  const headers: Record<string, string> = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Grounded': groundedState,
  }
  if (sources.length) headers['X-Sources'] = Buffer.from(JSON.stringify(sources), 'utf8').toString('base64')

  // Main AI: Claude. Any failure before the first word falls through to Gemini below.
  try {
    const { first, rest } = await startClaude({
      system: system || '', context: extra, turns, image: imagePart?.inlineData, signal: req.signal,
    })
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          controller.enqueue(encoder.encode(first))
          for await (const text of rest) controller.enqueue(encoder.encode(text))
          controller.close()
        } catch {
          try { controller.enqueue(encoder.encode(CUT_MARK)); controller.close() } catch { /* the client already left */ }
        }
      },
      cancel() { rest.return(undefined).catch(() => {}) },   // student pressed Stop
    })
    return new Response(stream, { headers })
  } catch (e) {
    if (req.signal.aborted) return new Response(null, { status: 499 })
    console.warn('[ai] claude chat failed, using backup:', (e as Error).message?.slice(0, 200))
    await noticeOutOfCredit(e)
  }

  // Convert our format -> Gemini format (assistant -> model)
  const contents: any[] = turns.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }))
  // Attach the image to the latest user turn so the tutor can "see" and solve it.
  if (imagePart && contents.length) {
    contents[contents.length - 1].parts.push(imagePart)
  }

  const requestBody: any = {
    contents,
    // thinkingBudget:0 — gemini-2.5-flash otherwise spends the token budget on hidden
    // "thinking" and truncates the visible answer (MAX_TOKENS) mid-table. The tutor is
    // explaining grounded material to a fixed structure, so we give the whole budget to output.
    generationConfig: { maxOutputTokens: 4096, temperature: 0.4, thinkingConfig: { thinkingBudget: 0 } },
  }
  if (groundedSystem) {
    requestBody.systemInstruction = { parts: [{ text: groundedSystem }] }
  }

  try {
    const upstream = await callGemini(apiKey, requestBody, { stream: true, signal: req.signal, hedgeMs: 3000 })

    if (!upstream.ok || !upstream.body) {
      const status = upstream.status
      const msg =
        status === 429
          ? 'The AI is busy right now (free limit reached). Please try again in a moment.'
          : 'The AI could not respond right now. Please try again.'
      return NextResponse.json({ error: msg }, { status: 502 })
    }

    // Transform Gemini's SSE stream into a plain-text delta stream the client appends live.
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const reader = upstream.body.getReader()
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let buffer = ''
        let sent = false
        let finished = false   // Gemini can answer 503 half-way through; only finishReason means "complete"
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split('\n')
            buffer = lines.pop() || ''
            for (const line of lines) {
              const s = line.trim()
              if (!s.startsWith('data:')) continue
              const payload = s.slice(5).trim()
              if (!payload || payload === '[DONE]') continue
              try {
                const obj = JSON.parse(payload)
                const text = geminiText(obj)
                if (obj?.candidates?.[0]?.finishReason === 'STOP') finished = true
                if (text) { controller.enqueue(encoder.encode(text)); sent = true }
              } catch { /* a JSON chunk split across reads — the buffer keeps the remainder */ }
            }
          }
          if (!sent && !req.signal.aborted) controller.enqueue(encoder.encode('Sorry, I could not generate a response. Please try rephrasing your question.'))
        } catch {
          if (!sent && !req.signal.aborted) controller.enqueue(encoder.encode('The AI response was interrupted. Please try again.'))
        } finally {
          try {
            if (sent && !finished) controller.enqueue(encoder.encode(CUT_MARK))
            controller.close()
          } catch { /* already cancelled by the client */ }
        }
      },
      cancel() { reader.cancel().catch(() => {}) },   // student pressed Stop mid-answer
    })

    return new Response(stream, { headers })
  } catch {
    return NextResponse.json(
      { error: 'Connection error. Please check your internet and try again.' },
      { status: 500 }
    )
  }
}