// src/app/api/documents/ingest/route.ts
// ───────────────────────────────────────────────────────────
// Staff-only RAG ingestion. Given an uploaded PDF (course, title,
// fileUrl), it: downloads → extracts text → chunks → embeds →
// stores chunks in `document_chunks` for retrieval by the tutor.
// Auth: the staff member's session (RLS also enforces staff-write).
// ───────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getDocumentProxy } from 'unpdf'
import { extractPptxText } from '@/lib/ai/pptx'
import { chunkText } from '@/lib/ai/chunk'
import { extractPdfPages, sanitizeText } from '@/lib/ai/pdfText'
import { embedText, toVectorLiteral } from '@/lib/ai/embeddings'

export const runtime = 'nodejs'
export const maxDuration = 60

// Cap chunks per request so a huge PDF can't blow the function time budget.
const MAX_CHUNKS = 80
const STAFF = ['owner', 'admin', 'doctor']

export async function POST(req: NextRequest) {
  const supabase = createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Please sign in.' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!profile || !STAFF.includes(profile.role)) {
    return NextResponse.json({ error: 'Only staff can upload course materials.' }, { status: 403 })
  }

  // Ingestion runs embeddings (cost) — global rate limit: 10 per 5 minutes per user.
  const { data: rlOk } = await supabase.rpc('rate_limit_hit', { p_bucket: `ingest:${user.id}`, p_max: 10, p_window: 300 })
  if (rlOk === false) {
    return NextResponse.json({ error: 'Too many uploads. Please wait a few minutes and try again.' }, { status: 429 })
  }

  let body: { course?: string; title?: string; fileUrl?: string; moduleId?: string }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 }) }

  const course = body.course?.trim()
  const title = body.title?.trim()
  const fileUrl = body.fileUrl?.trim()
  const moduleId = body.moduleId?.trim() || null
  if (!course || !title || !fileUrl) {
    return NextResponse.json({ error: 'course, title and fileUrl are required.' }, { status: 400 })
  }

  // SSRF guard: fileUrl is fetched server-side, so it must point ONLY at our Supabase
  // storage (where legit uploads live). Without this a staff-level account could make the
  // server fetch internal/metadata endpoints (e.g. 169.254.169.254). Legit uploads always
  // produce a https://<project>.supabase.co/storage/... URL, so this changes no real flow.
  const SUPABASE_HOST = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').host
  let parsedUrl: URL
  try { parsedUrl = new URL(fileUrl) } catch { return NextResponse.json({ error: 'Invalid fileUrl.' }, { status: 400 }) }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.host !== SUPABASE_HOST || !parsedUrl.pathname.startsWith('/storage/')) {
    return NextResponse.json({ error: 'fileUrl must be an uploaded course-materials file.' }, { status: 400 })
  }

  // 1) Record the document as "processing".
  const { data: doc, error: docErr } = await supabase
    .from('course_documents')
    .insert({ course, title, file_url: fileUrl, module_id: moduleId, uploaded_by: user.id, status: 'processing' })
    .select()
    .single()
  if (docErr || !doc) {
    return NextResponse.json({ error: 'Could not create the document record.' }, { status: 500 })
  }

  try {
    // 2) Download + extract text. PDFs go through unpdf; PowerPoint (.pptx)
    //    goes through our dependency-free slide-text extractor.
    const fileRes = await fetch(fileUrl)
    if (!fileRes.ok) throw new Error('Could not download the uploaded file.')
    const bytes = new Uint8Array(await fileRes.arrayBuffer())
    const isPptx = /\.pptx$/i.test(parsedUrl.pathname)

    // 3) Chunk — PAGE-AWARE. Each chunk keeps the page it came from so citations can
    //    deep-link to it (#page=N). PDFs go through our own extractor, which also
    //    repairs Arabic that browser-printed PDFs store as reversed/shaped glyphs.
    const selected: { content: string; index: number; page: number | null }[] = []
    if (isPptx) {
      const fullText = sanitizeText(extractPptxText(bytes))
      if (!fullText || fullText.trim().length < 30) {
        throw new Error('No text found in the PowerPoint (are the slides mostly images?).')
      }
      for (const c of chunkText(fullText)) selected.push({ content: c.content, index: c.index, page: null })
    } else {
      const pdf = await getDocumentProxy(bytes)
      const pages = await extractPdfPages(pdf)               // one clean string per page, logical order
      if (!pages.join('').trim() || pages.join('').trim().length < 30) {
        throw new Error('No extractable text found (is this a scanned/image-only PDF?).')
      }
      let idx = 0
      for (let p = 0; p < pages.length && selected.length < MAX_CHUNKS; p++) {
        for (const c of chunkText(pages[p])) {
          if (selected.length >= MAX_CHUNKS) break
          selected.push({ content: c.content, index: idx++, page: p + 1 })
        }
      }
    }
    if (selected.length === 0) throw new Error('Document produced no usable text chunks.')

    // 4) Embed + store INCREMENTALLY, in small concurrent batches, under a hard time budget.
    //    Each batch is embedded then inserted right away, so progress is durable: if a batch
    //    hits the free-tier quota (429) or we approach the serverless deadline, we stop and
    //    keep everything already stored instead of losing the whole job. This is what makes a
    //    quota blip survivable — the old all-at-once insert meant a mid-run timeout left the
    //    document stuck at "processing" forever with zero chunks.
    const CONCURRENCY = 4
    const DEADLINE_MS = 50_000           // finalize well before Vercel's 60s hard kill
    const startedAt = Date.now()
    let stored = 0
    let stoppedEarly = false
    let lastEmbedErr = ''

    for (let i = 0; i < selected.length; i += CONCURRENCY) {
      if (Date.now() - startedAt > DEADLINE_MS) { stoppedEarly = true; break }
      const batch = selected.slice(i, i + CONCURRENCY)
      let embedded: number[][]
      try {
        embedded = await Promise.all(
          batch.map((c) => embedText(c.content, 'RETRIEVAL_DOCUMENT', { timeoutMs: 12000, retries: 2 }))
        )
      } catch (e: any) {
        // Embedding this batch failed (usually a free-tier 429). Keep what's already stored
        // and stop — the document stays usable and can be re-indexed for the rest later.
        lastEmbedErr = String(e?.message || e)
        stoppedEarly = true
        break
      }
      const batchRows = batch.map((c, j) => ({
        document_id: doc.id,
        course,
        content: c.content,
        embedding: toVectorLiteral(embedded[j]),
        chunk_index: c.index,
        page: c.page,
      }))
      const { error: insErr } = await supabase.from('document_chunks').insert(batchRows)
      if (insErr) throw new Error('Could not store chunks: ' + insErr.message)  // data problem, not quota → fatal
      stored += batchRows.length
    }

    // 5) Finalize with a TERMINAL status. Zero stored ⇒ genuine failure (retryable, not stuck).
    if (stored === 0) {
      throw new Error(lastEmbedErr || 'Embedding produced no chunks (free-tier quota — retry in a minute).')
    }
    const complete = stored >= selected.length
    await supabase
      .from('course_documents')
      .update({
        status: 'ready',
        chunk_count: stored,
        error: complete ? null : `Indexed ${stored}/${selected.length} sections (quota/time limit — re-upload to finish).`,
      })
      .eq('id', doc.id)

    return NextResponse.json({
      ok: true,
      documentId: doc.id,
      chunksStored: stored,
      partial: !complete,
      stoppedEarly,
      truncated: selected.length >= MAX_CHUNKS,
    })
  } catch (e: any) {
    await supabase
      .from('course_documents')
      .update({ status: 'failed', error: String(e?.message || e).slice(0, 300) })
      .eq('id', doc.id)
    return NextResponse.json({ error: e?.message || 'Ingestion failed.' }, { status: 500 })
  }
}
