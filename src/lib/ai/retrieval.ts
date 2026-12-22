// src/lib/ai/retrieval.ts
// ───────────────────────────────────────────────────────────
// RAG retrieval. Given a course + the student's question, returns
// the most relevant chunks from uploaded course materials so the
// tutor can answer FROM the real documents — AND the source documents
// they came from, so the UI can SHOW the student where the answer is
// grounded (something a generic chatbot can never do).
// Best-effort: any error returns an empty result and the tutor answers
// normally (never blocks).
// ───────────────────────────────────────────────────────────
import { createClient } from '@/lib/supabase/server'
import { embedText } from './embeddings'
import { spreadPick } from './ragQuery'

// Measured on the CSE261 guide with real questions: on-topic ones score 0.67–0.81, off-topic ones
// ("who won the match", "what is a B+ tree") 0.51–0.60. The old 0.35 let everything through, so
// off-topic answers were labelled as coming from the course.
const MIN_SIMILARITY = 0.6
const TOP_K = 6
const MAX_CITATIONS = 4

export interface RagSource {
  title: string
  page: number | null
  url: string | null   // public storage URL of the source doc, for deep-linking the citation
}

export interface RagResult {
  context: string
  sources: RagSource[]
  hasMaterials: boolean   // does this course have ANY uploaded materials (vs. this query just not matching)?
}

const EMPTY: RagResult = { context: '', sources: [], hasMaterials: false }

interface ChunkRow {
  content: string
  document_id: string | null
  page: number | null
  similarity: number
}

export async function retrieveCourseContext(
  courseSlug: string | undefined,
  query: string,
): Promise<RagResult> {
  if (!courseSlug || !query?.trim()) return EMPTY
  try {
    const embedding = await embedText(query, 'RETRIEVAL_QUERY')
    const supabase = createClient()
    const { data, error } = await supabase.rpc('match_course_chunks', {
      query_embedding: embedding,
      p_course: courseSlug,
      match_count: TOP_K,
    })
    if (error || !Array.isArray(data)) return EMPTY

    // The course HAS materials if the RPC returned any chunk at all (it orders every chunk by
    // similarity). Zero rows ⇒ the course has nothing uploaded (vs. this query just not matching).
    const hasMaterials = data.length > 0

    const good = (data as ChunkRow[]).filter((d) => (d.similarity ?? 0) >= MIN_SIMILARITY)
    if (good.length === 0) return { context: '', sources: [], hasMaterials }

    const context = good.map((d, i) => `[Course material ${i + 1}]\n${d.content}`).join('\n\n')

    // Resolve the human-readable document titles for the chunks we actually used,
    // so the UI can cite them. RLS still applies here — if the student can't read a
    // document's row, it simply won't be cited (the answer text is unaffected).
    let sources: RagSource[] = []
    const ids = Array.from(new Set(good.map((d) => d.document_id).filter((x): x is string => Boolean(x))))
    if (ids.length) {
      const { data: docs } = await supabase.from('course_documents').select('id, title, file_url').in('id', ids)
      const byId = new Map<string, { title: string; file_url: string | null }>(
        (docs || []).map((d: any) => [d.id, { title: d.title, file_url: d.file_url ?? null }])
      )
      const seen = new Set<string>()
      for (const d of good) {
        const doc = d.document_id ? byId.get(d.document_id) : undefined
        const page = typeof d.page === 'number' ? d.page : null
        const key = `${doc?.title}|${page}`
        // One chip per PAGE (not per document): a course often has a single big PDF.
        if (!doc?.title || seen.has(key) || sources.length >= MAX_CITATIONS) continue
        seen.add(key)
        sources.push({ title: doc.title, page, url: doc.file_url })
      }
    }

    return { context, sources, hasMaterials }
  } catch {
    return EMPTY // RAG is best-effort — never block the tutor.
  }
}

// ───────────────────────────────────────────────────────────
// Whole-course sampling, for exams / quizzes / plans.
// Similarity search answers "which passages match this question". It cannot answer "give me the
// whole course": a fixed query like "key concepts" returns the same 6 passages every time, so
// every mock exam used to be written from the same few pages. This reads across ALL documents.
// RLS applies (document_chunks_read), so a student only samples courses they can open.
// ───────────────────────────────────────────────────────────
interface SampleRow { id: string; document_id: string | null; chunk_index: number | null; page: number | null }

export async function sampleCourse(
  courseSlug: string | undefined,
  opts: { passages: number; run?: number; clip?: number },
): Promise<string[]> {
  if (!courseSlug) return []
  try {
    const supabase = createClient()
    // The API returns at most 1000 rows at a time.
    const all: SampleRow[] = []
    for (let from = 0; from < 5000; from += 1000) {
      const { data: rows } = await supabase
        .from('document_chunks').select('id, document_id, chunk_index, page')
        .eq('course', courseSlug).order('document_id').order('chunk_index').range(from, from + 999)
      all.push(...((rows || []) as SampleRow[]))
      if (!rows || rows.length < 1000) break
    }
    if (!all.length) return []
    // Ids are random; upload order is the closest thing to the order the course is taught in.
    const { data: docs } = await supabase
      .from('course_documents').select('id').eq('course', courseSlug).order('created_at')
    const rank = new Map((docs || []).map((d: any, i: number) => [d.id as string, i]))
    const rankOf = (r: SampleRow) => rank.get(r.document_id || '') ?? Number.MAX_SAFE_INTEGER
    all.sort((a, b) => rankOf(a) - rankOf(b))   // stable: keeps chunk order inside each document

    // `run` consecutive chunks per pick, so a passage isn't cut in the middle of an idea.
    const run = Math.max(1, opts.run ?? 1)
    const picks = spreadPick(all.length, opts.passages).map((i) => {
      const group: SampleRow[] = []
      for (let j = i; j < Math.min(all.length, i + run) && all[j].document_id === all[i].document_id; j++) group.push(all[j])
      return group
    })
    const ids = Array.from(new Set(picks.flat().map((r) => r.id)))
    const { data: texts } = await supabase.from('document_chunks').select('id, content').in('id', ids)
    const byId = new Map((texts || []).map((t: any) => [t.id as string, String(t.content || '')]))
    const used = new Set<string>()
    return picks
      .map((g) => g.filter((r) => !used.has(r.id) && used.add(r.id)).map((r) => byId.get(r.id) || '').filter(Boolean).join('\n'))
      .filter(Boolean)
      .map((t) => (opts.clip ? t.slice(0, opts.clip) : t))
  } catch {
    return []
  }
}

export const asMaterial = (passages: string[]) =>
  passages.map((p, i) => `[Course material ${i + 1}]\n${p}`).join('\n\n')
