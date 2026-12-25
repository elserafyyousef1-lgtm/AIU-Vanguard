'use client'
// src/app/messages/page.tsx — the chat between two people. Looks live in messages.module.css.
import { Fragment, useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient, liveTopic } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/useAuth'
import { SiteNavView } from '@/components/layout/SiteNavView'
import { RoleGuide } from '@/components/ui/RoleGuide'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { Confirm, type Ask } from '@/components/ui/Confirm'
import { Dropdown } from '@/components/ui/Dropdown'
import { Lightbox } from '@/components/ui/Lightbox'
import { Modal } from '@/components/ui/Modal'
import { RichLines } from '@/components/community/parts'
import { VoiceNote, VoiceRecorder, canRecord, clipExt, type Clip } from '@/components/messages/Voice'
import { useSwipeReply } from '@/components/messages/useSwipeReply'
import toast from 'react-hot-toast'
import { Loader2, ArrowUp, ArrowDown, Plus, ArrowLeft, MessageCircle, Trash2, Image as ImageIcon, X, Heart, CheckCheck, Check, Ban, Search, MoreHorizontal, Copy, UserRound, Mic, CornerUpLeft } from 'lucide-react'
import { openConversation, CANT_MESSAGE } from '@/lib/chat'
import { useOnlineUsers } from '@/lib/presence'
import { setOpenChat } from '@/lib/notificationStore'
import { readyImage } from '@/lib/image'
import { nameMatches } from '@/lib/search'
import css from './messages.module.css'

interface Party { id: string; full_name: string; role: string; avatar_url?: string }
interface Conversation {
  id: string; student_id: string; staff_id: string; topic: string | null
  updated_at: string; student: Party; staff: Party
  last_message?: string | null; last_sender_id?: string | null
}
interface Message {
  id: string; conversation_id: string; sender_id: string
  content: string; image_url?: string | null; liked_at?: string | null; created_at: string
  read_at?: string | null; audio_path?: string | null; audio_secs?: number | null; audio_wave?: string | null
  reply_to?: string | null
}
// A message on its way. It is on screen at once; it leaves this list when the saved one arrives.
interface Outgoing {
  key: string; conv: string; content: string; photo: File | null; preview: string | null
  url: string | null                 // the uploaded photo, kept so "Try again" does not upload it twice
  voice?: Clip; audio?: string       // the same two for a voice message; `preview` is then its sound
  reply: Message | null              // the message it answers
  before: Set<string>; at: number    // what was in the chat already, to recognise the saved copy of this one
  state: 'sending' | 'failed'
}

const VOICE = '🎤 Voice message'      // its text: the list of chats shows it, and so does an app that was not refreshed yet
// One line about a message, for the quote above an answer.
const inShort = (m: Message) => m.audio_path ? `${VOICE} · ${Math.floor((m.audio_secs || 1) / 60)}:${String((m.audio_secs || 1) % 60).padStart(2, '0')}` : m.content.slice(0, 220) || '📷 Photo'
// Recordings that could not be sent. They wait here while the page is left, because nobody can record the same thing twice.
const unsent: Record<string, Outgoing[]> = {}

// Compact relative time for the conversation list (Teams/WhatsApp style).
const relTime = (iso?: string): string => {
  if (!iso) return ''
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  if (mins < 1440) return `${Math.floor(mins / 60)}h`
  if (mins < 10080) return `${Math.floor(mins / 1440)}d`
  return new Date(iso).toLocaleDateString('en-EG', { month: 'short', day: 'numeric' })
}

// Clock time for a bubble, and a Today/Yesterday/date label for day separators.
const clockTime = (iso: string) => new Date(iso).toLocaleTimeString('en-EG', { hour: 'numeric', minute: '2-digit' })
const dayLabel = (iso: string) => {
  const d = new Date(iso); const now = new Date()
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(d)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-EG', { weekday: 'short', day: 'numeric', month: 'short' })
}

const roleLabel = (r?: string) =>
  r === 'owner' ? 'Owner' : r === 'admin' ? 'Admin' : r === 'doctor' ? 'Doctor' : r === 'master' ? 'Master' : r === 'guider' ? 'Guider' : 'Student'

// One to three emoji and nothing else are shown large.
const EMOJI_ONLY = new RegExp('^(?:(?:\\p{Regional_Indicator}{2}|\\p{Extended_Pictographic}(?:\\p{Emoji_Modifier}|\\uFE0F)?(?:\\u200D\\p{Extended_Pictographic}(?:\\p{Emoji_Modifier}|\\uFE0F)?)*)\\s*){1,3}$', 'u')

