'use client'
// src/components/mascot/SpiderBuddy.tsx — the spider on everybody's dashboard.
// It strolls along the bottom of the screen on its own, and can be picked up (useSpider). When the owner
// or an admin writes a line (SpiderComposer), it stops and says it, letter by letter, until the person
// presses OK. It can also take the answer back.
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { Loader2, Send } from 'lucide-react'
import { createClient, liveTopic } from '@/lib/supabase/client'
import { useUserStore } from '@/lib/store'
import { playSound } from '@/lib/sound'
import { Spider } from './Spider'
import { useSpider } from './useSpider'
import { placeName } from './places'

interface Line {
  id: string; body: string; target_id: string | null; created_at: string; starts_at: string
  repeats: boolean; mood: 'calm' | 'happy' | 'serious'; link: string | null; can_reply: boolean
}
const TYPE_MS = 38                     // per letter
const AGAIN_MS = 3 * 3_600_000         // a repeating line is said again on a later visit, not on every page change
const SAID = 'aiu-spider-said'

const said = (): Record<string, number> => {
  try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(SAID) || '{}') as Record<string, number>).filter(([, t]) => Date.now() - t < AGAIN_MS)) } catch { return {} }
}
const markSaid = (id: string) => { try { localStorage.setItem(SAID, JSON.stringify({ ...said(), [id]: Date.now() })) } catch { /* private mode */ } }

