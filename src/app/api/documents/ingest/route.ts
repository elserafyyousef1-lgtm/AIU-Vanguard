// src/app/api/documents/ingest/route.ts
// ───────────────────────────────────────────────────────────
// Staff-only RAG ingestion. Given an uploaded PDF or PowerPoint (course, title,
// fileUrl), it: downloads → extracts text → chunks → embeds →
// stores chunks in `document_chunks` for retrieval by the tutor.
// Safe to call again for the same module: it resumes, or re-indexes if the text changed.
// Auth: the staff member's session (RLS also enforces staff-write).
// ───────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getDocumentProxy } from 'unpdf'
import { extractPptxText } from '@/lib/ai/pptx'
import { extractPptText } from '@/lib/ai/ppt'
import { chunkText } from '@/lib/ai/chunk'
import { extractPdfPages, sanitizeText } from '@/lib/ai/pdfText'
import { embedText, toVectorLiteral } from '@/lib/ai/embeddings'

export const runtime = 'nodejs'
export const maxDuration = 60

// Indexing is RESUMABLE: one request stores as much as it can inside its time budget, and calling
// again with the same module continues from there. So long documents are indexed to the last page
// (a fixed 80-section cap used to drop the end of them silently). This cap is only a safety net.
const MAX_CHUNKS = 800
const STAFF = ['owner', 'admin', 'doctor']