const onPhone = () => window.matchMedia('(max-width: 767px)').matches
const byTouch = () => window.matchMedia('(hover: none)').matches
const chatInUrl = () => window.location.hash.match(/^#c-([\da-f-]{36})$/i)?.[1] ?? null
const GROUP_MS = 5 * 60_000
const PAGE = 80                    // messages loaded at a time

// What was typed and not sent, per person and conversation. It lives as long as the tab, so it survives a look at
// another page; it is never written to the disk, because university computers are shared.
const drafts: Record<string, string> = {}
// On a phone the usual place of a notice is on top of the box where you write.
const complain = (text: string) => toast.error(text, onPhone() ? { position: 'top-center' } : undefined)

export default function MessagesPage() {
  const router = useRouter()
  const { loading: authLoading, userId, role, profile, isAdmin } = useAuth()
  const supabase = createClient()

  const handleLogout = async () => { await supabase.auth.signOut(); toast.success('Logged out'); router.push('/'); router.refresh() }
  const navUser = (!authLoading && userId)
    ? { id: userId, name: (profile as any)?.full_name || 'User', role: roleLabel(role ?? undefined), avatarUrl: (profile as any)?.avatar_url ?? null, semester: (profile as any)?.semester ?? null }
    : null
  const navProps = { active: '/messages', user: navUser, isAdmin, loading: authLoading, onLogout: handleLogout }

  const [convos, setConvos] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [threadLoading, setThreadLoading] = useState(false)
  const [threadFailed, setThreadFailed] = useState(false)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(true)
  const [showNew, setShowNew] = useState(false)
  const [people, setPeople] = useState<Party[] | null>(null)   // null = still loading
  const [blocked, setBlocked] = useState<Set<string>>(new Set())      // people I blocked
  const [taMap, setTaMap] = useState<Record<string, string[]>>({})  // user_id → assigned courses
  const [searchQ, setSearchQ] = useState('')
  const [imgFile, setImgFile] = useState<File | null>(null)
  const [imgPreview, setImgPreview] = useState<string | null>(null)
  const [outbox, setOutbox] = useState<Outgoing[]>([])
  const sendChain = useRef<Promise<unknown>>(Promise.resolve())   // one after the other, so the order is kept
  const [loadError, setLoadError] = useState(false)          // distinguish a failed load from a truly-empty inbox
  const [ask, setAsk] = useState<Ask | null>(null)           // "are you sure?" before a delete or a block
  const [listQ, setListQ] = useState('')                     // search in my conversations
  const [openMsg, setOpenMsg] = useState<string | null>(null)   // phone: the message whose actions are open
  const [zoom, setZoom] = useState<string | null>(null)
  const [recording, setRecording] = useState<string | null>(null)   // the conversation a voice message is recorded for
  const [replyTo, setReplyTo] = useState<Message | null>(null)       // the message being answered
  const [quoted, setQuoted] = useState<Record<string, Message>>({})  // answered messages that are older than what is loaded
  const quotedRef = useRef(quoted)
  quotedRef.current = quoted
  const sentAt = useRef(0)                                   // the send button turns into the microphone
  const [away, setAway] = useState(false)                    // scrolled up, away from the newest message
  const [below, setBelow] = useState(0)                      // messages that arrived meanwhile
  const [freshId, setFreshId] = useState<string | null>(null)   // the "New" line sits above this message
  const freshFor = useRef<string | null>(null)
  const freshRef = useRef<HTMLDivElement>(null)
  const goToFresh = useRef(false)
  const loadSeq = useRef(0), loadShown = useRef(0)           // an older answer must not replace a newer one
  const [hasOlder, setHasOlder] = useState(false)
  const howMany = useRef(PAGE)
  const keepPlace = useRef<number | null>(null)              // distance from the end, while older messages are added above
  const other = (c: Conversation): Party => (c.student_id === userId ? c.staff : c.student)
  const lastSeenId = useRef<string | null>(null)
  const threadRef = useRef<HTMLElement>(null)
  const mounted = useRef(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const activeRef = useRef<string | null>(null)     // the thread on screen, for answers that arrive late
  activeRef.current = activeId
  const onlineIds = useOnlineUsers()
  const pinnedRef = useRef(true)                    // is the thread scrolled to the bottom? (don't yank the user up)
  const lastTop = useRef(0)

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  useEffect(() => {
    if (!authLoading && !userId) router.push('/login?redirect=/messages')
  }, [authLoading, userId, router])

  const loadConvos = useCallback(async () => {
    if (!userId) return
    const { data, error } = await supabase
      .from('conversations')
      .select(`*, student:student_id (id, full_name, role, avatar_url), staff:staff_id (id, full_name, role, avatar_url)`)
      .order('updated_at', { ascending: false })
    if (error) { setLoadError(true); setLoading(false); return }
    setLoadError(false)
    const list = (data as any) || []

    // Count unread messages (not sent by me, no read_at) per conversation
    const { data: unreadRows } = await supabase
      .from('messages')
      .select('conversation_id, sender_id, read_at')
      .is('read_at', null)
      .neq('sender_id', userId)
    const counts: Record<string, number> = {}
    ;(unreadRows || []).forEach((m: any) => {
      counts[m.conversation_id] = (counts[m.conversation_id] || 0) + 1
    })
    list.forEach((c: any) => { c._unread = counts[c.id] || 0 })

    setConvos(list)
    setLoading(false)
  }, [userId])

  useEffect(() => { loadConvos() }, [loadConvos])

  const loadQuoted = useCallback(async (rows: Message[]) => {
    const here = new Set(rows.map(m => m.id))
    const ids = Array.from(new Set(rows.map(m => m.reply_to).filter((id): id is string => !!id && !here.has(id) && !quotedRef.current[id])))
    if (!ids.length) return
    const { data } = await supabase.from('messages').select('*').in('id', ids)
    if (data?.length) setQuoted(q => ({ ...q, ...Object.fromEntries((data as Message[]).map(m => [m.id, m])) }))
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const loadMessages = useCallback(async (convId: string) => {
    const seq = ++loadSeq.current
    const { data, error } = await supabase
      .from('messages').select('*').eq('conversation_id', convId)
      .order('created_at', { ascending: false }).limit(howMany.current + 1)
    if (activeRef.current !== convId) return   // the user has moved to another thread meanwhile
    setThreadLoading(false); setThreadFailed(!!error)
    if (error) return                          // keep what is on screen: a lost request is not an empty chat
    if (seq < loadShown.current) return
    loadShown.current = seq
    setHasOlder((data?.length ?? 0) > howMany.current)
    const rows = ((data as Message[]) || []).slice(0, howMany.current).reverse()
    if (freshFor.current !== convId) {         // first look at this chat: where do the unread ones start?
      freshFor.current = convId
      const first = rows.find(m => m.sender_id !== userId && !m.read_at)?.id ?? null
      goToFresh.current = !!first
      setFreshId(first)
    }
    setMessages(rows)
    void loadQuoted(rows)
    // Mark incoming messages as read. Only when the page is in front of somebody: a chat left open in another
    // tab is not a chat that was read, and the sender must not see "Seen".
    if (userId && document.visibilityState === 'visible') {
      await supabase.from('messages')
        .update({ read_at: new Date().toISOString() })
        .eq('conversation_id', convId)
        .neq('sender_id', userId)
        .is('read_at', null)
      // …and their bell entry: it is about messages now on screen
      await supabase.from('notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('user_id', userId).eq('conversation_id', convId).is('read_at', null)
    }
  }, [userId, loadQuoted])

  useEffect(() => { if (activeId) { pinnedRef.current = true; loadMessages(activeId).then(() => loadConvos()) } }, [activeId, loadMessages, loadConvos])
  // Only auto-scroll to the newest message when the user is already near the bottom — never
  // yank them up out of history they're re-reading.
  useLayoutEffect(() => {
    const el = scrollRef.current
    const at = messages.findIndex(m => m.id === lastSeenId.current)
    const news = at < 0 ? 0 : messages.slice(at + 1).filter(m => m.sender_id !== userId).length
    lastSeenId.current = messages[messages.length - 1]?.id ?? null
    if (!el) return
    if (keepPlace.current !== null) { el.scrollTop = el.scrollHeight - keepPlace.current; keepPlace.current = null; return }
    if (goToFresh.current && freshRef.current) {      // many unread: start reading at the first one, not at the last
      goToFresh.current = false
      const top = freshRef.current.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 44
      if (el.scrollHeight - top > el.clientHeight) { el.scrollTop = top; pinnedRef.current = false; return }
    }
    if (pinnedRef.current) scrollToBottom()
    else if (news) setBelow(n => n + news)
  }, [messages, outbox, scrollToBottom, userId])
  const showOlder = () => {
    const el = scrollRef.current
    if (!el || !activeId) return
    howMany.current += PAGE
    keepPlace.current = el.scrollHeight - el.scrollTop
    void loadMessages(activeId)
  }
  // The room for messages gets smaller when the keyboard opens or the box grows: stay at the newest one.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const watch = new ResizeObserver(() => { if (pinnedRef.current) scrollToBottom() })
    watch.observe(el)
    return () => watch.disconnect()
  }, [activeId, convos.length > 0, scrollToBottom])
  // An iPhone does not make the page shorter for its keyboard, so the chat follows the part that can be seen.
  useEffect(() => {
    const vv = window.visualViewport
    if (!activeId || !vv) return
    const fit = () => {
      const el = threadRef.current
      if (!el || vv.scale > 1.01) return
      el.style.setProperty('--vvh', `${vv.height}px`); el.style.setProperty('--vvt', `${vv.offsetTop}px`)
    }
    fit()
    vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit)
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit) }
  }, [activeId])
  // A phone that slept missed the live messages: catch up (and only now mark them as read).
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== 'visible') return
      if (activeRef.current) void loadMessages(activeRef.current).then(() => loadConvos())
      else void loadConvos()
    }
    document.addEventListener('visibilitychange', back); window.addEventListener('online', back)
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back) }
  }, [loadMessages, loadConvos])
  // No ding for a message that appears in front of the reader.
  useEffect(() => { setOpenChat(activeId); return () => setOpenChat(null) }, [activeId])

  // Deep-link: /messages?c=<conversation_id> (from a message notification) opens that thread.
  // Read from window (not useSearchParams) so the static page needs no Suspense boundary.
  // The link is used once and then removed from the address: the list reloads on every message, and
  // re-opening it each time pulled people back into this thread after they had moved to another one.
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get('c')
    if (c && convos.some(cv => cv.id === c)) { setActiveId(c); window.history.replaceState(null, '', '/messages') }
  }, [convos])
  // The open chat is also kept in the address (#c-<id>). On a phone the chat fills the screen, so it gets its own
  // step in the history: the phone's Back button returns to the list instead of leaving the page. A reload stays in the chat.
  const restored = useRef(false)
  useEffect(() => {
    if (loading || restored.current) return
    restored.current = true
    const id = chatInUrl()
    if (!id || activeRef.current) return
    if (convos.some(cv => cv.id === id)) setActiveId(id)
    else window.history.replaceState(null, '', '/messages')
  }, [loading, convos])
  useEffect(() => {
    if (!activeId || chatInUrl() === activeId) return
    const url = `/messages#c-${activeId}`
    if (onPhone() && !chatInUrl()) window.history.pushState({ fromList: true }, '', url)
    else window.history.replaceState(window.history.state?.fromList ? { fromList: true } : null, '', url)
  }, [activeId])
  useEffect(() => {
    const onPop = () => setActiveId(chatInUrl())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const backToList = () => {
    if (window.history.state?.fromList) window.history.back()
    else { window.history.replaceState(null, '', '/messages'); setActiveId(null) }
  }

  // Same thing when this page is already open: the bell calls it directly.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      if (id === activeRef.current) void loadMessages(id)
      else void loadConvos().then(() => setActiveId(id))
    }
    window.addEventListener('aiu-open-chat', onOpen)
    return () => window.removeEventListener('aiu-open-chat', onOpen)
  }, [loadConvos, loadMessages])

  useEffect(() => {
    if (!userId) return
    supabase.from('user_blocks').select('blocked_id').then(({ data }) => setBlocked(new Set((data || []).map((b: any) => b.blocked_id))))
  }, [userId])
  // A draft belongs to one person: it waits in its own chat and never shows up in another one.
  useEffect(() => {
    setAsk(null); setOpenMsg(null); setReplyTo(null); setQuoted({}); setMessages([]); setThreadFailed(false); setThreadLoading(!!activeId)
    setFreshId(null); freshFor.current = null; goToFresh.current = false; setAway(false); setBelow(0)
    setHasOlder(false); howMany.current = PAGE; keepPlace.current = null; lastSeenId.current = null
    setRecording(null)                                 // moving to another person throws a recording away
    setText(drafts[`${userId}:${activeId}`] ?? '')
    setImgFile(null); setImgPreview(prev => { if (prev) URL.revokeObjectURL(prev); return null })
    if (activeId && !byTouch()) requestAnimationFrame(() => taRef.current?.focus({ preventScroll: true }))
  }, [activeId])   // eslint-disable-line react-hooks/exhaustive-deps
  // The box grows with the text.
  useLayoutEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, 148) + 'px'
  }, [text, activeId])

  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(liveTopic('messages-rt'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, (payload: any) => {
        // '*' (not just INSERT) so read receipts (read_at) and likes update live too.
        // A deleted row arrives with its id only.
        if (payload.eventType === 'DELETE') { setMessages(prev => prev.filter(m => m.id !== payload.old?.id)); setReplyTo(r => r?.id === payload.old?.id ? null : r) }
        const convId = payload.new?.conversation_id
        if (activeRef.current && convId === activeRef.current) loadMessages(convId)
        loadConvos()
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [userId, loadMessages, loadConvos])

  // Everyone can message everyone. Staff come first, then students, each by name.
  const openNew = async () => {
    setSearchQ(''); setShowNew(true)
    const [{ data: all, error }, { data: assigns }] = await Promise.all([
      supabase.from('profiles').select('id, full_name, role, avatar_url').order('full_name', { ascending: true }),
      supabase.from('course_assignments').select('user_id, course'),
    ])
    if (error) { setShowNew(false); toast.error('Could not load the list. Please try again.'); return }
    const taCourses: Record<string, string[]> = {}
    ;(assigns || []).forEach((a: any) => { (taCourses[a.user_id] = taCourses[a.user_id] || []).push(a.course) })
    const rank = (p: Party) => (p.role !== 'student' || taCourses[p.id] ? 0 : 1)
    setTaMap(taCourses)
    setPeople(((all as any as Party[]) || []).filter(p => p.id !== userId).sort((a, b) => rank(a) - rank(b)))
  }

  const closeNew = useCallback(() => setShowNew(false), [])

  const startConversation = async (person: Party) => {
    if (!userId) return
    const { id, error } = await openConversation(supabase, userId, person.id)
    if (!id) { toast.error(error || 'Could not start the conversation.'); return }
    setShowNew(false); await loadConvos(); setActiveId(id)
  }

  const toggleBlock = async (person: Party) => {
    const isBlocked = blocked.has(person.id)
    const { error } = isBlocked
      ? await supabase.from('user_blocks').delete().eq('blocked_id', person.id)
      : await supabase.from('user_blocks').insert({ blocked_id: person.id })
    if (error && error.code !== '23505') {                       // 23505 = already blocked, from another tab
      toast.error(!isBlocked && error.code === '42501' ? 'Staff and course TAs can’t be blocked.'
        : `Could not ${isBlocked ? 'unblock' : 'block'}. Check your connection and try again.`)
      return
    }
    setBlocked(prev => { const n = new Set(prev); if (isBlocked) n.delete(person.id); else n.add(person.id); return n })
    toast.success(isBlocked ? `${person.full_name} is unblocked.` : `${person.full_name} is blocked. Neither of you can send messages here.`)
  }

  const deliver = (item: Outgoing) => {
    item.state = 'sending'; setOutbox(o => [...o])
    sendChain.current = sendChain.current.then(async () => {
      try {
        if (item.photo && !item.url) {
          const ext = item.photo.name.split('.').pop()
          const path = `messages/${userId}/${Date.now()}.${ext}`
          const { error: upErr } = await supabase.storage.from('post-images').upload(path, item.photo)
          if (upErr) throw upErr
          item.url = supabase.storage.from('post-images').getPublicUrl(path).data.publicUrl
        }
        if (item.voice && !item.audio) {
          const path = `${item.conv}/${userId}/${crypto.randomUUID()}.${clipExt(item.voice.blob.type)}`
          const { error: upErr } = await supabase.storage.from('voice').upload(path, item.voice.blob, { contentType: item.voice.blob.type })
          if (upErr) throw upErr
          item.audio = path
        }
        const save = () => supabase.from('messages').insert({
          conversation_id: item.conv, sender_id: userId, content: item.content, image_url: item.url,
          ...(item.audio ? { audio_path: item.audio, audio_secs: item.voice!.secs, audio_wave: item.voice!.wave } : null),
          ...(item.reply ? { reply_to: item.reply.id } : null),
        }).select('*').single()
        let { data, error } = await save()
        if (error?.code === '23503' && item.reply) { item.reply = null; ({ data, error } = await save()) }   // the answered message was deleted meanwhile
        if (error) throw error
        if (activeRef.current === item.conv) setMessages(prev => prev.some(m => m.id === (data as any).id) ? prev : [...prev, data as any])
        dropOutgoing(item)
      } catch (e: any) {
        item.state = 'failed'; setOutbox(o => [...o])
        if (!mounted.current) keepText(item)
        complain(item.voice && !item.audio && String(e?.statusCode) === '403' ? 'Voice messages can’t be sent here right now.' : e?.code === '42501' ? CANT_MESSAGE : e?.code === 'P0001' ? e.message : 'Could not send the message.')
      }
    })
  }
  // Leaving the page with a message that was not sent: its words wait in the box for the next visit, a recording in its chat.
  const keepText = (item: Outgoing) => {
    if (!item.voice) drafts[`${userId}:${item.conv}`] ||= item.content
    else if (userRef.current && !unsent[userRef.current]?.includes(item)) (unsent[userRef.current] ||= []).push(item)
  }
  const userRef = useRef(userId)
  userRef.current = userId || userRef.current
  useEffect(() => {
    if (!userId || !unsent[userId]?.length) return
    const back = unsent[userId]
    delete unsent[userId]
    setOutbox(o => [...back, ...o])
  }, [userId])
  const outboxRef = useRef(outbox)
  outboxRef.current = outbox
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; outboxRef.current.filter(o => o.state === 'failed').forEach(keepText) }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const dropOutgoing = (item: Outgoing) => {
    setOutbox(o => o.filter(x => x !== item))
    if (item.preview) URL.revokeObjectURL(item.preview)
  }

  // "Remove" on a message that was not sent. Its recording may be on the server already: that goes too.
  const discard = (item: Outgoing) => {
    dropOutgoing(item)
    if (!item.audio) return
    const path = item.audio
    void supabase.from('messages').delete().eq('audio_path', path).then(() => supabase.storage.from('voice').remove([path]))
  }

  const sendMessage = () => {
    const body = text.trim()
    if ((!body && !imgFile) || !activeId || !userId) return
    const item: Outgoing = {
      key: `${Date.now()}-${Math.random()}`, conv: activeId, content: body, photo: imgFile, preview: imgPreview, url: null, reply: replyTo,
      before: new Set(messages.map(m => m.id)), at: Date.now(), state: 'sending',
    }
    setOutbox(o => [...o, item])
    setText(''); delete drafts[`${userId}:${activeId}`]
    setReplyTo(null)
    setImgFile(null); setImgPreview(null)             // the preview now belongs to the message on its way
    pinnedRef.current = true; setFreshId(null); sentAt.current = Date.now()
    taRef.current?.focus()
    deliver(item)
  }

  const sendVoice = (clip: Clip) => {
    setRecording(null); sentAt.current = Date.now()
    if (!activeId || !userId) return
    const item: Outgoing = {
      key: `${Date.now()}-${Math.random()}`, conv: activeId, content: VOICE, photo: null, preview: URL.createObjectURL(clip.blob), url: null, voice: clip, reply: replyTo,
      before: new Set(messages.map(m => m.id)), at: Date.now(), state: 'sending',
    }
    setOutbox(o => [...o, item]); setReplyTo(null)
    pinnedRef.current = true; setFreshId(null)
    deliver(item)
  }

  const pickImage = async (picked: File | null) => {
    if (!picked) { setImgFile(null); setImgPreview(prev => { if (prev) URL.revokeObjectURL(prev); return null }); return }
    const forChat = activeRef.current
    const file = await readyImage(picked)
    if (typeof file === 'string') { complain(file); return }
    if (activeRef.current !== forChat) return           // moved to another person while the photo was prepared
    setImgFile(file)
    setImgPreview(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(file) })
  }

  const deleteMessage = async (m: Message) => {
    const { error } = await supabase.from('messages').delete().eq('id', m.id)
    if (error) { toast.error('Could not delete the message.'); return }
    setReplyTo(r => r?.id === m.id ? null : r)
    const photo = m.image_url?.split('/post-images/')[1]
    if (photo) void supabase.storage.from('post-images').remove([decodeURIComponent(photo)])
    if (m.audio_path) void supabase.storage.from('voice').remove([m.audio_path])
    if (activeId) loadMessages(activeId)
  }
  const askDelete = (m: Message) => setAsk({ title: 'Delete this message?', text: 'It disappears for both of you. This cannot be undone.', yes: 'Delete', run: () => void deleteMessage(m) })
  const copyMessage = async (m: Message) => {
    setOpenMsg(null)
    try { await navigator.clipboard.writeText(m.content); toast.success('Copied.') } catch { toast.error('Your browser did not allow copying.') }
  }

  const startReply = (m: Message) => { setOpenMsg(null); setReplyTo(m); taRef.current?.focus({ preventScroll: true }) }
  // Press the quote: go to the message it is about. An old one is loaded first.
  const goTo = async (id: string) => {
    const box = scrollRef.current, find = () => box?.querySelector<HTMLElement>(`[data-id="${id}"]`)
    if (!box) return
    pinnedRef.current = false
    if (!find()) {
      const conv = activeId, since = quoted[id]?.created_at
      if (!conv || !since) return
      const { count } = await supabase.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conv).gte('created_at', since)
      if (!count || activeRef.current !== conv) return
      howMany.current = Math.max(howMany.current, count + 20)
      await loadMessages(conv)
      await new Promise(done => setTimeout(done, 80))
    }
    const msg = find()
    if (!msg) return
    box.scrollTo({ top: msg.offsetTop + (msg.offsetParent === box ? 0 : (msg.offsetParent as HTMLElement).offsetTop) - (box.clientHeight - msg.offsetHeight) / 2, behavior: 'smooth' })
    msg.animate([{ background: 'transparent' }, { background: 'rgba(255,92,120,.2)', offset: .25 }, { background: 'rgba(255,92,120,.2)', offset: .6 }, { background: 'transparent' }], { duration: 1500 })
  }

  // Like / unlike a message (double-click or heart button)
  const toggleMessageLike = async (m: Message) => {
    setOpenMsg(null)
    const newVal = m.liked_at ? null : new Date().toISOString()
    // optimistic update
    setMessages(prev => prev.map(x => x.id === m.id ? { ...x, liked_at: newVal } : x))
    const { error } = await supabase.from('messages').update({ liked_at: newVal }).eq('id', m.id)
    if (error) {
      toast.error('Could not update.')
      if (activeId) loadMessages(activeId) // revert from server
    }
  }

  const isOnline = (p: Party) => onlineIds.has(p.id) && !blocked.has(p.id)
  const activeConvo = convos.find(c => c.id === activeId)

  // Messages on their way that are not in the list yet. The saved copy can arrive before our own answer does.
  const waiting = (() => {
    const taken = new Set<string>()
    return outbox.filter(o => {
      if (o.conv !== activeId) return false
      const saved = messages.find(m => m.sender_id === userId && !taken.has(m.id) && !o.before.has(m.id)
        && m.content === o.content && !!m.image_url === !!o.photo && (!o.url || m.image_url === o.url) && (o.voice ? !!o.audio && m.audio_path === o.audio : !m.audio_path) && new Date(m.created_at).getTime() > o.at - GROUP_MS)
      if (saved) taken.add(saved.id)
      return !saved
    })
  })()

  const firstLoad = authLoading || loading
  const showList = !activeConvo
  const person = activeConvo ? other(activeConvo) : null
  const iBlocked = !!person && blocked.has(person.id)
  const swipe = useSwipeReply(id => { const m = messages.find(x => x.id === id); if (m) startReply(m) }, !iBlocked)
  const shownConvos = listQ.trim() ? convos.filter(c => nameMatches(other(c).full_name, listQ)) : convos
  const lastMine = [...messages].reverse().find(m => m.sender_id === userId)

  // One block per day, so the date can stay at the top while its messages scroll by.
  const days: { key: string; label: string; items: { m: Message; first: boolean; last: boolean }[] }[] = []
  messages.forEach((m, i) => {
    const key = new Date(m.created_at).toDateString()
    if (days[days.length - 1]?.key !== key) days.push({ key, label: dayLabel(m.created_at), items: [] })
    const near = (a?: Message, b?: Message) => !!a && !!b && a.sender_id === b.sender_id && b.id !== freshId
      && new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString()
      && new Date(b.created_at).getTime() - new Date(a.created_at).getTime() < GROUP_MS
    days[days.length - 1].items.push({ m, first: !near(messages[i - 1], m), last: !near(m, messages[i + 1]) })
  })

  const byId = new Map(messages.map(m => [m.id, m]))
  const nameOf = (m: Message) => m.sender_id === userId ? 'You' : person?.full_name ?? ''
  // The message that is answered, small, above the answer.
  const quote = (id?: string | null, known?: Message | null) => {
    const q = known ?? (id ? byId.get(id) ?? quoted[id] : null)
    if (!id && !q) return null
    return (
      <button type="button" className={css.quote} onClick={() => void goTo(q?.id ?? id!)} onDoubleClick={e => e.stopPropagation()} aria-label={q ? `Answer to ${nameOf(q)}: ${inShort(q)}. Go to that message` : 'Go to the message this answers'}>
        <span><b dir="auto">{q ? nameOf(q) : '…'}</b><small dir="auto">{q ? inShort(q) : '…'}</small></span>
        {q?.image_url && <img src={q.image_url} alt="" />}
      </button>
    )
  }

  const bubble = ({ m, first, last }: { m: Message; first: boolean; last: boolean }) => {
    const mine = m.sender_id === userId
    return (
      <Fragment key={m.id}>
        {m.id === freshId && <div ref={freshRef} className={css.fresh}>New</div>}
        <div className={css.msg} data-mine={mine || undefined} data-first={first || undefined} data-last={last || undefined} data-liked={m.liked_at ? '' : undefined} data-id={m.id}>
          <div className={css.bubbleRow} data-row>
            <span className={css.pull} aria-hidden><CornerUpLeft size={17} /></span>
            <div className={css.bubble} data-photo={m.image_url ? '' : undefined} data-emoji={!m.image_url && !m.reply_to && EMOJI_ONLY.test(m.content) ? '' : undefined}
              title={new Date(m.created_at).toLocaleString('en-EG', { dateStyle: 'medium', timeStyle: 'short' })}
              onDoubleClick={() => toggleMessageLike(m)}
              onClick={e => { if (byTouch() && !(e.target as HTMLElement).closest('a, button, input')) setOpenMsg(o => o === m.id ? null : m.id) }}>
              {quote(m.reply_to)}
              {m.image_url && (
                <button type="button" className={css.photo} aria-label="Open the picture" onClick={() => setZoom(m.image_url!)} onDoubleClick={e => e.stopPropagation()}>
                  <img src={m.image_url} alt="" onLoad={() => { if (pinnedRef.current) scrollToBottom() }} />
                </button>
              )}
              <span className="sr-only">{mine ? 'You' : person?.full_name}: </span>
              {m.audio_path && <VoiceNote path={m.audio_path} secs={m.audio_secs || 1} wave={m.audio_wave} mine={mine} from={mine ? { name: navUser?.name, url: navUser?.avatarUrl } : { name: person?.full_name, url: person?.avatar_url }} />}
              {m.content && !m.audio_path && <p><RichLines text={m.content} color={mine ? '#fff' : undefined} /></p>}
              {m.liked_at && <span className={css.heart} role="img" aria-label="Liked"><Heart size={12} fill="currentColor" /></span>}
            </div>
            <div className={css.tools}>
              {!iBlocked && <button type="button" onClick={() => startReply(m)} aria-label="Reply" title="Reply"><CornerUpLeft size={16} /></button>}
              <button type="button" onClick={() => toggleMessageLike(m)} aria-label={m.liked_at ? 'Unlike' : 'Like'} title={m.liked_at ? 'Unlike' : 'Like'}><Heart size={16} fill={m.liked_at ? 'currentColor' : 'none'} /></button>
              {m.content && !m.audio_path && <button type="button" onClick={() => copyMessage(m)} aria-label="Copy" title="Copy"><Copy size={15} /></button>}
              {mine && <button type="button" onClick={() => askDelete(m)} aria-label="Delete" title="Delete"><Trash2 size={15} /></button>}
            </div>
          </div>
          {openMsg === m.id && (
            <div className={css.acts}>
              {!iBlocked && <button type="button" onClick={() => startReply(m)}><CornerUpLeft size={16} /> Reply</button>}
              <button type="button" onClick={() => toggleMessageLike(m)}><Heart size={16} fill={m.liked_at ? 'currentColor' : 'none'} /> {m.liked_at ? 'Unlike' : 'Like'}</button>
              {m.content && !m.audio_path && <button type="button" onClick={() => copyMessage(m)}><Copy size={15} /> Copy</button>}
              {mine && <button type="button" data-danger onClick={() => { setOpenMsg(null); askDelete(m) }}><Trash2 size={15} /> Delete</button>}
            </div>
          )}
          {last && (
            <div className={css.meta}>
              {clockTime(m.created_at)}
              {m.id === lastMine?.id && (m.read_at ? <b><CheckCheck size={14} /> Seen</b> : <><Check size={13} /> Sent</>)}
            </div>
          )}
        </div>
      </Fragment>
    )
  }

  const personRow = (s: Party) => (
    <button key={s.id} type="button" onClick={() => startConversation(s)} className={css.person}>
      <Avatar name={s.full_name} url={s.avatar_url} size={42} online={isOnline(s)} />
      <span>
        <b>{s.full_name}</b>
        <small>{s.role === 'student' && taMap[s.id]?.length
          ? `TA · ${taMap[s.id].join(', ')}`
          : roleLabel(s.role) + (taMap[s.id]?.length ? ` · ${taMap[s.id].join(', ')}` : '')}</small>
      </span>
    </button>
  )

  return (
    <div className={css.page}>
      <SiteNavView {...navProps} />
      <main className={css.main} data-chat={!showList}>
        <div className={css.shell}>
          <aside className={css.side} data-hidden={!showList} aria-label="Conversations">
            <div className={css.sideHead}>
              <h1>Messages</h1>
              <RoleGuide role={role || 'student'} />
              <button type="button" onClick={openNew} className={css.new}><Plus size={17} /> New</button>
            </div>
            {convos.length > 5 && (
              <div className={css.search}>
                <Search size={16} />
                <input value={listQ} onChange={e => setListQ(e.target.value)} placeholder="Search" aria-label="Search your conversations" dir="auto" />
              </div>
            )}
            <div className={css.list}>
              {firstLoad ? [0, 1, 2, 3, 4, 5].map(i => (
                <div key={i} className={css.row} style={{ cursor: 'default', background: 'none', opacity: 1 - i * 0.14 }}>
                  <span className="skeleton" style={{ width: 48, height: 48, borderRadius: '50%', flexShrink: 0 }} />
                  <span className={css.rowText}>
                    <span className="skeleton" style={{ display: 'block', width: '55%', height: 12, borderRadius: 6, marginBottom: 9 }} />
                    <span className="skeleton" style={{ display: 'block', width: '80%', height: 11, borderRadius: 6 }} />
                  </span>
                </div>
              )) : loadError && convos.length === 0 ? (
                <div className={css.empty}>
                  <b>Could not load your chats</b>
                  Check your connection and try again.
                  <div><Button size="sm" onClick={() => { setLoading(true); loadConvos() }}>Try again</Button></div>
                </div>
              ) : convos.length === 0 ? (
                <div className={css.empty}>
                  <span className={css.emptyIcon}><MessageCircle size={27} /></span>
                  <b>No messages yet</b>
                  Write to any student, TA or doctor.
                  <div><Button size="sm" onClick={openNew}>New message</Button></div>
                </div>
              ) : shownConvos.length === 0 ? (
                <div className={css.empty}>Nobody with this name in your chats.</div>
              ) : shownConvos.map(c => {
                const p = other(c)
                const unread = (c as any)._unread as number
                return (
                  <button key={c.id} type="button" onClick={() => setActiveId(c.id)} className={css.row} aria-current={activeId === c.id} data-unread={unread > 0 || undefined}>
                    <Avatar name={p.full_name} url={p.avatar_url} size={48} online={isOnline(p)} />
                    <span className={css.rowText}>
                      <span className={css.line}>
                        <span className={css.name}>{p.full_name}</span>
                        <span className={css.time}>{relTime(c.updated_at)}</span>
                      </span>
                      <span className={css.line}>
                        <span className={css.preview}>
                          {c.last_message ? <>{c.last_sender_id === userId && 'You: '}<bdi>{c.last_message}</bdi></> : roleLabel(p.role)}
                        </span>
                        {unread > 0 && <span className={css.badge} aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</span>}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </aside>

          <section ref={threadRef} className={css.thread} data-hidden={showList} aria-label={person ? `Chat with ${person.full_name}` : undefined}>
            {!activeConvo || !person ? (!firstLoad && (
              <div className={css.empty}>
                <span className={css.emptyIcon}><MessageCircle size={27} /></span>
                <b>Pick a chat</b>
                Choose somebody from the list, or write to someone new.
                <div><Button variant="subtle" size="sm" onClick={openNew}>New message</Button></div>
              </div>
            )) : (
              <>
                <header className={css.head}>
                  <button type="button" onClick={backToList} aria-label="Back to your chats" className={`icon-btn ${css.back}`}><ArrowLeft size={21} /></button>
                  <Link href={`/profile/${person.id}`} title="View profile" className={css.who}>
                    <Avatar name={person.full_name} url={person.avatar_url} size={42} online={isOnline(person)} />
                    <span>
                      <b>{person.full_name}</b>
                      <small>{isOnline(person) && <><i>Online</i> · </>}{roleLabel(person.role)}</small>
                    </span>
                  </Link>
                  <Dropdown trigger={<MoreHorizontal size={20} />} triggerClassName="icon-btn" ariaLabel="Chat options" items={[
                    { label: 'View profile', icon: <UserRound size={16} />, onClick: () => router.push(`/profile/${person.id}`) },
                    ...(iBlocked ? [{ label: 'Unblock', icon: <Ban size={16} />, onClick: () => void toggleBlock(person) }]
                      : person.role === 'student' ? [{ label: 'Block', icon: <Ban size={16} />, danger: true, onClick: () => setAsk({
                          title: `Block ${person.full_name}?`, text: 'Neither of you can send messages here until you unblock them.', yes: 'Block', run: () => void toggleBlock(person) }) }] : []),
                  ]} />
                </header>

                <div className={css.scrollWrap}>
                  <div ref={scrollRef} className={css.scroll} role="log" aria-label={`Messages with ${person.full_name}`} tabIndex={0} {...swipe}
                    onScroll={e => {
                      const el = e.currentTarget, gap = el.scrollHeight - el.scrollTop - el.clientHeight
                      // Only moving up lets go of the newest message: a picture that has just loaded also makes a gap.
                      if (gap < 80) pinnedRef.current = true
                      else if (el.scrollTop < lastTop.current - 2) pinnedRef.current = false
                      lastTop.current = el.scrollTop
                      setAway(gap > 260 && !pinnedRef.current)
                      if (gap < 80) setBelow(0)
                    }}>
                    {threadLoading ? (
                      <div className={css.empty} role="status" aria-label="Loading"><Loader2 size={22} className="animate-spin" style={{ margin: '0 auto' }} /></div>
                    ) : messages.length === 0 && threadFailed ? (
                      <div className={css.empty}>
                        <b>Could not load the messages</b>
                        Check your connection and try again.
                        <div><Button size="sm" onClick={() => { setThreadLoading(true); if (activeId) void loadMessages(activeId) }}>Try again</Button></div>
                      </div>
                    ) : messages.length === 0 && waiting.length === 0 ? (
                      <div className={css.empty}><b>Say hello 👋</b>This is the start of your chat with <bdi>{person.full_name}</bdi>.</div>
                    ) : <>{hasOlder && <button type="button" className={`btn-subtle btn-sm ${css.older}`} onClick={showOlder}>Show earlier messages</button>}{days.map(d => (
                      <div key={d.key} className={css.day}>
                        <div className={css.dayPill}><span>{d.label}</span></div>
                        {d.items.map(bubble)}
                      </div>
                    ))}</>}
                    {!threadLoading && waiting.map(o => (
                      <div key={o.key} className={css.msg} data-mine data-first data-last>
                        <div className={css.bubbleRow}>
                          <div className={css.bubble} data-state={o.state} data-photo={o.photo ? '' : undefined} data-emoji={!o.preview && !o.reply && EMOJI_ONLY.test(o.content) ? '' : undefined}>
                            {o.reply && quote(null, o.reply)}
                            {o.voice && <VoiceNote url={o.preview} secs={o.voice.secs} wave={o.voice.wave} mine from={{ name: navUser?.name, url: navUser?.avatarUrl }} />}
                            {o.photo && o.preview && <span className={css.photo}><img src={o.preview} alt="" onLoad={() => { if (pinnedRef.current) scrollToBottom() }} /></span>}
                            {o.content && !o.voice && <p><RichLines text={o.content} color="#fff" /></p>}
                          </div>
                        </div>
                        {o.state === 'failed'
                          ? <div className={css.meta}><button type="button" className={css.failed} onClick={() => deliver(o)}>Not sent. Try again</button><button type="button" className={css.failed} style={{ color: 'var(--t2)' }} onClick={() => discard(o)}>Remove</button></div>
                          : <div className={css.meta}>Sending…</div>}
                      </div>
                    ))}
                  </div>
                  {(away || below > 0) && (
                    <button type="button" className={css.jump} onClick={() => { pinnedRef.current = true; setBelow(0); scrollToBottom(true) }}
                      aria-label={below ? `${below} new messages. Go to the newest` : 'Go to the newest message'}>
                      {below > 0 && <span>{below} new</span>}<ArrowDown size={18} />
                    </button>
                  )}
                </div>

                {iBlocked ? (
                  <div className={css.blocked}>
                    You blocked this person.
                    <Button variant="subtle" size="sm" onClick={() => void toggleBlock(person)}>Unblock</Button>
                  </div>
                ) : (
                  <div className={css.foot}>
                    <div className={css.box}>
                      {replyTo && (
                        <div className={css.replying}>
                          <span><b dir="auto">{replyTo.sender_id === userId ? 'Reply to yourself' : `Reply to ${person.full_name}`}</b><small dir="auto">{inShort(replyTo)}</small></span>
                          {replyTo.image_url && <img src={replyTo.image_url} alt="" />}
                          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => setReplyTo(null)} aria-label="Cancel the reply"><X size={17} /></button>
                        </div>
                      )}
                      {recording === activeId ? <VoiceRecorder onSend={sendVoice} onClose={why => { setRecording(null); sentAt.current = Date.now(); if (why) complain(why) }} /> : <>
                      {imgPreview && (
                        <div className={css.picked}>
                          <img src={imgPreview} alt="The picture you picked" />
                          <button type="button" onClick={() => pickImage(null)} aria-label="Remove the picture"><X size={16} /></button>
                        </div>
                      )}
                      <div className={css.boxRow}>
                        <label className={css.tool} title="Send a picture">
                          <ImageIcon size={20} />
                          <input type="file" accept="image/*" aria-label="Send a picture" className="sr-only" onChange={e => { pickImage(e.target.files?.[0] || null); e.currentTarget.value = '' }} />
                        </label>
                        <textarea
                          ref={taRef}
                          value={text}
                          onChange={e => { setText(e.target.value); drafts[`${userId}:${activeId}`] = e.target.value }}
                          onKeyDown={e => {
                            if (e.key === 'Escape' && replyTo) { setReplyTo(null); return }
                            // On a phone the Enter key makes a new line, as in every chat app; the round button sends.
                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !byTouch()) { e.preventDefault(); sendMessage() }
                          }}
                          onPaste={e => { const f = Array.from(e.clipboardData.files).find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); pickImage(f) } }}
                          placeholder="Message"
                          aria-label={`Message to ${person.full_name}`}
                          maxLength={4000}
                          dir="auto"
                          rows={1}
                        />
                        {!text.trim() && !imgFile && canRecord()
                          // A second quick press on "Send" lands here: it must not start a recording.
                          ? <button type="button" onClick={() => { if (Date.now() - sentAt.current > 700) setRecording(activeId) }} aria-label="Record a voice message" title="Voice message" className={css.send}><Mic size={19} /></button>
                          : <button type="button" onMouseDown={e => e.preventDefault() /* the keyboard stays open */} onClick={sendMessage} disabled={!text.trim() && !imgFile} aria-label="Send" className={css.send}><ArrowUp size={20} strokeWidth={2.4} /></button>}
                      </div>
                      </>}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </main>

      {showNew && (() => {
        const shown = (people || []).filter(p => nameMatches(p.full_name, searchQ))
        const staff = shown.filter(p => p.role !== 'student' || taMap[p.id]), students = shown.filter(p => p.role === 'student' && !taMap[p.id])
        return (
          <Modal title="New message" onClose={closeNew} size="sm">
            <input className="input" data-autofocus value={searchQ} onChange={e => setSearchQ(e.target.value)} placeholder="Search by name" aria-label="Search by name" dir="auto" />
            <div className={css.people}>
              {!people ? <div className={css.empty} role="status" aria-label="Loading"><Loader2 size={20} className="animate-spin" style={{ margin: '0 auto' }} /></div>
                : shown.length === 0 ? <div className={css.empty}>Nobody with this name.</div>
                : <>
                    {staff.length > 0 && <><h3>Doctors, TAs and staff</h3>{staff.map(personRow)}</>}
                    {students.length > 0 && <><h3>Students</h3>{students.map(personRow)}</>}
                  </>}
            </div>
          </Modal>
        )
      })()}

      {zoom && <Lightbox src={zoom} onClose={() => setZoom(null)} />}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}