export function SpiderBuddy({ userId, joinedAt }: { userId: string; joinedAt?: string | null }) {
  const supabase = createClient()
  const [queue, setQueue] = useState<Line[]>([])
  const [spoken, setSpoken] = useState<string | null>(null)   // id of the line it has started to say
  const [typed, setTyped] = useState(0)
  const [spot, setSpot] = useState<{ side: 'left' | 'right'; width: number }>({ side: 'right', width: 260 })
  const [reply, setReply] = useState<string | null>(null)     // null = the answer box is closed
  const [sending, setSending] = useState(false)
  const answered = useRef(new Set<string>())
  const done = useRef(new Set<string>())                      // pressed OK here: gone even if a reload was already on its way
  const animations = useUserStore(s => s.settings.animations !== false)
  const next = queue[0]
  const line = next && spoken === next.id ? next : undefined
  const talking = !!line && typed < line.body.length
  const { stage, button, hop } = useSpider({
    animations, call: next?.id ?? null, room: 300,
    onArrive: (id, x, width) => {                       // standing still: speak towards the side that has more room
      const right = window.innerWidth - x - width
      setSpot({ side: right >= x ? 'right' : 'left', width: Math.min(300, Math.max(right, x) - 26) })
      setSpoken(id)
    },
    onTap: () => { if (!line) hop(); else if (reply === null) ok() },
  })

  // ── What to say ── (the database already hides what is for others, for later, or over)
  const load = useCallback(async () => {
    const [{ data: lines, error }, { data: seen, error: seenErr }] = await Promise.all([
      supabase.from('mascot_messages').select('id, body, target_id, created_at, starts_at, repeats, mood, link, can_reply').order('starts_at'),
      supabase.from('mascot_seen').select('message_id, reply').eq('user_id', userId),
    ])
    if (error || seenErr) return
    const read = new Set((seen || []).map((s: any) => s.message_id)), recent = said()
    for (const s of (seen || []) as any[]) if (s.reply) answered.current.add(s.message_id)
    setQueue(((lines as Line[]) || []).filter(l => !done.current.has(l.id) && (l.repeats
      ? !recent[l.id]                                                              // every visit until its time is over
      : !read.has(l.id) && (!!l.target_id || !joinedAt || l.starts_at > joinedAt)))) // once; new students skip old announcements
  }, [userId, joinedAt])

  useEffect(() => {
    void load()
    const ch = supabase.channel(liveTopic('spider'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mascot_messages' }, () => { void load() })
      .subscribe()
    const back = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', back)
    const minute = setInterval(back, 60_000)               // a line written for later: its time may have come
    return () => { supabase.removeChannel(ch); document.removeEventListener('visibilitychange', back); clearInterval(minute) }
  }, [load])

  const leave = (l: Line) => {
    done.current.add(l.id)
    if (l.repeats) markSaid(l.id)
    setReply(null)
    setQueue(q => q.filter(x => x.id !== l.id))
  }

  const ok = async () => {
    if (!line) return
    if (talking) { setTyped(line.body.length); return }     // first press: show the whole line
    leave(line)
    const { error } = await supabase.from('mascot_seen').insert({ message_id: line.id })
    if (error && error.code !== '23505') console.error('[spider] could not save "seen"', error)
  }

  const answer = async () => {
    const text = (reply || '').trim()
    if (!line || !text || sending) return
    setSending(true)
    let { error } = await supabase.from('mascot_seen').insert({ message_id: line.id, reply: text })
    if (error?.code === '23505') {                           // seen on an earlier visit: add the answer to that
      const r = await supabase.from('mascot_seen').update({ reply: text }).eq('message_id', line.id).eq('user_id', userId).select('message_id')
      error = r.error || (r.data?.length ? null : ({ message: 'already answered' } as any))
    }
    setSending(false)
    if (error) { toast.error('الرد ما وصلش. جرّب تاني'); return }
    answered.current.add(line.id)
    toast.success('العنكبوت هيوصّل ردّك')
    leave(line); hop()
  }

  // ── Speaking ──
  useEffect(() => {
    setTyped(0); setReply(null)
    if (!line) return
    playSound('ding')
    if (!animations) setTyped(line.body.length)
    const letters = !animations ? 0 : window.setInterval(() => setTyped(n => { if (n >= line.body.length) clearInterval(letters); return n + 1 }), TYPE_MS)
    return () => clearInterval(letters)
  }, [line?.id])

  const mayAnswer = !!line?.can_reply && !answered.current.has(line.id)
  return (
    <div ref={stage} className="spider spider-stage" data-talk={talking && animations ? '1' : '0'} data-mood={line?.mood ?? 'calm'} data-face="front">
      {line && (
        <div className="spider-bubble" data-side={spot.side} style={{ maxWidth: spot.width }}>
          {line.mood === 'serious' && <strong className="spider-flag">مهم</strong>}
          {/* The unsaid part keeps its place, so the bubble does not grow with every letter. */}
          <p dir="auto" aria-hidden="true">{line.body.slice(0, typed)}<span style={{ visibility: 'hidden' }}>{line.body.slice(typed)}</span></p>
          <span role="status" className="sr-only">{line.body}</span>
          {reply === null ? (
            <div className="spider-acts" dir="rtl">
              <button onClick={ok}>{talking ? 'كمّل' : 'تمام'}</button>
              {!talking && line.link && <Link href={line.link} onClick={() => void ok()}>{placeName(line.link)}</Link>}
              {!talking && mayAnswer && <button className="soft" onClick={() => setReply('')}>رد</button>}
            </div>
          ) : (
            <form className="spider-answer" dir="rtl" onSubmit={e => { e.preventDefault(); void answer() }}>
              <input value={reply} onChange={e => setReply(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setReply(null) }} maxLength={240} autoFocus dir={reply ? 'auto' : 'rtl'} placeholder="اكتب ردّك…" aria-label="ردّك" />
              <button type="submit" disabled={!reply.trim() || sending} aria-label="ابعت الرد">{sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}</button>
            </form>
          )}
        </div>
      )}
      <span className="spider-thread" />
      <button className="spider-btn" {...button} aria-label={line ? 'Spider message' : 'The Vanguard spider. Drag it, or use the arrow keys.'}>
        <Spider />
        <span className="spider-shadow" />
      </button>
    </div>
  )
}
