// src/lib/ai/gemini.ts
// ───────────────────────────────────────────────────────────
// Server-only. One place that calls Gemini for text (chat, quiz, exam, plan).
// The main model regularly answers 503 "high demand" for a few seconds, and has a small free quota
// (429). Instead of showing the student an error, retry once, then use the backup model, which has
// its own capacity and quota. Both are pinned: a "-latest" alias once moved to a slow model.
// ───────────────────────────────────────────────────────────
const MAIN = 'gemini-2.5-flash'
const BACKUP = 'gemini-3.1-flash-lite'

const url = (model: string, stream: boolean) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`

// hedgeMs (chat only): if the main model hasn't started answering by then, the backup starts too and
// whichever answers first wins. Under load the main model can take 5–15s to say its first word.
export async function callGemini(
  apiKey: string, body: unknown, opts: { stream?: boolean; signal?: AbortSignal; hedgeMs?: number } = {},
): Promise<Response> {
  const payload = JSON.stringify(body)
  const send = (model: string, signal = opts.signal) => fetch(url(model, Boolean(opts.stream)), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: payload,
    signal,
  })
  const retryable = (s: number) => s === 429 || s === 404 || s >= 500   // 404 = model retired

  if (opts.hedgeMs) return hedged(send, opts.hedgeMs, opts.signal, retryable)

  let res = await send(MAIN)
  if (res.status >= 500) {
    await new Promise((r) => setTimeout(r, 500))
    res = await send(MAIN)
  }
  if (!retryable(res.status)) return res
  const backup = await send(BACKUP).catch(() => null)
  return backup?.ok ? backup : res   // both failed → report the main model's reason
}

async function hedged(
  send: (model: string, signal: AbortSignal) => Promise<Response>, waitMs: number,
  outer: AbortSignal | undefined, retryable: (s: number) => boolean,
): Promise<Response> {
  const run = (model: string) => {
    const ctrl = new AbortController()
    if (outer?.aborted) ctrl.abort()
    outer?.addEventListener('abort', () => ctrl.abort(), { once: true })
    return { ctrl, res: send(model, ctrl.signal).catch(() => null) }
  }
  const good = (r: Response | null): r is Response => r !== null && !retryable(r.status)

  const main = run(MAIN)
  let timer: ReturnType<typeof setTimeout> | undefined
  const early = await Promise.race([main.res, new Promise<'slow'>((r) => { timer = setTimeout(() => r('slow'), waitMs) })])
  clearTimeout(timer)
  if (early !== 'slow' && good(early)) return early
  if (outer?.aborted) throw new Error('aborted')

  // Main is slow, or already failed: start the backup and take the first good answer.
  const backup = run(BACKUP)
  const first = await Promise.race([
    main.res.then((r) => (good(r) ? 'main' : new Promise<never>(() => {}))),
    backup.res.then((r) => (good(r) ? 'backup' : new Promise<never>(() => {}))),
    Promise.all([main.res, backup.res]).then(() => 'both' as const),
  ])
  const [winner, loser] = first === 'backup' ? [backup, main] : [main, backup]
  const res = await winner.res
  if (good(res)) { loser.ctrl.abort(); return res }
  const other = await loser.res
  const failed = good(other) ? other : res ?? other
  if (!failed) throw new Error('Gemini unreachable')
  return failed
}

// All text of a non-streaming answer. Reading only parts[0] can miss half of a JSON answer.
export const geminiText = (data: any): string =>
  (data?.candidates?.[0]?.content?.parts || []).map((p: any) => (p?.thought ? '' : p?.text || '')).join('')
