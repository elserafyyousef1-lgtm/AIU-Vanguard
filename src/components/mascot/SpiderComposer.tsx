'use client'
// src/components/mascot/SpiderComposer.tsx — the owner's and admins' spider.
// It strolls and can be carried like everybody's (useSpider); press it, write a line, and everybody's spider says it.
import { useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { ChevronDown, Loader2, Search, Send, Trash2, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useUserStore } from '@/lib/store'
import { Spider } from './Spider'
import { useSpider } from './useSpider'
import { PLACES } from './places'

interface Person { id: string; full_name: string; role: string }
interface Seen { user_id: string; seen_at: string; reply: string | null }
interface Sent {
  id: string; group_id: string; body: string; target_id: string | null; author_id: string | null
  starts_at: string; expires_at: string | null; repeats: boolean; seen: Seen[]
}
const MAX = 240, SENT_LIMIT = 500, DAY = 86_400_000
const QUICK: { text: string; link?: string }[] = [
  { text: 'عدّل الباسورد بتاعك', link: '/settings' }, { text: 'اكتب اسمك الحقيقي' },
  { text: 'الـ ID بتاعك مكتوب غلط، ابعتلي الصح' }, { text: 'في حاجة جديدة نزلت في مادتك', link: '/courses' },
]
type Keep = 'seen' | '1' | '2' | '7' | 'always'
const KEEP: { id: Keep; label: string; means: string }[] = [
  { id: 'seen', label: 'لحد ما يشوفها', means: 'بيقولها مرة واحدة. أول ما يدوس «تمام» بتختفي.' },
  { id: '1', label: 'يوم', means: 'بيفكّره بيها كل ما يفتح الموقع، لمدة يوم.' },
  { id: '2', label: 'يومين', means: 'بيفكّره بيها كل ما يفتح الموقع، لمدة يومين.' },
  { id: '7', label: 'أسبوع', means: 'بيفكّره بيها كل ما يفتح الموقع، لمدة أسبوع.' },
  { id: 'always', label: 'على طول', means: 'بيفكّره بيها كل ما يفتح الموقع، لحد ما تمسحها إنت.' },
]
const MOODS = [{ id: 'calm', label: 'عادي' }, { id: 'happy', label: 'فرحان' }, { id: 'serious', label: 'مهم' }]

const count = (n: number, one: string, two: string, few: string) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${one}`)
const span = (ms: number) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? `${m} د` : m < 1440 ? `${Math.round(m / 60)} س` : count(Math.round(m / 1440), 'يوم', 'يومين', 'أيام') }
const crowd = (n: number) => count(n, 'شخص', 'شخصين', 'أشخاص')
const ago = (iso: string) => { const ms = Date.now() - Date.parse(iso); return ms < 60000 ? 'دلوقتي' : `من ${span(ms)}` }
const clock = (iso: string) => new Date(iso).toLocaleString('ar-EG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
/** What a <input type="datetime-local"> wants, in this computer's own time. */
const localInput = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16)

const state = (s: Sent) => Date.parse(s.starts_at) > Date.now() ? `هتتقال ${clock(s.starts_at)}`
  : s.expires_at && Date.parse(s.expires_at) < Date.now() ? 'خلصت'
  : !s.repeats ? 'لحد ما يشوفها' : s.expires_at ? `فاضلها ${span(Date.parse(s.expires_at) - Date.now())}` : 'على طول'

export function SpiderComposer({ userId }: { userId: string }) {
  const supabase = createClient()
  const [open, setOpen] = useState(false)
  const [body, setBody] = useState('')
  const [to, setTo] = useState<'all' | 'course' | 'some'>('all')
  const [course, setCourse] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [q, setQ] = useState('')
  const [keep, setKeep] = useState<Keep>('seen')
  const [scheduled, setScheduled] = useState(false)
  const [later, setLater] = useState('')                        // empty while a date is being typed
  const [more, setMore] = useState(false)
  const [mood, setMood] = useState('calm')
  const [link, setLink] = useState('')
  const [canReply, setCanReply] = useState(true)
  const [people, setPeople] = useState<Person[] | null>(null)
  const [courses, setCourses] = useState<{ code: string; title: string }[]>([])
  const [enrolled, setEnrolled] = useState<{ user_id: string; course: string }[]>([])
  const [sent, setSent] = useState<Sent[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [sending, setSending] = useState(false)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [who, setWho] = useState<string | null>(null)           // the sent line whose readers are listed

  const [box, setBox] = useState({ left: 14, tip: 60 })         // where the message box stands, and where its tip points
  const animations = useUserStore(s => s.settings.animations !== false)
  const { stage, button, hop } = useSpider({
    animations, call: open ? 'write' : null, side: 'right',
    onArrive: (_, x, width) => {
      const w = Math.min(390, window.innerWidth - 28), mid = x + width / 2
      const left = Math.min(Math.max(14, mid - w / 2), window.innerWidth - w - 14)
      setBox({ left, tip: Math.min(Math.max(22, mid - left), w - 22) })
    },
    onTap: () => setOpen(o => !o),
  })

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      supabase.from('profiles').select('id, full_name, role').order('full_name'),
      supabase.from('mascot_messages').select('id, group_id, body, target_id, author_id, starts_at, expires_at, repeats, seen:mascot_seen(user_id, seen_at, reply)')
        .order('created_at', { ascending: false }).limit(SENT_LIMIT),
    ])
    setFailed(!!p.error || !!s.error)
    if (p.data) setPeople(p.data as Person[])
    if (s.data) {
      // A line to a whole course is one row per person. If the list was cut, its last line is incomplete: leave it out.
      const rows = s.data as any as Sent[], cut = rows.length === SENT_LIMIT ? rows[rows.length - 1].group_id : null
      setSent(cut && cut !== rows[0].group_id ? rows.filter(r => r.group_id !== cut) : rows)
    }
  }, [])

  // The bell sends you here to read an answer.
  useEffect(() => {
    const look = () => { if (location.hash === '#spider') { history.replaceState(history.state, '', location.pathname + location.search); setOpen(true) } }
    const show = () => setOpen(true)
    look()
    window.addEventListener('hashchange', look); window.addEventListener('aiu-open-spider', show)
    return () => { window.removeEventListener('hashchange', look); window.removeEventListener('aiu-open-spider', show) }
  }, [])

  // Fresh numbers while the box is open ("seen by" goes up as people open their dashboards).
  useEffect(() => {
    if (!open) return
    void load()
    void Promise.all([supabase.from('courses').select('code, title').order('code'), supabase.from('enrollments').select('user_id, course')])
      .then(([c, e]) => { if (c.data) setCourses(c.data as any); if (e.data) setEnrolled(e.data as any) })
    const t = setInterval(load, 15_000)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => { clearInterval(t); window.removeEventListener('keydown', onKey) }
  }, [open, load])

  const name = useMemo(() => new Map((people || []).map(p => [p.id, p.full_name])), [people])
  const audience = useMemo(() => (people || []).filter(p => p.role !== 'owner' && p.role !== 'admin'), [people])
  const found = audience.filter(p => p.full_name.toLowerCase().includes(q.trim().toLowerCase()))
  const inCourse = useMemo(() => {
    const ok = new Set(audience.map(p => p.id)), m = new Map<string, string[]>()
    for (const e of enrolled) if (ok.has(e.user_id)) { const c = e.course.toUpperCase(); m.set(c, [...(m.get(c) || []), e.user_id]) }
    return m
  }, [enrolled, audience])
  const targets = to === 'course' ? inCourse.get(course.toUpperCase()) || [] : picked

  // One line sent to five people is five rows: show it once.
  const groups = useMemo(() => {
    const m = new Map<string, Sent[]>()
    for (const s of sent || []) m.set(s.group_id, [...(m.get(s.group_id) || []), s])
    return [...m.entries()].map(([key, rows]) => ({ key, rows, first: rows[0], seen: rows.flatMap(r => r.seen || []).sort((a, b) => b.seen_at.localeCompare(a.seen_at)) }))
  }, [sent])

  const text = body.trim()
  const canSend = !!text && !sending && (to === 'all' || targets.length > 0)

  const send = async () => {
    if (!canSend) return
    if (scheduled && !later) { toast.error('كمّل اليوم والساعة الأول'); return }
    const start = scheduled ? new Date(later).getTime() : Date.now()
    if (scheduled && !(start > Date.now())) { toast.error('الميعاد ده عدّى. اختار وقت جاي'); return }
    setSending(true)
    const days = Number(keep)                                   // NaN for "until seen" and "always"
    const row = {
      body: text, group_id: crypto.randomUUID(), repeats: keep !== 'seen', mood, link: link || null, can_reply: canReply,
      ...(scheduled ? { starts_at: new Date(start).toISOString() } : {}),
      expires_at: days ? new Date(start + days * DAY).toISOString() : null,
    }
    const rows: any[] = to === 'all' ? [{ ...row, target_id: null }] : targets.map(id => ({ ...row, target_id: id }))
    const { error } = await supabase.from('mascot_messages').insert(rows)
    setSending(false)
    if (error) { console.error('[spider]', error); toast.error('الرسالة ما اتبعتتش. جرّب تاني'); return }
    const whom = to === 'all' ? 'لكل الناس' : rows.length === 1 ? `لـ ${name.get(rows[0].target_id)}` : `لـ ${crowd(rows.length)}`
    toast.success(scheduled ? `العنكبوت هيقولها ${whom} في الميعاد` : `العنكبوت هيقولها ${whom}`)
    setBody(''); setPicked([]); setQ(''); setScheduled(false); setLater(''); setKeep('seen'); setMood('calm'); setLink(''); setCanReply(true)
    void load()
  }

  const remove = async (group: string) => {
    setConfirmDel(null)
    const { data, error } = await supabase.from('mascot_messages').delete().eq('group_id', group).select('id')
    if (error || !data?.length) { toast.error('ما اتمسحتش. جرّب تاني'); return }
    void load()
  }

  return (
    <>
      {open && (
        <div className="spider-panel" dir="rtl" role="dialog" aria-label="رسالة على لسان العنكبوت" style={{ left: box.left, ['--tip' as any]: `${box.tip}px` }}>
          <div className="spider-scroll">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <strong style={{ fontSize: 15, color: 'var(--t)' }}>العنكبوت هيقول إيه؟</strong>
              <button onClick={() => setOpen(false)} aria-label="قفل" style={iconBtn}><X size={15} /></button>
            </div>

            <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={MAX} rows={3} dir={body ? 'auto' : 'rtl'} autoFocus
              placeholder="اكتب اللي عايزه يتقال…" style={{ ...field, resize: 'vertical', minHeight: 74, marginTop: 10, lineHeight: 1.6 }} />
            <div style={row}>
              {QUICK.map(t => <button key={t.text} onClick={() => { setBody(t.text); if (t.link) { setLink(t.link); setMore(true) } }} style={chip(false)}>{t.text}</button>)}
            </div>

            <div style={label}>لمين؟</div>
            <div style={row}>
              <button onClick={() => setTo('all')} aria-pressed={to === 'all'} style={chip(to === 'all')}>كل الناس{people ? ` (${audience.length})` : ''}</button>
              <button onClick={() => setTo('course')} aria-pressed={to === 'course'} style={chip(to === 'course')}>طلبة مادة</button>
              <button onClick={() => setTo('some')} aria-pressed={to === 'some'} style={chip(to === 'some')}>ناس معينة{picked.length ? ` (${picked.length})` : ''}</button>
            </div>
            {to === 'course' && (
              <select value={course} onChange={e => setCourse(e.target.value)} aria-label="المادة" style={{ ...field, marginTop: 8 }}>
                <option value="">اختار المادة</option>
                {courses.map(c => <option key={c.code} value={c.code} disabled={!inCourse.get(c.code.toUpperCase())}>{c.code} · {c.title} ({inCourse.get(c.code.toUpperCase())?.length || 0})</option>)}
              </select>
            )}
            {to === 'some' && (
              <div style={{ marginTop: 8 }}>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', insetInlineStart: 11, top: 13, color: 'var(--t3)' }} />
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder="دوّر بالاسم" aria-label="دوّر بالاسم" dir={q ? 'auto' : 'rtl'} style={{ ...field, paddingInlineStart: 32 }} />
                </div>
                <div style={{ maxHeight: 168, overflowY: 'auto', marginTop: 6, border: '1px solid var(--br)', borderRadius: 10 }}>
                  {!people ? <div style={note}><Loader2 size={15} className="animate-spin" /></div>
                    : found.length === 0 ? <div style={note}>مفيش حد بالاسم ده.</div>
                    : found.map(p => (
                      <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 11px', cursor: 'pointer', fontSize: 13.5, color: 'var(--t)' }}>
                        <input type="checkbox" checked={picked.includes(p.id)} style={{ accentColor: 'var(--accent)' }}
                          onChange={e => setPicked(v => e.target.checked ? [...v, p.id] : v.filter(i => i !== p.id))} />
                        <span dir="auto" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.full_name}</span>
                      </label>
                    ))}
                </div>
              </div>
            )}

            <div style={label}>تفضل ظاهرة قد إيه؟</div>
            <div style={row}>{KEEP.map(k => <button key={k.id} onClick={() => setKeep(k.id)} aria-pressed={keep === k.id} style={chip(keep === k.id)}>{k.label}</button>)}</div>
            <p style={hint}>{KEEP.find(k => k.id === keep)!.means}</p>

            <button onClick={() => setMore(m => !m)} aria-expanded={more} style={{ ...iconBtn, padding: '6px 0', marginTop: 8, alignItems: 'center', gap: 5, color: 'var(--t2)', font: '600 13px var(--font)' }}>
              خيارات أكتر <ChevronDown size={14} style={{ transform: more ? 'rotate(180deg)' : 'none' }} />
            </button>
            {more && (
              <div style={{ paddingBottom: 4 }}>
                <div style={{ ...label, marginTop: 6 }}>تتقال إمتى؟</div>
                <div style={row}>
                  <button onClick={() => setScheduled(false)} aria-pressed={!scheduled} style={chip(!scheduled)}>دلوقتي</button>
                  <button onClick={() => { setScheduled(true); setLater(l => l || localInput(Date.now() + 3_600_000)) }} aria-pressed={scheduled} style={chip(scheduled)}>في ميعاد</button>
                </div>
                {scheduled && <input type="datetime-local" value={later} min={localInput(Date.now())} onChange={e => setLater(e.target.value)} aria-label="الميعاد" dir="ltr" style={{ ...field, marginTop: 8, colorScheme: 'dark light' }} />}
                <div style={label}>يقولها وهو</div>
                <div style={row}>{MOODS.map(m => <button key={m.id} onClick={() => setMood(m.id)} aria-pressed={mood === m.id} style={chip(mood === m.id)}>{m.label}</button>)}</div>
                <div style={label}>زرار يوديه على</div>
                <select value={link} onChange={e => setLink(e.target.value)} aria-label="زرار يوديه على" style={field}>
                  <option value="">من غير زرار</option>
                  {PLACES.map(p => <option key={p.href} value={p.href}>{p.pick}</option>)}
                  {courses.map(c => <option key={c.code} value={`/courses/${c.code.toLowerCase()}`}>{c.code} · {c.title}</option>)}
                </select>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13.5, color: 'var(--t)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={canReply} onChange={e => setCanReply(e.target.checked)} style={{ accentColor: 'var(--accent)' }} /> يقدر يرد عليها
                </label>
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--br)', marginTop: 16, paddingTop: 12 }}>
              <div style={{ ...label, marginTop: 0 }}>اللي اتبعت</div>
              {failed ? <div style={note}>معرفناش نحمّل الرسايل. اقفل وافتح تاني.</div>
                : !sent ? <div style={note}><Loader2 size={15} className="animate-spin" /></div>
                : groups.length === 0 ? <div style={note}>لسه العنكبوت ما قالش حاجة.</div>
                : groups.map(({ key, rows, first, seen }) => {
                  const replies = seen.filter(s => s.reply)
                  return (
                    <div key={key} style={{ padding: '10px 0', borderBottom: '1px solid var(--br)' }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div dir="auto" style={{ fontSize: 13.5, color: 'var(--t)', lineHeight: 1.6, overflowWrap: 'anywhere' }}>{first.body}</div>
                          <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 2, lineHeight: 1.7 }}>
                            لـ {!first.target_id ? 'كل الناس' : rows.length === 1 ? (name.get(first.target_id) || 'شخص') : crowd(rows.length)}
                            {' · '}{state(first)}
                            {first.author_id && first.author_id !== userId && name.get(first.author_id) ? ` · كتبها ${name.get(first.author_id)}` : ''}
                          </div>
                          <button onClick={() => setWho(w => w === key ? null : key)} disabled={!seen.length} aria-expanded={who === key}
                            style={{ padding: 0, marginTop: 2, border: 'none', background: 'none', font: '600 12px var(--font)', color: seen.length ? 'var(--accent-2)' : 'var(--t3)', cursor: seen.length ? 'pointer' : 'default' }}>
                            شافها {seen.length} من {first.target_id ? rows.length : audience.length}
                          </button>
                        </div>
                        {confirmDel === key
                          ? <button onClick={() => remove(key)} style={{ ...chip(true), background: '#ef4444', borderColor: 'transparent' }}>امسح</button>
                          : <button onClick={() => setConfirmDel(key)} title="امسحها" aria-label="امسح الرسالة" style={iconBtn}><Trash2 size={13} /></button>}
                      </div>
                      {(who === key ? seen : replies).map(s => (
                        <div key={s.user_id} style={{ marginTop: 6, padding: '7px 10px', borderRadius: 9, background: 'var(--s3)', fontSize: 12.5, lineHeight: 1.6 }}>
                          <span style={{ color: 'var(--t2)' }}><b dir="auto">{name.get(s.user_id) || 'شخص'}</b> <span style={{ color: 'var(--t3)' }}>{ago(s.seen_at)}</span></span>
                          {s.reply && <div dir="auto" style={{ color: 'var(--t)', fontSize: 13.5, overflowWrap: 'anywhere' }}>{s.reply}</div>}
                        </div>
                      ))}
                    </div>
                  )
                })}
            </div>
          </div>
          <div className="spider-foot">
            <button onClick={send} disabled={!canSend} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 20px', borderRadius: 10, border: 'none', background: canSend ? 'var(--accent)' : 'var(--s4)', color: canSend ? '#fff' : 'var(--t3)', font: '700 13.5px var(--font)', cursor: canSend ? 'pointer' : 'not-allowed' }}>
              {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} ابعت
            </button>
            <span style={{ fontSize: 12, color: 'var(--t3)' }}>{MAX - body.length} حرف باقي</span>
          </div>
        </div>
      )}
      <div ref={stage} className="spider spider-stage" data-talk={open && body && animations ? '1' : '0'} data-mood={open ? mood : 'calm'} data-face="front">
        {!open && <span className="spider-hint" dir="rtl">دوس عليا واكتب للطلبة</span>}
        <span className="spider-thread" />
        <button className="spider-btn" {...button} aria-expanded={open} aria-label="اكتب رسالة على لسان العنكبوت">
          <Spider />
          <span className="spider-shadow" />
        </button>
      </div>
    </>
  )
}

const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', background: 'var(--s3)', border: '1px solid var(--br2)', borderRadius: 10, padding: '10px 12px', color: 'var(--t)', fontSize: 14, fontFamily: 'var(--font)', outline: 'none' }
const row: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }
const label: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: 'var(--t2)', margin: '14px 0 6px' }
const hint: React.CSSProperties = { fontSize: 12, color: 'var(--t3)', margin: '7px 0 0', lineHeight: 1.6 }
const note: React.CSSProperties = { display: 'flex', justifyContent: 'center', padding: 14, fontSize: 13, color: 'var(--t3)' }
const iconBtn: React.CSSProperties = { display: 'inline-flex', padding: 6, borderRadius: 8, background: 'none', border: 'none', color: 'var(--t3)', cursor: 'pointer', flexShrink: 0 }
const chip = (on: boolean): React.CSSProperties => ({ padding: '6px 11px', borderRadius: 9, border: `1px solid ${on ? 'var(--accent)' : 'var(--br2)'}`, background: on ? 'var(--accent)' : 'transparent', color: on ? '#fff' : 'var(--t2)', fontSize: 12.5, fontWeight: 600, fontFamily: 'var(--font)', cursor: 'pointer', textAlign: 'start' })
