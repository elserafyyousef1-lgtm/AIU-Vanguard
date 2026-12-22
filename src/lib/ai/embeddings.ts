// src/lib/ai/embeddings.ts
// ───────────────────────────────────────────────────────────
// Server-only. Generates 768-dim embeddings via Google Gemini
// (gemini-embedding-001, outputDimensionality=768) to match the
// `vector(768)` columns used for RAG retrieval.
// The GEMINI_API_KEY never leaves the server.
// ───────────────────────────────────────────────────────────

const MODEL = 'models/gemini-embedding-001'
export const EMBED_DIM = 768
const URL = `https://generativelanguage.googleapis.com/v1beta/${MODEL}:embedContent`

// RETRIEVAL_DOCUMENT for stored chunks, RETRIEVAL_QUERY for the user's question.
export type EmbedTask = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'

// RETRIEVAL (the tutor's live query) must fail fast: if Gemini hangs we answer ungrounded
// rather than stall the chat, and a rate limit should just drop grounding for that one turn.
// INGESTION (indexing an uploaded doc) is the opposite: it is a background job where a
// free-tier 429 is expected, so it waits and retries instead of marking the whole doc failed —
// which is exactly what used to leave uploaded course materials permanently unindexed.
export interface EmbedOpts { timeoutMs?: number; retries?: number }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function embedText(text: string, taskType: EmbedTask, opts: EmbedOpts = {}): Promise<number[]> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('GEMINI_API_KEY is not configured')
  const timeoutMs = opts.timeoutMs ?? 3000
  const retries = Math.max(0, opts.retries ?? 0)

  let lastErr = ''
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res: Response
    try {
      res = await fetch(URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          model: MODEL,
          content: { parts: [{ text: text.slice(0, 8000) }] },
          taskType,
          outputDimensionality: EMBED_DIM,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e: any) {
      lastErr = `Embedding request failed: ${String(e?.message || e).slice(0, 120)}`
      if (attempt < retries) { await sleep(2000 * (attempt + 1)); continue }
      throw new Error(lastErr)
    }

    if (res.ok) {
      const json = await res.json()
      const values: unknown = json?.embedding?.values
      if (!Array.isArray(values) || values.length !== EMBED_DIM) {
        throw new Error(`Embedding returned an unexpected shape (got ${Array.isArray(values) ? values.length : 'none'})`)
      }
      return values as number[]
    }

    const detail = await res.text().catch(() => '')
    lastErr = `Embedding failed (${res.status}): ${detail.slice(0, 200)}`
    // 429 (quota) and 5xx are transient — back off and retry. Everything else is fatal.
    // Keep the backoff short: ingestion runs inside a 60s serverless budget, so a long
    // sleep (the old 5→10→15→20s) could push a single chunk past the function deadline and
    // get the whole job killed mid-run. The ingest route's own time budget is the real guard.
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await sleep(Math.min(8000, 3000 * (attempt + 1)))
      continue
    }
    throw new Error(lastErr)
  }
  throw new Error(lastErr || 'Embedding failed')
}

// Embed a list of texts sequentially (gentle on free-tier rate limits).
export async function embedMany(texts: string[], taskType: EmbedTask, opts?: EmbedOpts): Promise<number[][]> {
  const out: number[][] = []
  for (const t of texts) out.push(await embedText(t, taskType, opts))
  return out
}

// pgvector expects a literal like "[0.1,0.2,...]" — NOT a JS array,
// which supabase-js would serialise as a Postgres array "{...}".
export function toVectorLiteral(embedding: number[]): string {
  return JSON.stringify(embedding)
}