export async function POST(req: NextRequest) {
  const supabase = createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Please sign in.' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!profile || !STAFF.includes(profile.role)) {
    return NextResponse.json({ error: 'Only staff can upload course materials.' }, { status: 403 })
  }

  // Ingestion runs embeddings (cost) — global rate limit per user. A long document takes several
  // requests, so this allows for a few documents being indexed at once.
  const { data: rlOk } = await supabase.rpc('rate_limit_hit', { p_bucket: `ingest:${user.id}`, p_max: 30, p_window: 300 })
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

  // 1) Find this module's document record (re-index / continue), or create it.
  let doc: { id: string } | null = null
  if (moduleId) {
    const { data } = await supabase.from('course_documents')
      .select('id').eq('course', course).eq('module_id', moduleId).eq('file_url', fileUrl)
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    doc = data
    if (!doc) {
      // Early uploads were recorded without their module — adopt that record instead of adding a second copy.
      const { data: old } = await supabase.from('course_documents')
        .select('id').eq('course', course).is('module_id', null).eq('file_url', fileUrl)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (old) {
        await supabase.from('course_documents').update({ module_id: moduleId }).eq('id', old.id)
        doc = old
      }
    }
  }
  if (!doc) {
    const { data, error } = await supabase
      .from('course_documents')
      .insert({ course, title, file_url: fileUrl, module_id: moduleId, uploaded_by: user.id, status: 'processing' })
      .select('id')
      .single()
    if (error || !data) return NextResponse.json({ error: 'Could not create the document record.' }, { status: 500 })
    doc = data
  }
  const docId = doc.id
  const startedAt = Date.now()
  let kept = 0   // sections of the CURRENT text that are stored — decides ready vs failed below

  try {
    // 2) Download + extract text. PDFs go through unpdf; PowerPoints go through
    //    our own slide-text extractors (.pptx/.ppsx = zip of XML, .ppt/.pps = the old binary format).
    const fileRes = await fetch(fileUrl)
    if (!fileRes.ok) throw new Error('Could not download the uploaded file.')
    const bytes = new Uint8Array(await fileRes.arrayBuffer())
    // By content, not by name: people rename .ppt files to .pptx and the other way round.
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
    const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf

    // 3) Chunk — PAGE-AWARE. Each chunk keeps the page it came from so citations can
    //    deep-link to it (#page=N). PDFs go through our own extractor, which also
    //    repairs Arabic that browser-printed PDFs store as reversed/shaped glyphs.
    const selected: { content: string; index: number; page: number | null }[] = []
    if (isZip || isOle) {
      const fullText = sanitizeText(isZip ? extractPptxText(bytes) : extractPptText(bytes))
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
      for (let p = 0; p < pages.length; p++) {
        for (const c of chunkText(pages[p])) selected.push({ content: c.content, index: idx++, page: p + 1 })
      }
    }
    if (selected.length === 0) throw new Error('Document produced no usable text chunks.')

    const truncated = selected.length > MAX_CHUNKS
    if (truncated) selected.length = MAX_CHUNKS

    // 4) What is already stored? A stored section counts only if its text is identical to what we
    //    extract today; anything else (older extraction, duplicates) is stale. Stale rows are
    //    deleted at the very end, so a re-index that stops half-way never loses a working index.
    const want = new Map(selected.map((c) => [c.index, c.content]))
    const have = new Set<number>()
    const stale: string[] = []
    for (let from = 0; ; from += 500) {
      const { data: rows, error } = await supabase.from('document_chunks')
        .select('id, chunk_index, content').eq('document_id', docId).order('id').range(from, from + 499)
      if (error) throw new Error('Could not read the existing index: ' + error.message)
      for (const r of rows || []) {
        if (!have.has(r.chunk_index) && want.get(r.chunk_index) === r.content) have.add(r.chunk_index)
        else stale.push(r.id)
      }
      if (!rows || rows.length < 500) break
    }
    kept = have.size
    const missing = selected.filter((c) => !have.has(c.index))

    // 5) Embed + store in small batches under a hard time budget. Each batch is saved right away,
    //    so a quota limit (429) or the deadline only pauses the job; the next call continues it.
    const CONCURRENCY = 4
    const DEADLINE_MS = 36_000           // a batch may still take ~12s+ after this check; Vercel kills at 60s
    let stop: 'time' | 'quota' | null = null
    let lastEmbedErr = ''

    for (let i = 0; i < missing.length; i += CONCURRENCY) {
      if (Date.now() - startedAt > DEADLINE_MS) { stop = 'time'; break }
      const batch = missing.slice(i, i + CONCURRENCY)
      let embedded: number[][]
      try {
        embedded = await Promise.all(
          batch.map((c) => embedText(c.content, 'RETRIEVAL_DOCUMENT', { timeoutMs: 7000, retries: 1 }))
        )
      } catch (e: any) {
        lastEmbedErr = String(e?.message || e)
        stop = 'quota'
        break
      }
      const { error: insErr } = await supabase.from('document_chunks').insert(batch.map((c, j) => ({
        document_id: docId,
        course,
        content: c.content,
        embedding: toVectorLiteral(embedded[j]),
        chunk_index: c.index,
        page: c.page,
      })))
      if (insErr) throw new Error('Could not store chunks: ' + insErr.message)  // data problem, not quota → fatal
      kept += batch.length
    }

    if (kept === 0) throw new Error(lastEmbedErr || 'Embedding produced no chunks (free-tier quota — retry in a minute).')

    // 6) Finalize. `ready` = the tutor can use it; `error` says honestly when it is not complete yet.
    const done = kept >= selected.length
    if (done) {
      for (let i = 0; i < stale.length; i += 100) {
        await supabase.from('document_chunks').delete().in('id', stale.slice(i, i + 100))
      }
    }
    await supabase
      .from('course_documents')
      .update({
        status: 'ready',
        chunk_count: kept,
        error: !done ? `Indexed ${kept}/${selected.length} sections — press re-index to continue.`
          : truncated ? `Very long document: only the first ${MAX_CHUNKS} sections are indexed.` : null,
      })
      .eq('id', docId)

    return NextResponse.json({ ok: true, documentId: docId, chunksStored: kept, total: selected.length, done, stop, truncated })
  } catch (e: any) {
    // Sections stored so far still work for students, so only call it failed when there are none.
    // (kept is 0 when we failed before reading the index — check the table instead of guessing.)
    const { count } = await supabase.from('document_chunks').select('id', { count: 'exact', head: true }).eq('document_id', docId)
    await supabase
      .from('course_documents')
      .update({ status: (count ?? kept) > 0 ? 'ready' : 'failed', chunk_count: count ?? kept, error: String(e?.message || e).slice(0, 300) })
      .eq('id', docId)
    return NextResponse.json({ error: e?.message || 'Ingestion failed.' }, { status: 500 })
  }
}
