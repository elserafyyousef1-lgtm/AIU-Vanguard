'use client'
// src/app/courses/[slug]/modules/page.tsx
// ───────────────────────────────────────────────────────────
// Canvas-style course modules: weeks → items (lecture/file/video/…).
// Staff (owner/admin or assigned doctor/master/guider) can add weeks,
// upload PDFs and PowerPoints (old and new) — auto-indexed for the AI tutor
// via RAG — and add links.
// Students get read-only access. Functional layout only — visual
// polish is a later phase.
// ───────────────────────────────────────────────────────────
import { useEffect, useState, useCallback } from 'react'
import { useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/useAuth'
import { SiteNav } from '@/components/layout/SiteNav'
import { COURSES } from '@/lib/data/courses'
import { withExtension, MAX_COURSE_FILE_MB, COURSE_FILE_ACCEPT, COURSE_FILE_EXT, courseFileType, courseFilePath, uploadCourseFile, webUrl } from '@/lib/upload'
import toast from 'react-hot-toast'
import {
  Plus, Trash2, FileText, Video, Link as LinkIcon, BookOpen,
  ChevronDown, ChevronRight, Loader2, Upload, GraduationCap, GripVertical, Sparkles, RefreshCw,
} from 'lucide-react'

const ICON: Record<string, any> = {
  lecture: FileText, section: BookOpen, slide: FileText, file: FileText,
  video: Video, lab: BookOpen, quiz: GraduationCap, assignment: GraduationCap,
  page: FileText, link: LinkIcon, discussion: FileText,
}

// What the AI tutor knows about an uploaded file (staff only).
interface AiDoc { module_id: string | null; file_url: string | null; status: string; error: string | null; chunk_count: number | null }
const isIndexable = (url?: string | null) => COURSE_FILE_EXT.test(courseFilePath(url) || '')

export default function CourseModulesPage() {
  const params = useParams()
  const slug = String(params?.slug || '').toUpperCase()
  const supabase = createClient()
  const { isStaff, userId, loading: authLoading } = useAuth()

  const [course, setCourse] = useState<{ id: string; code: string; title: string } | null>(null)
  const [weeks, setWeeks] = useState<any[]>([])
  const [modules, setModules] = useState<any[]>([])
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)     // a lost request is not "no such course" or "no weeks"
  const [busy, setBusy] = useState<{ weekId: string; pct: number | null } | null>(null)   // the upload in progress
  const [canManage, setCanManage] = useState(false)

  const [aiDocs, setAiDocs] = useState<AiDoc[]>([])
  const [indexing, setIndexing] = useState<Record<string, string>>({})   // module id → progress label

  const canIndex = canManage && isStaff      // same roles the indexing route accepts
  const meta = COURSES[slug]

  const load = useCallback(async () => {
    const { data: c, error: cErr } = await supabase.from('courses').select('id, code, title').eq('code', slug).maybeSingle()
    if (!c) { setFailed(!!cErr); setLoading(false); return }
    setCourse(c as any)
    const { data: w, error: wErr } = await supabase.from('weeks').select('*').eq('course_id', (c as any).id).order('order_index')
    let m: any[] = []
    const ids = (w || []).map((x: any) => x.id)
    if (ids.length) {
      const { data: md, error: mErr } = await supabase.from('modules').select('*').in('week_id', ids).order('order_index')
      if (mErr) { setFailed(true); setLoading(false); return }
      m = md || []
    }
    setFailed(!!wErr)
    if (wErr) { setLoading(false); return }
    setWeeks(w || [])
    setModules(m)
    const o: Record<string, boolean> = {}
    ;(w || []).forEach((x: any) => { o[x.id] = true })
    setOpen(o)
    setLoading(false)
  }, [slug])

  useEffect(() => { load() }, [load])

  // Ask the database itself who may edit here, so nobody sees buttons that would be refused.
  useEffect(() => {
    if (!userId) { setCanManage(false); return }
    supabase.rpc('has_cap', { p_course: slug, p_cap: 'structure' }).then(({ data }) => setCanManage(data === true))
  }, [slug, userId])

  const loadAiDocs = useCallback(async () => {
    const { data } = await supabase.from('course_documents')
      .select('module_id, file_url, status, error, chunk_count').eq('course', slug).order('created_at', { ascending: false })
    setAiDocs((data as AiDoc[]) || [])
  }, [slug])
  useEffect(() => { if (canIndex) loadAiDocs() }, [canIndex, loadAiDocs])

  // Index one file for the AI tutor. The server stores as much as it can per request, so keep
  // asking until it says done; when the free AI quota runs out, wait a little and continue.
  const indexModule = async (m: { id: string; title: string; file_url: string }) => {
    if (indexing[m.id]) return
    const label = (t: string) => setIndexing(x => ({ ...x, [m.id]: t }))
    const wait = (sec: number) => new Promise(r => setTimeout(r, sec * 1000))
    label('…')
    let stored = -1, stuck = 0, finalError = ''
    for (let i = 0; i < 40; i++) {
      let r: Response | null = null
      let j: any = null
      try {
        r = await fetch('/api/documents/ingest', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ course: slug, title: m.title, fileUrl: m.file_url, moduleId: m.id }),
        })
        j = await r.json()
      } catch { /* network drop or server timeout → counts as no progress below */ }
      if (j?.ok && j.done) {
        toast.success(`AI indexed ${m.title}: ${j.chunksStored} sections${j.truncated ? ' (file is too long, the end is not included)' : ''}`)
        finalError = ''; stored = j.chunksStored
        break
      }
      const quota = j?.stop === 'quota' || r?.status === 429 || /\((?:429|5\d\d)\)|timeout|aborted/i.test(j?.error || '')
      if (r && !r.ok && !quota && r.status < 502) { finalError = j?.error || 'Indexing failed.'; break }   // a real problem (e.g. scanned PDF)
      if (j?.ok && j.chunksStored > stored) { stored = j.chunksStored; stuck = 0; label(`${j.chunksStored}/${j.total}`) }
      else stuck++
      finalError = 'The AI quota is used up for now. What was indexed is saved — press the button later to continue.'
      if (stuck >= 3) break
      if (quota || !j) await wait(quota ? 20 : 5)
    }
    if (finalError) toast.error(`${m.title}: ${finalError}`, { duration: 8000 })
    setIndexing(x => { const c = { ...x }; delete c[m.id]; return c })
    loadAiDocs()
  }

  const addWeek = async () => {
    if (!course) return
    const title = prompt('Week title (e.g. "Week 1: Introduction"):')
    if (!title?.trim()) return
    const { error } = await supabase.from('weeks').insert({ course_id: course.id, title: title.trim(), order_index: weeks.length })
    if (error) return toast.error('Could not add the week (check your permissions).')
    toast.success('Week added.'); load()
  }

  // Files live in storage, not in the table: remove the ones no other item still points to.
  const dropFiles = async (urls: (string | null)[]) => {
    const mine = [...new Set(urls)].filter((u): u is string => !!u && !!courseFilePath(u))
    if (!mine.length) return
    const { data, error } = await supabase.from('modules').select('file_url').in('file_url', mine)
    if (error) return
    const used = new Set((data || []).map((m: any) => m.file_url))
    const paths = mine.filter(u => !used.has(u)).map(u => courseFilePath(u)!)
    if (paths.length) await supabase.storage.from('course-materials').remove(paths)
  }

  const delWeek = async (id: string) => {
    if (!confirm('Delete this week, everything inside it and its files? This can’t be undone.')) return
    const urls = modules.filter(m => m.week_id === id).map(m => m.file_url)
    const { data, error } = await supabase.from('weeks').delete().eq('id', id).select('id')
    if (error || !data?.length) return toast.error('Could not delete.')
    await dropFiles(urls); load()
  }

  const delModule = async (m: any) => {
    if (!confirm(courseFilePath(m.file_url) ? 'Delete this item and its file? This can’t be undone.' : 'Delete this item?')) return
    const { data, error } = await supabase.from('modules').delete().eq('id', m.id).select('id')
    if (error || !data?.length) return toast.error('Could not delete.')
    await dropFiles([m.file_url]); load()
  }

  const uploadFile = async (weekId: string, file: File | null) => {
    if (!file || !course || busy) return
    const contentType = courseFileType(file)
    if (!contentType) return toast.error('Upload a PDF or a PowerPoint (.ppt, .pptx, .pps or .ppsx).')
    if (file.size > MAX_COURSE_FILE_MB * 1024 * 1024) {
      return toast.error(`This file is ${Math.ceil(file.size / 1024 / 1024)} MB and the limit is ${MAX_COURSE_FILE_MB} MB. Compress it or split it in two.`, { duration: 8000 })
    }
    setBusy({ weekId, pct: null })
    const safe = withExtension(file.name, contentType).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120)
    const path = `${course.id}/${Date.now()}-${safe}`
    try {
      await uploadCourseFile(supabase, path, file, contentType, pct => setBusy({ weekId, pct }))
      const { data: pub } = supabase.storage.from('course-materials').getPublicUrl(path)
      const count = modules.filter(m => m.week_id === weekId).length
      const title = file.name.replace(COURSE_FILE_EXT, '')
      const { data: mod, error } = await supabase.from('modules')
        .insert({ week_id: weekId, title, type: 'file', file_url: pub.publicUrl, order_index: count, created_by: userId })
        .select().single()
      if (error) {
        await supabase.storage.from('course-materials').remove([path])   // no item points to it: don't leave it behind
        throw error
      }
      if (canIndex) {
        toast.success('Uploaded. Indexing for the AI tutor…')
        indexModule({ id: (mod as any).id, title, file_url: pub.publicUrl })   // runs in the background
      } else {
        toast.success('Uploaded. A doctor or admin needs to index it for the AI tutor.')
      }
      load()
    } catch (e: any) {
      console.error('[modules] upload failed', e)
      toast.error('Upload failed. Check your connection and try again.')
    } finally {
      setBusy(null)
    }
  }

  // null = cancelled or not a web address (already said so)
  const askUrl = (label: string): string | null => {
    const raw = prompt(label)
    if (!raw?.trim()) return null
    const url = webUrl(raw)
    if (!url) toast.error('That is not a web address. Example: https://example.com')
    return url
  }

  const addLink = async (weekId: string) => {
    const title = prompt('Item title:')
    if (!title?.trim()) return
    const url = askUrl('Link URL (https://...):')
    if (!url) return
    const count = modules.filter(m => m.week_id === weekId).length
    const { error } = await supabase.from('modules')
      .insert({ week_id: weekId, title: title.trim(), type: 'link', file_url: url, order_index: count, created_by: userId })
    if (error) return toast.error('Could not add.')
    toast.success('Added.'); load()
  }

  // Generic insert + type-specific helpers (video / quiz / assignment)
  const addModule = async (weekId: string, fields: Record<string, any>) => {
    const count = modules.filter(m => m.week_id === weekId).length
    const { error } = await supabase.from('modules')
      .insert({ week_id: weekId, order_index: count, created_by: userId, ...fields })
    if (error) return toast.error('Could not add (check your permissions).')
    toast.success('Added.'); load()
  }
  const addVideo = async (weekId: string) => {
    const title = prompt('Video title:'); if (!title?.trim()) return
    const url = askUrl('Video URL (YouTube or Vimeo):'); if (!url) return
    addModule(weekId, { title: title.trim(), type: 'video', file_url: url })
  }
  const addQuiz = async (weekId: string) => {
    const title = prompt('Quiz title:'); if (!title?.trim()) return
    const raw = prompt('Quiz link (optional — leave empty to skip):')?.trim()
    const url = webUrl(raw)
    if (raw && !url) { toast.error('That is not a web address, so the quiz was not added. Example: https://example.com'); return }
    addModule(weekId, { title: title.trim(), type: 'quiz', file_url: url })
  }
  const addAssignment = async (weekId: string) => {
    const title = prompt('Assignment title:'); if (!title?.trim()) return
    const body = prompt('Instructions / description (optional):')
    addModule(weekId, { title: title.trim(), type: 'assignment', body: body?.trim() || null })
  }
  const videoEmbedUrl = (url?: string | null): string | null => {
    if (!url) return null
    const yt = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/)
    if (yt) return `https://www.youtube.com/embed/${yt[1]}`
    const vm = url.match(/vimeo\.com\/(\d+)/)
    if (vm) return `https://player.vimeo.com/video/${vm[1]}`
    return null
  }

  // ── Drag & drop reordering (staff only) — native HTML5, persists order_index ──
  const [dragWeek, setDragWeek] = useState<string | null>(null)
  const [dragModule, setDragModule] = useState<{ weekId: string; id: string } | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)

  const reorder = (arr: any[], fromId: string, toId: string) => {
    const from = arr.findIndex(x => x.id === fromId)
    const to = arr.findIndex(x => x.id === toId)
    if (from < 0 || to < 0 || from === to) return null
    const copy = arr.slice()
    const [moved] = copy.splice(from, 1)
    copy.splice(to, 0, moved)
    return copy
  }
  const persistOrder = async (table: 'weeks' | 'modules', ordered: any[]) => {
    await Promise.all(ordered.map((it, i) => supabase.from(table).update({ order_index: i }).eq('id', it.id)))
  }
  const dropWeek = async (targetId: string) => {
    const src = dragWeek; setDragWeek(null); setDragOver(null)
    if (!src || src === targetId) return
    const next = reorder(weeks, src, targetId)
    if (!next) return
    setWeeks(next)                                       // optimistic
    await persistOrder('weeks', next)
  }
  const dropModule = async (weekId: string, targetId: string) => {
    const src = dragModule; setDragModule(null); setDragOver(null)
    if (!src || src.weekId !== weekId || src.id === targetId) return
    const weekMods = modules.filter(m => m.week_id === weekId)
    const next = reorder(weekMods, src.id, targetId)
    if (!next) return
    setModules([...modules.filter(m => m.week_id !== weekId), ...next])   // optimistic
    await persistOrder('modules', next)
  }

  if (loading || authLoading) {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
        <SiteNav />
        <div style={{ display: 'flex', justifyContent: 'center', padding: 80, color: 'var(--t3)' }}><Loader2 className="animate-spin" /></div>
      </div>
    )
  }

  if (failed && !weeks.length) {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}><SiteNav /><main style={{ maxWidth: 760, margin: '0 auto', padding: 40, color: 'var(--t2)' }}>
        Could not load the course content.{' '}
        <button onClick={() => { setLoading(true); load() }} className="btn-link">Try again</button>
      </main></div>
    )
  }
  if (!course) {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
        <SiteNav />
        <main style={{ maxWidth: 760, margin: '0 auto', padding: 40, color: 'var(--t2)' }}>This course isn’t set up yet.</main>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <SiteNav />
      <main style={{ maxWidth: 860, margin: '0 auto', padding: '32px 20px 80px' }}>
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: meta?.color || 'var(--accent-text)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 6 }}>{course.code} · Modules</div>
          <h1 style={{ fontSize: 'clamp(22px,4vw,30px)', fontWeight: 800, color: 'var(--t)' }}>{course.title}</h1>
          <p style={{ color: 'var(--t2)', marginTop: 6, fontSize: 14 }}>
            {canManage
              ? 'Add weeks and upload materials. PDFs and PowerPoints (old and new), up to 50 MB each, are auto-indexed so the AI tutor can answer from them.'
              : 'Course materials, organised by week.'}
          </p>
        </div>

        {canManage && <button onClick={addWeek} className="btn-primary btn-sm"><Plus size={15} /> Add week</button>}

        {weeks.length === 0 ? (
          <div style={{ marginTop: 20, padding: 40, textAlign: 'center', color: 'var(--t3)', border: '1px dashed var(--br)', borderRadius: 14 }}>
            No weeks yet.{canManage ? ' Add the first one above.' : ''}
          </div>
        ) : (
          <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {weeks.map(w => {
              const items = modules.filter(m => m.week_id === w.id)
              const isOpen = open[w.id]
              const toggle = () => setOpen(o => ({ ...o, [w.id]: !o[w.id] }))
              return (
                <div key={w.id}
                  onDragOver={(e) => { if (dragWeek && dragWeek !== w.id) { e.preventDefault(); setDragOver(w.id) } }}
                  onDrop={(e) => { if (dragWeek) { e.preventDefault(); dropWeek(w.id) } }}
                  style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 14, overflow: 'hidden',
                    outline: dragOver === w.id && dragWeek ? '2px solid var(--accent)' : 'none', outlineOffset: -1,
                    opacity: dragWeek === w.id ? 0.5 : 1, transition: 'opacity .15s' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', cursor: 'pointer' }} onClick={toggle}>
                    {canManage && (
                      <span
                        draggable
                        onClick={(e) => e.stopPropagation()}
                        onDragStart={(e) => { setDragWeek(w.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', w.id) }}
                        onDragEnd={() => { setDragWeek(null); setDragOver(null) }}
                        style={{ cursor: 'grab', color: 'var(--t3)', display: 'flex' }}
                        title="Drag to reorder week"
                      ><GripVertical size={15} /></span>
                    )}
                    {/* The button is this part, not the row: a screen reader cannot find Delete inside another button. */}
                    <div role="button" tabIndex={0} aria-expanded={!!isOpen}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, borderRadius: 8 }}>
                      {isOpen ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
                      <span style={{ fontWeight: 700, color: 'var(--t)', flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{w.title}</span>
                      <span style={{ fontSize: 12, color: 'var(--t3)', flexShrink: 0 }}>{items.length} {items.length === 1 ? 'item' : 'items'}</span>
                    </div>
                    {canManage && <button onClick={(e) => { e.stopPropagation(); delWeek(w.id) }} className="icon-btn hover:!text-[#ff7b7b]" style={rowIcon} title="Delete week" aria-label="Delete week"><Trash2 size={15} /></button>}
                  </div>
                  {isOpen && (
                    <div style={{ borderTop: '1px solid var(--br)', padding: '8px 8px 12px' }}>
                      {items.length === 0 && <div style={{ padding: '10px 12px', color: 'var(--t3)', fontSize: 13 }}>No items yet.</div>}
                      {items.map(m => {
                        const Icon = ICON[m.type] || FileText
                        const embed = m.type === 'video' ? videoEmbedUrl(m.file_url) : null
                        const href = webUrl(m.file_url)
                        return (
                          <div key={m.id}>
                          <div
                            onDragOver={(e) => { if (dragModule && dragModule.weekId === w.id && dragModule.id !== m.id) { e.preventDefault(); e.stopPropagation(); setDragOver(m.id) } }}
                            onDrop={(e) => { if (dragModule?.weekId === w.id) { e.preventDefault(); e.stopPropagation(); dropModule(w.id, m.id) } }}
                            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '8px 11px', padding: '10px 12px', borderRadius: 10,
                              opacity: dragModule?.id === m.id ? 0.4 : 1,
                              boxShadow: dragOver === m.id && dragModule ? 'inset 0 2px 0 var(--accent)' : 'none' }}>
                            {canManage && (
                              <span
                                draggable
                                onDragStart={(e) => { setDragModule({ weekId: w.id, id: m.id }); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', m.id) }}
                                onDragEnd={() => { setDragModule(null); setDragOver(null) }}
                                style={{ cursor: 'grab', color: 'var(--t3)', display: 'flex', flexShrink: 0, marginTop: 2 }}
                                title="Drag to reorder"
                              ><GripVertical size={14} /></span>
                            )}
                            <Icon size={16} style={{ color: meta?.color || 'var(--accent)', flexShrink: 0, marginTop: 2 }} />
                            <div style={{ flex: '1 1 140px', minWidth: 0, overflowWrap: 'anywhere' }}>
                              {href && !embed
                                ? <a href={href} target="_blank" rel="noopener noreferrer" style={{ display: 'block', padding: '10px 0', margin: '-10px 0', color: 'var(--t)', textDecoration: 'none', fontSize: 14 }}>{m.title}</a>
                                : <span style={{ color: 'var(--t)', fontSize: 14 }}>{m.title}</span>}
                              {m.body && <p style={{ fontSize: 12.5, color: 'var(--t3)', marginTop: 3, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{m.body}</p>}
                            </div>
                            {/* One group: on a phone it moves under the title together instead of squeezing it */}
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11, flexShrink: 0, marginInlineStart: 'auto' }}>
                              {canIndex && isIndexable(m.file_url) && (
                                <AiStatus doc={aiDocs.find(d => d.module_id === m.id) || aiDocs.find(d => !d.module_id && d.file_url === m.file_url)}
                                  progress={indexing[m.id]} onIndex={() => indexModule(m)} />
                              )}
                              <span style={{ fontSize: 11, color: 'var(--t3)', textTransform: 'uppercase', flexShrink: 0, marginTop: 2 }}>{m.type}</span>
                              {canManage && <button onClick={() => delModule(m)} className="icon-btn hover:!text-[#ff7b7b]" style={rowIcon} title="Delete" aria-label="Delete item"><Trash2 size={14} /></button>}
                            </div>
                          </div>
                          {embed && (
                            <div style={{ padding: '2px 12px 10px 42px' }}>
                              <div style={{ position: 'relative', paddingBottom: '56.25%', height: 0, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--br)' }}>
                                <iframe src={embed} title={m.title} allowFullScreen
                                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none' }} />
                              </div>
                            </div>
                          )}
                          </div>
                        )
                      })}
                      {canManage && (
                        <div style={{ display: 'flex', gap: 8, padding: '8px 12px 4px', flexWrap: 'wrap' }}>
                          <label className="btn-subtle btn-sm" style={{ cursor: busy ? 'wait' : 'pointer', opacity: busy && busy.weekId !== w.id ? 0.55 : 1 }}>
                            {busy?.weekId === w.id ? <><Loader2 size={14} className="animate-spin" /> Uploading{busy?.pct == null ? "…" : ` ${busy.pct}%`}</> : <><Upload size={14} /> Upload PDF / PowerPoint</>}
                            <input type="file" accept={COURSE_FILE_ACCEPT} className="sr-only" disabled={!!busy}
                              onChange={e => { uploadFile(w.id, e.target.files?.[0] || null); e.target.value = '' }} />
                          </label>
                          <button onClick={() => addLink(w.id)} className="btn-subtle btn-sm"><LinkIcon size={14} /> Link</button>
                          <button onClick={() => addVideo(w.id)} className="btn-subtle btn-sm"><Video size={14} /> Video</button>
                          <button onClick={() => addQuiz(w.id)} className="btn-subtle btn-sm"><GraduationCap size={14} /> Quiz</button>
                          <button onClick={() => addAssignment(w.id)} className="btn-subtle btn-sm"><FileText size={14} /> Assignment</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}

// Staff-only: can the AI read this file? + (re-)index button.
function AiStatus({ doc, progress, onIndex }: { doc?: AiDoc; progress?: string; onIndex: () => void }) {
  const n = doc?.chunk_count || 0
  const [text, color, tip] =
    progress ? [`AI ${progress}`, 'var(--t2)', 'Indexing… keep this page open']
    : !doc ? ['AI: not indexed', '#d9a441', 'The AI tutor has not read this file yet']
    : doc.status === 'ready' && !doc.error ? [`AI ✓ ${n}`, '#3fae6a', `The AI tutor can use all of this file (${n} sections)`]
    : doc.status === 'ready' ? ['AI: partly', '#d9a441', doc.error || '']
    : doc.status === 'failed' ? ["AI can't read it", '#ef4444', doc.error || 'Indexing failed']
    : ['AI: not finished', '#d9a441', 'Indexing stopped before it finished — press to continue']
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, fontSize: 11, color }}>
      <span title={tip} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 2 }}><Sparkles size={11} /> {text}</span>
      <button onClick={onIndex} disabled={!!progress} title={doc ? 'Re-index for the AI tutor' : 'Index for the AI tutor'} aria-label={doc ? 'Re-index for the AI tutor' : 'Index for the AI tutor'}
        className="icon-btn" style={{ ...rowIcon, cursor: progress ? 'wait' : 'pointer' }}>
        {progress ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
      </button>
    </span>
  )
}

// The full-size .icon-btn, without making its row taller
const rowIcon: React.CSSProperties = { margin: -8 }
