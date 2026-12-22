'use client'
// src/components/ai/AIPanel.tsx
import { useState, useRef, useEffect, useMemo } from 'react'
import { X, Send, Sparkles, Copy, Check, MessageSquare, Target, FileText, Image as ImageIcon, CalendarDays, GraduationCap, Maximize2, Minimize2, BookOpen, Square, RotateCcw, ArrowDown } from 'lucide-react'
import toast from 'react-hot-toast'
import { createClient } from '@/lib/supabase/client'
import { CUT_MARK } from '@/lib/ai/cut'
import { QuizView } from './QuizView'
import { ExamView, hasSavedExam } from './ExamView'
import { StudyPlanView } from './StudyPlanView'
import { STUDY_ACTIONS } from '@/lib/ai/studyActions'
import { CSE221_AI_PROMPT } from '@/lib/data/cse221'
import { MAT312_AI_PROMPT } from '@/lib/data/mat312'
import { AIE121_AI_PROMPT } from '@/lib/data/aie121'
import { CSE311_AI_PROMPT } from '@/lib/data/cse311'
import { buildSystemPrompt } from '@/lib/data/aiPersona'
import { COURSES } from '@/lib/data/courses'
import type { AIMessage, AISource } from '@/types'
import { RichText } from './RichText'
import { PdfPane, isPdfUrl, pdfHref, type OpenPdf, type PdfDoc } from './PdfPane'
import { useUIStore } from '@/lib/store'
import { toPlainText, copyText } from '@/lib/ai/markdown'

// Decode the base64 (UTF-8) X-Sources header the streaming route sends → citation list.
function decodeSources(header: string | null): AISource[] | undefined {
  if (!header) return undefined
  try {
    const bytes = Uint8Array.from(atob(header), c => c.charCodeAt(0))
    const arr = JSON.parse(new TextDecoder().decode(bytes))
    return Array.isArray(arr) ? arr : undefined
  } catch {
    return undefined
  }
}

interface Props {
  courseSlug: string
  onClose: () => void
  quickChips?: string[]
  currentLecture?: string   // the lecture/sheet the student is viewing, so "explain this" has context
}

const MAX_HISTORY = 20        // turns sent to the model (the student still sees the whole chat)
const CUT_TEXT = 'الإجابة اتقطعت قبل ما تخلص. دوس Try again. / The answer was cut off before the end.'
const MAX_INPUT = 4000        // same limit the server enforces
const SIZE_KEY = 'vanguard-ai-size'
type Mode = 'chat' | 'quiz' | 'exam' | 'plan'

// Study-companion follow-ups shown under the latest answer — turns the tutor from a
// chatbot into an active study partner. Bilingual prompts so the reply matches the student.

// Images are megabytes of base64 and would blow the storage quota, so only their presence is saved.
function saveChat(key: string, messages: AIMessage[]) {
  if (!messages.length) return
  sessionStorage.setItem(key, JSON.stringify(messages.map(({ image, ...m }) => (image ? { ...m, hadImage: true } : m))))
}

export function AIPanel({ courseSlug, onClose, quickChips = [], currentLecture }: Props) {
  // Session storage key — unique per course, cleared when the site is fully closed
  const storageKey = `vanguard-ai-chat-${courseSlug}`

  const [messages, setMessages] = useState<AIMessage[]>(() => {
    // Restore the conversation if the student reopens the panel in the same session
    if (typeof window !== 'undefined') {
      try {
        const saved = sessionStorage.getItem(storageKey)
        if (saved) return JSON.parse(saved) as AIMessage[]
      } catch {
        // ignore corrupted data
      }
    }
    return []
  })
  const [input, setInput] = useState('')
  const [isTyping, setIsTyping] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)  // stays the lock for the WHOLE stream
  const [showChips, setShowChips] = useState(true)
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode>(() => (hasSavedExam(courseSlug) ? 'exam' : 'chat'))  // tutor / MCQ drill / mock exam / study plan
  const [imgData, setImgData] = useState<{ mime: string; b64: string; url: string } | null>(null)  // attached image (Vision)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const pinned = useRef(true)                            // is the student reading at the bottom?
  const [away, setAway] = useState(false)                // …no → offer "jump to latest"
  const abortRef = useRef<AbortController | null>(null)
  const busy = isTyping || isStreaming

  // Panel size (remembered on this device) + the PDF pane
  const [large, setLarge] = useState(() => {
    try { return typeof window !== 'undefined' && localStorage.getItem(SIZE_KEY) === 'large' } catch { return false }
  })
  const [phone, setPhone] = useState(false)
  const [docs, setDocs] = useState<PdfDoc[]>([])
  const [pdfOpen, setPdfOpen] = useState(false)
  const [pdf, setPdf] = useState<OpenPdf | null>(null)
  const [canEmbed, setCanEmbed] = useState(true)
  const [dbTitle, setDbTitle] = useState('')

  // Tabs stay mounted once opened: switching to Chat must not wipe a running exam, quiz or plan.
  const [examClock, setExamClock] = useState('')   // time left, shown on the tab while the student is elsewhere
  const [visited, setVisited] = useState<Mode[]>([mode])
  useEffect(() => { setVisited(v => (v.includes(mode) ? v : [...v, mode])) }, [mode])

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const apply = () => { setPhone(mq.matches); 
      // iPhones and iPads show only the first page of an embedded PDF → open a new tab there.
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      setCanEmbed(!mq.matches && !ios && navigator.pdfViewerEnabled !== false)
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [])

  // The course's name and PDFs (RLS decides what this student may see).
  useEffect(() => {
    let alive = true
    const supabase = createClient()
    supabase.from('course_documents').select('title, file_url').eq('course', courseSlug).order('created_at').then(({ data }) => {
      if (!alive || !data) return
      const seen = new Set<string>()
      setDocs((data as { title: string; file_url: string | null }[])
        .filter(d => isPdfUrl(d.file_url) && !seen.has(d.file_url) && seen.add(d.file_url))
        .map(d => ({ title: d.title, url: d.file_url as string })))
    })
    if (!COURSES[courseSlug]) {
      supabase.from('courses').select('title').eq('code', courseSlug).maybeSingle().then(({ data }) => {
        if (alive && data?.title) setDbTitle(data.title)
      })
    }
    return () => { alive = false }
  }, [courseSlug])

  // Closing the panel stops an answer that is still being written, and keeps what was written so far.
  const latest = useRef(messages)
  latest.current = messages
  useEffect(() => () => {
    abortRef.current?.abort()
    try { saveChat(storageKey, latest.current) } catch { /* storage full */ }
  }, [storageKey])

  const toggleSize = () => setLarge(v => {
    try { localStorage.setItem(SIZE_KEY, v ? 'normal' : 'large') } catch { /* private mode */ }
    return !v
  })
  const togglePdf = () => {
    if (!pdfOpen && !pdf && docs.length === 1) setPdf({ ...docs[0], page: null })
    setPdfOpen(v => !v)
  }

  const courseKnowledge = courseSlug === 'CSE221' ? CSE221_AI_PROMPT
    : courseSlug === 'AIE121' ? AIE121_AI_PROMPT
    : courseSlug === 'MAT312' ? MAT312_AI_PROMPT
    : courseSlug === 'CSE311' ? CSE311_AI_PROMPT
    : `This is a course at Alamein International University. Provide clean step-by-step help with worked examples.`

  const courseInfo = COURSES[courseSlug]
  const courseTitle = courseInfo?.title || dbTitle || undefined
  // First-open example prompts — teach what the tutor can do (worked problems for the arch course).
  const emptyExamples = courseSlug === 'CSE311'
    ? ['حل جدول قسمة 14 ÷ 7 بطريقة الدكتور', 'مثّل 228 في IEEE-754 (single precision)', 'اشرح جدول الـ ALU F2:0 باختصار', 'اسألني سؤال امتحان على المادة']
    : ['اشرحلي أصعب موضوع في المادة دي', 'اعملي كويز قصير من مواد المادة', 'اديني مثال محلول خطوة بخطوة', 'إيه أهم النقط للامتحان؟']
  const systemPrompt = useMemo(() => buildSystemPrompt(courseKnowledge, {
    courseCode: courseInfo?.code || courseSlug,
    courseName: courseTitle,
    instructor: courseInfo?.instructor,
    currentLecture,
  }), [courseKnowledge, courseInfo, courseSlug, courseTitle, currentLecture])

  // Follow the answer only while the student is at the bottom; if they scroll up to re-read, stay put.
  const toBottom = () => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight }
  const onScroll = () => {
    const el = listRef.current
    if (!el) return
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    setAway(!pinned.current)
  }
  useEffect(() => { if (pinned.current) toBottom() }, [messages, isTyping, large, pdfOpen])

  // Persist the conversation for this session (cleared when the site is closed).
  // Strip attached image data URLs — they're large (megabytes of base64) and would blow the
  // sessionStorage quota, which would stop the WHOLE transcript from persisting.
  useEffect(() => {
    if (typeof window === 'undefined' || isStreaming) return   // once per answer, not once per word
    try {
      saveChat(storageKey, messages)
    } catch {
      // storage full or unavailable — fail silently
    }
  }, [messages, storageKey, isStreaming])

  // If there is already a conversation, don't show the starter chips
  useEffect(() => {
    if (messages.length > 0) setShowChips(false)
  }, [])

  // Ask the model for the next answer to `base` (a conversation that ends with a student turn).
  // `old` = the answer being replaced: it comes back if the new one never arrives.
  const answer = async (base: AIMessage[], old: AIMessage[] = []) => {
    const last = base[base.length - 1]
    if (busy || last?.role !== 'user') return
    // Images aren't kept after the panel closes, so a photo question can't be asked again without it.
    if (last.hadImage && !last.image) { toast.error('ارفع الصورة تاني. / Please attach the image again.'); return }
    const img = last.image?.match(/^data:(image\/[^;]+);base64,([\s\S]+)$/)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const live = () => abortRef.current === ctrl      // false after "New" or a newer request
    const push = (m: Partial<AIMessage> & { content: string }) =>
      setMessages(prev => [...prev, { role: 'assistant', timestamp: new Date().toISOString(), ...m }])

    pinned.current = true
    setAway(false)
    setShowChips(false)
    setMessages(base)
    setIsTyping(true)

    let acc = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    let started = false
    let cut = false
    const paint = () => {
      timer = null
      if (!live()) return
      setMessages(prev => {
        const tail = prev[prev.length - 1]
        return tail?.role === 'assistant' ? [...prev.slice(0, -1), { ...tail, content: acc }] : prev
      })
    }

    try {
      // Talk to OUR secure server route (Claude, with Gemini as the backup). The keys stay on the server.
      const res = await fetch('/api/ai-tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          system: systemPrompt,
          messages: base.filter(m => !m.error).slice(-MAX_HISTORY).map(m => ({ role: m.role, content: m.content })),
          courseSlug,
          image: img ? { mimeType: img[1], data: img[2] } : undefined,
        }),
      })

      // Errors come back as JSON (rate limit, config, etc.) BEFORE any stream starts.
      if (!res.ok) {
        const data = await res.json().catch(() => ({} as any))
        if (!live()) return
        push({ error: true, content: data.error || 'Something went wrong. Please try again.' })
        return
      }

      if (res.body) {
        // Streaming. Sources + honesty signal ride in headers, ready before the first word.
        const sources = decodeSources(res.headers.get('X-Sources'))
        const grounded = (res.headers.get('X-Grounded') || undefined) as AIMessage['grounded']
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        for (;;) {
          const { done, value } = await reader.read()
          acc += done ? decoder.decode() : decoder.decode(value, { stream: true })   // final flush: never lose the last Arabic letter
          if (acc.includes(CUT_MARK)) { cut = true; acc = acc.replace(CUT_MARK, '') }
          if (!live()) return
          if (acc && !started) {
            started = true
            setIsTyping(false)
            setIsStreaming(true)
            push({ content: acc, sources, grounded })
          } else if (started && !timer) {
            timer = setTimeout(paint, 60)     // ~16 updates a second reads as live typing without redoing the math on every word
          }
          if (done) break
        }
        if (!started) push({ error: true, content: 'The AI sent an empty answer. Please try again.' })
        else if (cut) push({ error: true, content: CUT_TEXT })
      }
    } catch {
      // Stop pressed → keep what was written. Anything else is a real connection problem.
      if (live() && !ctrl.signal.aborted) push({ error: true, content: started ? CUT_TEXT : 'Connection error. Please try again.' })
    } finally {
      if (timer) clearTimeout(timer)
      if (live()) {
        if (started) setMessages(prev => {
          // The last text, wherever the bubble is now (an error notice may follow it).
          let i = prev.length - 1
          while (i >= 0 && (prev[i].role !== 'assistant' || prev[i].error)) i--
          return i < 0 ? prev : prev.map((m, k) => (k === i ? { ...m, content: acc } : m))
        })
        else if (old.length) setMessages(prev => [...base, ...old, ...prev.slice(base.length)])
        abortRef.current = null
        setIsTyping(false)
        setIsStreaming(false)
      }
    }
  }

  const sendMessage = (text: string) => {
    const clean = text.trim().slice(0, MAX_INPUT)
    if ((!clean && !imgData) || busy) return
    const userMsg: AIMessage = { role: 'user', content: clean, timestamp: new Date().toISOString(), image: imgData?.url }
    setInput('')
    setImgData(null)
    // Snap the auto-grown textarea back to one row (clearing value doesn't fire onInput).
    if (inputRef.current) inputRef.current.style.height = 'auto'
    answer([...messages, userMsg])
  }

  const stop = () => abortRef.current?.abort()

  // Answer the last question again (weak answer, error, or stopped too early).
  const regenerate = () => {
    let i = messages.length - 1
    while (i >= 0 && messages[i].role !== 'user') i--
    if (i >= 0) answer(messages.slice(0, i + 1), messages.slice(i + 1).filter(m => !m.error))
  }

  const newChat = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setIsTyping(false)
    setIsStreaming(false)
    setMessages([])
    setShowChips(true)
    try { sessionStorage.removeItem(storageKey) } catch { /* ignore */ }
  }

  // A cited page opens beside the chat; on phones it opens in a new tab.
  const openSource = (e: React.MouseEvent, s: AISource) => {
    if (!canEmbed || !isPdfUrl(s.url)) return
    e.preventDefault()
    setPdf({ title: s.title, url: s.url, page: s.page })
    setPdfOpen(true)
  }

  // Esc: stop the answer → close the PDF → close the panel (never while in a quiz, exam or plan).
  const escRef = useRef<() => void>(() => {})
  escRef.current = () => {
    if (busy) stop()
    else if (pdfOpen) setPdfOpen(false)
    else if (mode === 'chat' && !input.trim() && !imgData) onClose()
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      if (useUIStore.getState().cmdOpen || useUIStore.getState().settingsOpen) return
      escRef.current()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  // Attach an image the tutor can "see" and solve (Vision). Read as a data URL and keep both
  // the full URL (for preview/display) and the raw base64 (for the API).
  const pickImage = (file: File | null) => {
    if (!file) { setImgData(null); return }
    if (!file.type.startsWith('image/')) { toast.error('الملف ده مش صورة. / Please choose an image.'); return }
    if (file.size > 5 * 1024 * 1024) { toast.error('الصورة أكبر من 5 MB. / Image is over 5 MB.'); return }
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result || '')
      const comma = url.indexOf(',')
      if (comma < 0) return
      setImgData({ mime: file.type, b64: url.slice(comma + 1), url })
    }
    reader.readAsDataURL(file)
  }

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      sendMessage(input)
    }
  }

  const split = pdfOpen && !phone
  const roomy = large && !split && !phone          // wide reading column: larger text, centred
  const gap = phone ? 8 : 20
  const fontSize = roomy ? 15 : 13.5
  const column: React.CSSProperties = roomy ? { width:'100%', maxWidth:800, marginInline:'auto' } : { width:'100%' }
  const headBtn: React.CSSProperties = {
    width:32, height:32, borderRadius:8, background:'var(--s3)', border:'none', color:'var(--t2)', cursor:'pointer',
    display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
  }
  const small: React.CSSProperties = {
    display:'flex', alignItems:'center', gap:4, background:'transparent', border:'none', cursor:'pointer',
    color:'var(--t3)', fontSize:11.5, padding:'3px 5px', fontFamily:'var(--font)',
  }
  const pane = (m: Mode): React.CSSProperties => ({ ...column, flex:1, minHeight:0, display: mode === m ? 'flex' : 'none', flexDirection:'column' })
  const lastMsg = messages[messages.length - 1]
  const canSend = Boolean(input.trim() || imgData)

  return (
    <div style={{
      position:'fixed', inset:0, zIndex:500,
      display:'flex', alignItems:'flex-end', justifyContent:'flex-end',
      padding:gap, pointerEvents:'none',
    }}>
      <div role="dialog" aria-label="Vanguard AI" style={{
        width: `min(${split ? 1500 : large ? 960 : 460}px, calc(100vw - ${gap * 2}px))`,
        height: split || large ? `calc(100dvh - ${gap * 2}px)` : 'min(680px, calc(100dvh - 100px))',
        background:'var(--s2)',
        border:'1px solid var(--accent-br)',
        borderRadius:20,
        display:'flex',
        boxShadow:'0 20px 60px rgba(0,0,0,0.5)',
        animation:'scaleIn 0.2s var(--ease-spring) both',
        pointerEvents:'all',
        overflow:'hidden',
      }}>
      {pdfOpen && (
        <div style={{ flex:1, minWidth:0, display:'flex', borderInlineEnd: split ? '1px solid var(--br)' : 'none' }}>
          <PdfPane docs={docs} current={pdf} canEmbed={canEmbed} onPick={setPdf} onClose={() => setPdfOpen(false)} />
        </div>
      )}
      <div style={{ width: split ? 'clamp(360px, 40%, 600px)' : '100%', flexShrink:0, minWidth:0, display: pdfOpen && phone ? 'none' : 'flex', flexDirection:'column', position:'relative' }}>
        {/* Header */}
        <div style={{
          padding:'16px 20px',
          borderBottom:'1px solid var(--br)',
          display:'flex', alignItems:'center', justifyContent:'space-between',
          flexShrink:0,
          background:'linear-gradient(135deg, rgba(224,38,75,0.06), rgba(139,92,246,0.04))',
        }}>
          <div style={{ display:'flex', alignItems:'center', gap:10 }}>
            <div style={{
              width:32, height:32, borderRadius:9,
              background:'linear-gradient(135deg, rgba(224,38,75,0.2), rgba(139,92,246,0.2))',
              display:'flex', alignItems:'center', justifyContent:'center',
              color:'var(--accent)',
            }}>
              <Sparkles size={15} />
            </div>
            <div style={{ minWidth:0, whiteSpace:'nowrap' }}>
              <div style={{ fontWeight:700, fontSize:14, color:'var(--t)', display:'flex', alignItems:'center', gap:7 }}>
                {phone ? 'Vanguard AI' : 'Vanguard AI ✦'}
              </div>
              <div style={{ fontSize:11, color:'var(--t3)' }}>
                {courseSlug}{phone ? '' : ' · Arabic & English'}
              </div>
            </div>
          </div>
          <div style={{ display:'flex', gap:6 }}>
            {mode === 'chat' && messages.length > 0 && (
              <button onClick={newChat} title="Start a new chat" style={{ ...headBtn, width:'auto', padding:'0 10px', fontSize:12, fontFamily:'var(--font)' }}>New</button>
            )}
            {docs.length > 0 && (
              <button onClick={togglePdf} aria-pressed={pdfOpen} title={pdfOpen ? 'اقفل الـ PDF / Close PDF' : 'افتح الـ PDF جنب الشات / Open the PDF beside the chat'}
                style={{ ...headBtn, width:'auto', padding:'0 10px', gap:5, fontSize:12, fontFamily:'var(--font)', color: pdfOpen ? 'var(--accent)' : 'var(--t2)' }}>
                <BookOpen size={14} /> PDF
              </button>
            )}
            {!split && (
              <button onClick={toggleSize} aria-pressed={large} aria-label={large ? 'Shrink' : 'Expand'} title={large ? 'صغّر / Shrink' : 'كبّر / Expand'} style={headBtn}>
                {large ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
            <button onClick={onClose} aria-label="Close" title="Close" style={headBtn}><X size={14} /></button>
          </div>
        </div>

        {/* Chat / Quiz toggle */}
        <div style={{
          display:'flex', gap:4, padding:'8px 16px 0', flexShrink:0,
        }}>
          {([
            { key:'chat', label:'Chat', icon:<MessageSquare size={13} /> },
            { key:'quiz', label:'Quiz', icon:<Target size={13} /> },
            { key:'exam', label:'Exam', icon:<GraduationCap size={13} /> },
            { key:'plan', label:'Plan', icon:<CalendarDays size={13} /> },
          ] as const).map(t => (
            <button
              key={t.key}
              onClick={() => setMode(t.key)}
              aria-pressed={mode === t.key}
              style={{
                flex:1, padding:'7px', borderRadius:9, cursor:'pointer', fontFamily:'var(--font)',
                fontSize:12, fontWeight:700,
                display:'flex', alignItems:'center', justifyContent:'center', gap:6,
                background: mode === t.key ? 'var(--s3)' : 'transparent',
                color: mode === t.key ? 'var(--t)' : 'var(--t3)',
                border:'1px solid ' + (mode === t.key ? 'var(--br)' : 'transparent'),
                transition:'all 0.12s',
              }}
            >{t.icon} {t.key === 'exam' && examClock && mode !== 'exam' ? examClock : t.label}</button>
          ))}
        </div>

        {visited.includes('quiz') && <div style={pane('quiz')}><QuizView courseSlug={courseSlug} courseName={courseTitle} onExit={() => setMode('chat')} onStartExam={() => setMode('exam')} /></div>}
        {visited.includes('exam') && <div style={pane('exam')}><ExamView active={mode === 'exam'} onClock={setExamClock} courseSlug={courseSlug} courseName={courseTitle} onExit={() => setMode('chat')} /></div>}
        {visited.includes('plan') && <div style={pane('plan')}><StudyPlanView courseSlug={courseSlug} courseName={courseTitle} onExit={() => setMode('chat')} /></div>}

        <div style={{ flex:1, minHeight:0, display: mode === 'chat' ? 'flex' : 'none', flexDirection:'column', position:'relative' }}>
        {/* Messages */}
        <div ref={listRef} onScroll={onScroll} style={{ flex:1, minHeight:0, overflowY:'auto', padding: roomy ? '20px 28px' : '16px 18px' }}>
        <div style={{ ...column, display:'flex', flexDirection:'column', gap: roomy ? 18 : 12 }}>
          {messages.length === 0 && (
            <div style={{ padding:'14px 2px', color:'var(--t3)' }}>
              <div style={{ textAlign:'center', marginBottom:14 }}>
                <div style={{ fontSize:28, marginBottom:8 }}>✦</div>
                <div dir="rtl" style={{ fontSize:13.5, color:'var(--t2)', fontWeight:600, lineHeight:1.5 }}>اسألني أي حاجة في {courseTitle || 'المادة'} — بالعربي أو الإنجليزي</div>
                {docs.length > 0 && <div style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:11.5, marginTop:6 }}><FileText size={11} /> بجاوب من مواد مادتك نفسها</div>}
              </div>
              <div style={{ display:'flex', flexDirection:'column', gap:7 }}>
                {emptyExamples.map((ex, i) => (
                  <button key={i} onClick={() => sendMessage(ex)}
                    style={{ textAlign:'start', padding:'9px 12px', borderRadius:10, background:'var(--s3)', border:'1px solid var(--br)', color:'var(--t2)', cursor:'pointer', fontFamily:'var(--font)', fontSize:12.5, lineHeight:1.5, transition:'all 0.12s' }}>{ex}</button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} style={{
              display:'flex', flexDirection:'column',
              alignItems: msg.role === 'user' ? 'flex-end' : 'flex-start',
              gap:4,
            }}>
              <div style={{
                maxWidth: msg.role === 'user' ? '85%' : roomy ? '100%' : '94%', minWidth:0,
                width: roomy && msg.role === 'assistant' ? '100%' : undefined,
                padding: roomy && msg.role === 'assistant' ? '14px 20px' : '10px 14px', borderRadius:14,
                borderBottomRightRadius: msg.role === 'user' ? 4 : 14,
                borderBottomLeftRadius: msg.role === 'assistant' ? 4 : 14,
                background: msg.role === 'user'
                  ? 'linear-gradient(135deg, var(--accent), var(--accent-2))'
                  : 'var(--s3)',
                border: msg.role === 'assistant' ? '1px solid ' + (msg.error ? 'rgba(217,164,65,0.45)' : 'var(--br)') : 'none',
                color: msg.role === 'user' ? 'white' : 'var(--t)',
                fontSize, lineHeight: roomy ? 1.75 : 1.65,
                whiteSpace: msg.role === 'assistant' ? 'normal' : 'pre-wrap', wordBreak:'break-word',
              }}>
                {msg.hadImage && !msg.image && <div style={{ fontSize:11.5, opacity:0.7, marginBottom: msg.content ? 4 : 0 }}>صورة مرفقة / image</div>}
                {msg.image && (
                  <img src={msg.image} alt="attachment" style={{ maxWidth:'100%', maxHeight:200, borderRadius:10, display:'block', marginBottom: msg.content ? 8 : 0 }} />
                )}
                {msg.role === 'assistant' ? <RichText content={msg.content} /> : <span dir="auto" style={{ display:'block' }}>{msg.content}</span>}
              </div>
              {msg.role === 'assistant' && msg.sources && msg.sources.length > 0 && (
                <div style={{ display:'flex', flexWrap:'wrap', gap:5, marginTop:1, maxWidth: roomy ? '100%' : '94%' }}>
                  {msg.sources.map((s, si) => {
                    // Deep-link straight to the source PDF at the exact page (#page=N) when we have
                    // its URL — tap "from Lecture4.pdf · p.7" and land on that slide inside the app.
                    const href = s.url && /^https:\/\//i.test(s.url) ? pdfHref({ url: s.url, page: s.page }) : null
                    const label = `${s.title}${s.page ? ` · p.${s.page}` : ''}`
                    const inner = (
                      <>
                        <FileText size={10} style={{ flexShrink:0 }} />
                        <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{label}</span>
                      </>
                    )
                    const chipStyle: React.CSSProperties = {
                      display:'inline-flex', alignItems:'center', gap:4,
                      fontSize:11.5, color:'var(--t2)', textDecoration:'none',
                      background:'var(--s2)', border:'1px solid var(--br)',
                      borderRadius:8, padding:'4px 9px', maxWidth:'100%',
                    }
                    return href ? (
                      <a key={si} href={href} target="_blank" rel="noopener noreferrer" onClick={e => openSource(e, s)}
                         title={`Open ${s.title}${s.page ? ` at page ${s.page}` : ''}`} style={{ ...chipStyle, cursor:'pointer' }}>
                        {inner}
                      </a>
                    ) : (
                      <span key={si} title={s.page ? `${s.title} · page ${s.page}` : s.title} style={chipStyle}>
                        {inner}
                      </span>
                    )
                  })}
                </div>
              )}
              {/* Honesty signal: this answer wasn't found in the course's materials (which DO exist). */}
              {msg.role === 'assistant' && msg.grounded === 'ungrounded' && (
                <div
                  title="This answer isn't from your uploaded course materials — double-check against your slides."
                  style={{
                    display:'inline-flex', alignItems:'center', gap:4, marginTop:1, maxWidth:'85%',
                    fontSize:10.5, color:'#d9a441',
                    background:'rgba(217,164,65,0.10)', border:'1px solid rgba(217,164,65,0.28)',
                    borderRadius:7, padding:'2px 8px',
                  }}
                >
                  <Sparkles size={10} style={{ flexShrink:0 }} />
                  <span>معلومة عامة — مش من مواد المادة</span>
                </div>
              )}
              {msg.role === 'assistant' && !(isStreaming && i === messages.length - 1) && (
                <div style={{ display:'flex', gap:4 }}>
                  {!msg.error && (
                    <button
                      onClick={async () => {
                        if (!(await copyText(toPlainText(msg.content)))) { toast.error('Could not copy.'); return }
                        setCopiedIndex(i)
                        setTimeout(() => setCopiedIndex(null), 1500)
                      }}
                      title="Copy as clean text" style={small}
                    >{copiedIndex === i ? (<><Check size={12} /> Copied</>) : (<><Copy size={12} /> Copy</>)}</button>
                  )}
                  {i === messages.length - 1 && !busy && (
                    <button onClick={() => regenerate()} title="Answer this question again" style={small}>
                      <RotateCcw size={12} /> {msg.error ? 'Try again' : 'Regenerate'}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* Stopped before any answer arrived */}
          {lastMsg?.role === 'user' && !busy && (
            <button onClick={() => regenerate()} style={{ ...small, alignSelf:'flex-end' }}><RotateCcw size={12} /> جاوب تاني / Answer again</button>
          )}

          {isTyping && (
            <div style={{ display:'flex', justifyContent:'flex-start' }}>
              <div style={{
                padding:'10px 14px', borderRadius:14, borderBottomLeftRadius:4,
                background:'var(--s3)', border:'1px solid var(--br)',
                display:'flex', gap:4, alignItems:'center',
              }}>
                {[0,1,2].map(i => (
                  <div key={i} style={{
                    width:6, height:6, borderRadius:'50%',
                    background:'var(--t3)',
                    animation:`bounce 1s ${i*0.15}s infinite`,
                  }} />
                ))}
                <span dir="auto" role="status" style={{ fontSize:12, color:'var(--t3)', marginInlineStart:6 }}>
                  {docs.length > 0 ? 'بدوّر في مواد المادة…' : 'بفكّر…'}
                </span>
              </div>
            </div>
          )}

          {/* Study-companion follow-ups under the latest answer */}
          {lastMsg?.role === 'assistant' && !lastMsg.error && !busy && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
              {STUDY_ACTIONS.map(a => (
                <button
                  key={a.label}
                  onClick={() => (a.prompt ? sendMessage(a.prompt) : setMode('plan'))}
                  style={{
                    padding: '5px 11px', borderRadius: 20,
                    background: 'var(--s3)', border: '1px solid var(--br)',
                    color: 'var(--t2)', fontSize: 11.5, cursor: 'pointer', fontFamily: 'var(--font)',
                  }}
                >{a.label}</button>
              ))}
            </div>
          )}

        </div>
        </div>

        {away && (
          <button onClick={() => { pinned.current = true; setAway(false); toBottom() }} aria-label="Jump to latest" title="Jump to latest"
            style={{ position:'absolute', left:'50%', bottom:96, transform:'translateX(-50%)', width:34, height:34, borderRadius:'50%', background:'var(--s3)', border:'1px solid var(--br2)', color:'var(--t)', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', boxShadow:'0 6px 18px rgba(0,0,0,0.35)' }}>
            <ArrowDown size={15} />
          </button>
        )}

        {/* Quick chips */}
        {showChips && quickChips.length > 0 && (
          <div style={{
            padding:'0 16px 10px',
            display:'flex', flexWrap:'wrap', gap:6,
          }}>
            {quickChips.slice(0, 4).map(chip => (
              <button
                key={chip}
                onClick={() => sendMessage(chip)}
                style={{
                  padding:'5px 12px', borderRadius:20,
                  background:'var(--s3)', border:'1px solid var(--br)',
                  color:'var(--t2)', fontSize:11.5, cursor:'pointer',
                  fontFamily:'var(--font)', transition:'all 0.12s',
                }}
              >{chip}</button>
            ))}
          </div>
        )}

        {/* Input */}
        <div style={{ borderTop:'1px solid var(--br)', flexShrink:0 }}>
        <div style={column}>
          {imgData && (
            <div style={{ padding:'10px 16px 0' }}>
              <div style={{ position:'relative', display:'inline-block' }}>
                <img src={imgData.url} alt="" style={{ maxHeight:72, borderRadius:8, border:'1px solid var(--br)', display:'block' }} />
                <button
                  onClick={() => setImgData(null)}
                  title="Remove image"
                  style={{ position:'absolute', top:-6, right:-6, width:22, height:22, borderRadius:'50%', background:'var(--s1)', border:'1px solid var(--br)', color:'var(--t2)', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' }}
                ><X size={12} /></button>
              </div>
            </div>
          )}
          <div style={{ padding:'12px 16px', display:'flex', gap:8, alignItems:'flex-end' }}>
            <label
              title="Attach an image (photograph a problem)"
              style={{ width:40, height:40, borderRadius:11, flexShrink:0, cursor:'pointer', background:'var(--s3)', border:'1px solid var(--br)', color:'var(--t2)', display:'flex', alignItems:'center', justifyContent:'center' }}
            >
              <ImageIcon size={16} />
              <input type="file" accept="image/*" onChange={e => { pickImage(e.target.files?.[0] || null); e.currentTarget.value = '' }} style={{ display:'none' }} />
            </label>
            <textarea
              ref={inputRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKey}
              onInput={e => { const t = e.currentTarget; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, roomy ? 200 : 120) + 'px' }}
              onPaste={e => {
                // Paste a screenshot of a problem straight into the question.
                const f = Array.from(e.clipboardData.files).find(x => x.type.startsWith('image/'))
                if (f) { e.preventDefault(); pickImage(f) }
              }}
              maxLength={MAX_INPUT}
              dir="auto"
              aria-label="Ask a question"
              placeholder={phone ? 'اسأل… / Ask…' : 'اسأل سؤال... / Ask a question...'}
              rows={1}
              style={{
                flex:1, padding:'10px 14px', borderRadius:12,
                background:'var(--s3)', border:'1px solid var(--br)',
                color:'var(--t)', fontSize: phone ? 16 : roomy ? 14.5 : 13.5, fontFamily:'var(--font)',
                resize:'none', outline:'none',
                maxHeight: roomy ? 200 : 120, overflowY:'auto',
                lineHeight:1.5,
              }}
            />
            <button
              onClick={() => (busy ? stop() : sendMessage(input))}
              disabled={!busy && !canSend}
              aria-label={busy ? 'Stop' : 'Send'}
              title={busy ? 'وقّف الرد / Stop' : 'Send'}
              style={{
                width:40, height:40, borderRadius:11, flexShrink:0,
                background: busy ? 'var(--s4)' : canSend ? 'linear-gradient(135deg, var(--accent), var(--accent-2))' : 'var(--s3)',
                border:'none', cursor: busy || canSend ? 'pointer' : 'not-allowed',
                color: busy ? 'var(--t)' : canSend ? 'white' : 'var(--t3)',
                display:'flex', alignItems:'center', justifyContent:'center',
                transition:'all 0.15s',
              }}
            >{busy ? <Square size={13} fill="currentColor" /> : <Send size={15} />}</button>
          </div>
        </div>
        </div>
        </div>
      </div>
      </div>

      <style>{`
        @keyframes bounce {
          0%, 80%, 100% { transform: scale(0.8); opacity: 0.5; }
          40% { transform: scale(1.2); opacity: 1; }
        }
      `}</style>
    </div>
  )
}