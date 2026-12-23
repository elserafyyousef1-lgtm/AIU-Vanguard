'use client'
// src/app/messages/page.tsx — premium rewrite
import { useEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient, liveTopic } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/useAuth'
import { SiteNavView } from '@/components/layout/SiteNavView'
import { RoleGuide } from '@/components/ui/RoleGuide'
import toast from 'react-hot-toast'
import { Loader2, Send, Plus, ArrowLeft, MessageSquare, Trash2, Image as ImageIcon, X, Heart, CheckCheck, Ban } from 'lucide-react'
import { openConversation, CANT_MESSAGE } from '@/lib/chat'
import { useOnlineUsers } from '@/lib/presence'

interface Party { id: string; full_name: string; role: string; avatar_url?: string }
interface Conversation {
  id: string; student_id: string; staff_id: string; topic: string | null
  updated_at: string; student: Party; staff: Party
  last_message?: string | null; last_sender_id?: string | null
}
interface Message {
  id: string; conversation_id: string; sender_id: string
  content: string; image_url?: string | null; liked_at?: string | null; created_at: string
  read_at?: string | null
}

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

function Avatar({ party, size = 42 }: { party: Party; size?: number }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%', overflow: 'hidden', flexShrink: 0,
      background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      color: 'white', fontWeight: 700, fontSize: size * 0.4,
    }}>
      {party.avatar_url
        ? <img src={party.avatar_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : (party.full_name || 'U')[0].toUpperCase()}
    </div>
  )
}

// Green dot next to a name = this person has the site open right now. Offline = no dot.
function OnlineDot() {
  return <span role="img" aria-label="Online" title="Online" style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: 'var(--accent-green)', boxShadow: '0 0 0 2px color-mix(in srgb, var(--accent-green) 22%, transparent)' }} />
}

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
  const [confirmBlock, setConfirmBlock] = useState(false)             // two-step block
  const [taMap, setTaMap] = useState<Record<string, string[]>>({})  // user_id → assigned courses
  const [searchQ, setSearchQ] = useState('')
  const [imgFile, setImgFile] = useState<File | null>(null)
  const imgRef = useRef<File | null>(null)          // the photo picked right now, for a send that ends later
  imgRef.current = imgFile
  const [imgPreview, setImgPreview] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [loadError, setLoadError] = useState(false)          // distinguish a failed load from a truly-empty inbox
  const [confirmDel, setConfirmDel] = useState<string | null>(null)  // two-step delete for a message
  const scrollRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)   // so we can reset its auto-grown height after send
  const activeRef = useRef<string | null>(null)     // the thread on screen, for answers that arrive late
  activeRef.current = activeId
  const onlineIds = useOnlineUsers()
  const pinnedRef = useRef(true)                    // is the thread scrolled to the bottom? (don't yank the user up)

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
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

  const loadMessages = useCallback(async (convId: string) => {
    const { data, error } = await supabase
      .from('messages').select('*').eq('conversation_id', convId)
      .order('created_at', { ascending: true })
    if (activeRef.current !== convId) return   // the user has moved to another thread meanwhile
    setThreadLoading(false); setThreadFailed(!!error)
    if (error) return                          // keep what is on screen: a lost request is not an empty chat
    setMessages((data as any) || [])
    // Mark incoming messages as read
    if (userId) {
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
  }, [userId])

  useEffect(() => { if (activeId) { pinnedRef.current = true; loadMessages(activeId).then(() => loadConvos()) } }, [activeId, loadMessages, loadConvos])
  // Only auto-scroll to the newest message when the user is already near the bottom — never
  // yank them up out of history they're re-reading.
  useEffect(() => { if (pinnedRef.current) scrollToBottom() }, [messages, scrollToBottom])

  // Deep-link: /messages?c=<conversation_id> (from a message notification) opens that thread.
  // Read from window (not useSearchParams) so the static page needs no Suspense boundary.
  // The link is used once and then removed from the address: the list reloads on every message, and
  // re-opening it each time pulled people back into this thread after they had moved to another one.
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get('c')
    if (c && convos.some(cv => cv.id === c)) { setActiveId(c); window.history.replaceState(null, '', '/messages') }
  }, [convos])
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
  // A draft belongs to one person: switching threads must never carry it over to somebody else.
  useEffect(() => {
    setConfirmBlock(false); setConfirmDel(null); setMessages([]); setThreadFailed(false); setThreadLoading(!!activeId)
    setText(''); setImgFile(null); setImgPreview(prev => { if (prev) URL.revokeObjectURL(prev); return null })
    if (taRef.current) taRef.current.style.height = 'auto'
  }, [activeId])

  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(liveTopic('messages-rt'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, (payload: any) => {
        // '*' (not just INSERT) so read receipts (read_at) and likes update live too.
        // A deleted row arrives with its id only.
        if (payload.eventType === 'DELETE') setMessages(prev => prev.filter(m => m.id !== payload.old?.id))
        const convId = payload.new?.conversation_id
        if (activeRef.current && convId === activeRef.current) loadMessages(convId)
        loadConvos()
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [userId, loadMessages, loadConvos])

  // Escape closes the New-message modal (backdrop click already does).
  useEffect(() => {
    if (!showNew) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowNew(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showNew])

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

  const startConversation = async (person: Party) => {
    if (!userId) return
    const { id, error } = await openConversation(supabase, userId, person.id)
    if (!id) { toast.error(error || 'Could not start the conversation.'); return }
    setShowNew(false); await loadConvos(); setActiveId(id)
  }

  const toggleBlock = async (person: Party) => {
    setConfirmBlock(false)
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

  const sendMessage = async () => {
    const body = text.trim()
    const convId = activeId, photo = imgFile
    if ((!body && !photo) || !convId || !userId || sending) return
    setSending(true)
    try {
      let imageUrl: string | null = null
      if (photo) {
        const ext = photo.name.split('.').pop()
        const path = `messages/${userId}/${Date.now()}.${ext}`
        const { error: upErr } = await supabase.storage.from('post-images').upload(path, photo)
        if (upErr) throw upErr
        const { data: pub } = supabase.storage.from('post-images').getPublicUrl(path)
        imageUrl = pub.publicUrl
      }
      const { error } = await supabase.from('messages').insert({
        conversation_id: convId, sender_id: userId, content: body, image_url: imageUrl,
      })
      if (error) throw error
      if (activeRef.current !== convId) return   // sent; the open thread is another one now
      // Clear only what was sent: the next message may have been typed while a photo was uploading.
      if (photo && imgRef.current === photo) pickImage(null)
      if ((taRef.current?.value ?? '').trim() === body) {
        setText('')
        // The textarea grows imperatively (onInput sets style.height); clearing the value
        // via state doesn't fire onInput, so snap it back to one row after sending.
        if (taRef.current) taRef.current.style.height = 'auto'
      }
      await loadMessages(convId)
    } catch (e: any) { toast.error(e?.code === '42501' ? CANT_MESSAGE : e?.code === 'P0001' ? e.message : 'Could not send the message.') }
    finally { setSending(false) }
  }

  const pickImage = (file: File | null) => {
    setImgPreview(prev => { if (prev) URL.revokeObjectURL(prev); return null })   // don't leak blobs
    if (!file) { setImgFile(null); return }
    if (!file.type.startsWith('image/')) { toast.error('Please choose an image.'); return }
    if (file.size > 5 * 1024 * 1024) { toast.error('Image must be under 5 MB.'); return }
    setImgFile(file); setImgPreview(URL.createObjectURL(file))
  }

  const deleteMessage = async (m: Message) => {
    const { error } = await supabase.from('messages').delete().eq('id', m.id)
    if (error) { toast.error('Could not delete the message.'); return }
    const photo = m.image_url?.split('/post-images/')[1]
    if (photo) void supabase.storage.from('post-images').remove([decodeURIComponent(photo)])
    if (activeId) loadMessages(activeId)
  }

  // Like / unlike a message (double-click or heart button)
  const toggleMessageLike = async (m: Message) => {
    const newVal = m.liked_at ? null : new Date().toISOString()
    // optimistic update
    setMessages(prev => prev.map(x => x.id === m.id ? { ...x, liked_at: newVal } : x))
    const { error } = await supabase.from('messages').update({ liked_at: newVal }).eq('id', m.id)
    if (error) {
      toast.error('Could not update.')
      if (activeId) loadMessages(activeId) // revert from server
    }
  }

  const other = (c: Conversation): Party => (c.student_id === userId ? c.staff : c.student)
  const isOnline = (p: Party) => onlineIds.has(p.id) && !blocked.has(p.id)
  const activeConvo = convos.find(c => c.id === activeId)

  if (authLoading || loading) {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
        <SiteNavView {...navProps} />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh', color: 'var(--t3)' }}>
          <Loader2 size={20} className="animate-spin" />
        </div>
      </div>
    )
  }

  const showList = !activeId

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <SiteNavView {...navProps} />
      <main style={{ maxWidth: 1000, margin: '0 auto', padding: '20px 16px 32px' }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--t)', marginBottom: 14, letterSpacing: '-0.02em' }}>Messages</h1>

        <div className="msg-shell" style={{
          display: 'flex', height: 'calc(100dvh - 160px - var(--install-h, 0px))', minHeight: 420,
          borderRadius: 16, overflow: 'hidden', border: '1px solid var(--br)', background: 'var(--s2)',
        }}>
          <aside className="msg-sidebar" data-hidden={!showList} style={{
            width: 320, flexShrink: 0, borderRight: '1px solid var(--br)',
            display: 'flex', flexDirection: 'column', minWidth: 0,
          }}>
            <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--br)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
              <span style={{ fontWeight: 700, color: 'var(--t)', fontSize: 14 }}>Conversations</span>
              <RoleGuide role={role || 'student'} />
              {(
                <button onClick={openNew} style={{
                  display: 'flex', alignItems: 'center', gap: 5, padding: '6px 12px',
                  borderRadius: 8, background: 'var(--accent)', color: 'white',
                  border: 'none', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font)',
                }}><Plus size={14} /> New</button>
              )}
            </div>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              {loadError ? (
                <div style={{ padding: 30, textAlign: 'center', color: 'var(--t3)', fontSize: 13.5 }}>
                  <p style={{ marginBottom: 12 }}>Couldn't load your conversations.</p>
                  <button onClick={() => { setLoading(true); loadConvos() }} style={{ padding: '7px 14px', borderRadius: 9, background: 'var(--accent)', color: 'white', border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font)' }}>Try again</button>
                </div>
              ) : convos.length === 0 ? (
                <div style={{ padding: 30, textAlign: 'center', color: 'var(--t3)', fontSize: 13.5 }}>
                  <MessageSquare size={28} style={{ margin: '0 auto 10px', opacity: 0.5 }} />
                  {'No conversations yet. Tap “New” to start a conversation.'}
                </div>
              ) : convos.map(c => {
                const p = other(c)
                return (
                  <button key={c.id} onClick={() => setActiveId(c.id)} style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                    padding: '12px 16px', background: activeId === c.id ? 'var(--s3)' : 'transparent',
                    border: 'none', borderBottom: '1px solid var(--br)', cursor: 'pointer', textAlign: 'left',
                  }}>
                    <Avatar party={p} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div style={{ minWidth: 0, fontWeight: (c as any)._unread ? 800 : 600, color: 'var(--t)', fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.full_name}</div>
                        {isOnline(p) && <OnlineDot />}
                        <span style={{ flex: 1 }} />
                        <span style={{ flexShrink: 0, fontSize: 11, color: (c as any)._unread ? 'var(--accent)' : 'var(--t3)' }}>{relTime(c.updated_at)}</span>
                      </div>
                      <div style={{ fontSize: 12.5, color: (c as any)._unread ? 'var(--t)' : 'var(--t3)', fontWeight: (c as any)._unread ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {c.last_message ? `${c.last_sender_id === userId ? 'You: ' : ''}${c.last_message}` : roleLabel(p.role)}
                      </div>
                    </div>
                    {(c as any)._unread > 0 && (
                      <span style={{
                        minWidth: 20, height: 20, padding: '0 6px', borderRadius: 10,
                        background: 'var(--accent)', color: 'white', fontSize: 11.5, fontWeight: 700,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                      }}>{(c as any)._unread}</span>
                    )}
                  </button>
                )
              })}
            </div>
          </aside>

          <section className="msg-thread" data-hidden={showList} style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            {!activeConvo ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--t3)', fontSize: 14, padding: 20, textAlign: 'center' }}>
                Select a conversation to start chatting.
              </div>
            ) : (
              <>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--br)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, background: 'var(--s2)' }}>
                  <button onClick={() => setActiveId(null)} className="msg-back" style={{ background: 'none', border: 'none', color: 'var(--t2)', cursor: 'pointer', display: 'flex', alignItems: 'center' }}><ArrowLeft size={18} /></button>
                  {/* clicking the person opens their profile */}
                  <Link href={`/profile/${other(activeConvo).id}`} title="View profile" style={{ display: 'flex', alignItems: 'center', gap: 12, textDecoration: 'none', minWidth: 0 }}>
                    <Avatar party={other(activeConvo)} size={36} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingRight: 2 }}>
                        <span style={{ minWidth: 0, fontWeight: 700, color: 'var(--t)', fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{other(activeConvo).full_name}</span>
                        {isOnline(other(activeConvo)) && <OnlineDot />}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--t3)' }}>{roleLabel(other(activeConvo).role)}</div>
                    </div>
                  </Link>
                  {(other(activeConvo).role === 'student' || blocked.has(other(activeConvo).id)) && (
                    <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexShrink: 0 }}>
                      {confirmBlock && <button onClick={() => setConfirmBlock(false)} style={headBtn}>Cancel</button>}
                      <button
                        onClick={() => (confirmBlock || blocked.has(other(activeConvo).id)) ? toggleBlock(other(activeConvo)) : setConfirmBlock(true)}
                        title={blocked.has(other(activeConvo).id) ? 'Unblock' : 'Block this person'}
                        aria-label={blocked.has(other(activeConvo).id) ? 'Unblock' : 'Block this person'}
                        style={{ ...headBtn, ...(confirmBlock ? { background: 'var(--accent-red, #ef4444)', color: 'white', border: '1px solid transparent' } : {}) }}
                      ><Ban size={13} /> {blocked.has(other(activeConvo).id) ? 'Unblock' : confirmBlock ? 'Yes, block' : 'Block'}</button>
                    </span>
                  )}
                </div>

                <div ref={scrollRef}
                  onScroll={e => { const el = e.currentTarget; pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}
                  style={{ flex: 1, overflowY: 'auto', padding: '18px 16px', display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>
                  {threadLoading ? (
                    <div style={{ margin: 'auto', color: 'var(--t3)' }}><Loader2 size={18} className="animate-spin" /></div>
                  ) : messages.length === 0 && threadFailed ? (
                    <div style={{ margin: 'auto', color: 'var(--t3)', fontSize: 13.5 }}>
                      Could not load the messages.{' '}
                      <button onClick={() => { setThreadLoading(true); if (activeId) void loadMessages(activeId) }} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', fontSize: 'inherit', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)' }}>Try again</button>
                    </div>
                  ) : messages.length === 0 ? (
                    <div style={{ margin: 'auto', color: 'var(--t3)', fontSize: 13.5 }}>No messages yet. Say hello 👋</div>
                  ) : messages.map((m, i) => {
                    const mine = m.sender_id === userId
                    const showDay = i === 0 || new Date(messages[i - 1].created_at).toDateString() !== new Date(m.created_at).toDateString()
                    return (
                      <div key={m.id}>
                        {showDay && (
                          <div style={{ textAlign: 'center', margin: '10px 0 8px' }}>
                            <span style={{ padding: '3px 12px', borderRadius: 20, background: 'var(--s2)', border: '1px solid var(--br)', fontSize: 11, color: 'var(--t3)' }}>{dayLabel(m.created_at)}</span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                          {mine && (confirmDel === m.id ? (
                            <span style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                              <button onClick={() => { deleteMessage(m); setConfirmDel(null) }} style={{ background: 'var(--accent-red, #ef4444)', border: 'none', color: 'white', borderRadius: 7, fontSize: 10.5, fontWeight: 700, padding: '3px 8px', cursor: 'pointer' }}>Delete</button>
                              <button onClick={() => setConfirmDel(null)} title="Cancel" style={{ background: 'var(--s3)', border: '1px solid var(--br)', color: 'var(--t3)', borderRadius: 7, fontSize: 11, padding: '3px 6px', cursor: 'pointer' }}>✕</button>
                            </span>
                          ) : (
                            <button onClick={() => setConfirmDel(m.id)} title="Delete" className="msg-del" style={{ background: 'none', border: 'none', color: 'var(--t3)', cursor: 'pointer', padding: 4, display: 'flex', flexShrink: 0 }}><Trash2 size={13} /></button>
                          ))}
                          <div
                            onDoubleClick={() => toggleMessageLike(m)}
                            title="Double-click to like"
                            style={{
                            position: 'relative',
                            maxWidth: '72%', padding: m.image_url ? 4 : '9px 14px 7px', borderRadius: 18,
                            background: mine ? 'var(--accent)' : 'var(--s3)', color: mine ? 'white' : 'var(--t)',
                            fontSize: 14.5, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                            borderBottomRightRadius: mine ? 5 : 18, borderBottomLeftRadius: mine ? 18 : 5,
                            cursor: 'pointer',
                            marginBottom: m.liked_at ? 8 : 0,
                          }}>
                            {m.image_url && (
                              <img src={m.image_url} alt="" onLoad={() => { if (pinnedRef.current) scrollToBottom() }} style={{ maxWidth: '100%', maxHeight: 280, borderRadius: 14, display: 'block', marginBottom: m.content ? 6 : 0 }} />
                            )}
                            {m.content && <span style={{ padding: m.image_url ? '0 8px' : 0, display: 'block' }}>{m.content}</span>}
                            <span style={{ display: 'block', fontSize: 10, opacity: 0.6, marginTop: 3, textAlign: mine ? 'right' : 'left', padding: m.image_url ? '0 8px' : 0 }}>{clockTime(m.created_at)}</span>
                            {m.liked_at && (
                              <div style={{
                                position: 'absolute', bottom: -10, [mine ? 'left' : 'right']: 8,
                                background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 12,
                                padding: '1px 5px', display: 'flex', alignItems: 'center',
                              }}>
                                <Heart size={11} fill="var(--accent-red)" color="var(--accent-red)" />
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                  {(() => {
                    // "Seen" under the last message I sent, once the other party has read it (Teams/iMessage style).
                    const lastMine = [...messages].reverse().find(m => m.sender_id === userId)
                    if (lastMine && lastMine.read_at) return (
                      <div style={{ alignSelf: 'flex-end', display: 'flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 600, color: '#4a9eff', marginTop: 3, marginRight: 2 }}>
                        <CheckCheck size={13} /> Seen
                      </div>
                    )
                    return null
                  })()}
                </div>

                {blocked.has(other(activeConvo).id) ? (
                  <div style={{ borderTop: '1px solid var(--br)', flexShrink: 0, background: 'var(--s2)', padding: '16px', textAlign: 'center', color: 'var(--t3)', fontSize: 13 }}>
                    You blocked this person. Unblock them to send a message.
                  </div>
                ) : (
                <div style={{ borderTop: '1px solid var(--br)', flexShrink: 0, background: 'var(--s2)' }}>
                  {imgPreview && (
                    <div style={{ position: 'relative', display: 'inline-block', margin: '12px 0 0 16px' }}>
                      <img src={imgPreview} alt="" style={{ maxHeight: 120, borderRadius: 10, border: '1px solid var(--br)' }} />
                      <button onClick={() => pickImage(null)} style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24, borderRadius: 7, background: 'rgba(0,0,0,0.6)', border: 'none', color: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={14} /></button>
                    </div>
                  )}
                  <div style={{ padding: '12px 16px', display: 'flex', gap: 10, alignItems: 'flex-end' }}>
                    <label style={{ width: 40, height: 40, borderRadius: '50%', flexShrink: 0, cursor: 'pointer', background: 'var(--s3)', border: '1px solid var(--br)', color: 'var(--t2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Send image">
                      <ImageIcon size={17} />
                      <input type="file" accept="image/*" onChange={e => { pickImage(e.target.files?.[0] || null); e.currentTarget.value = '' }} style={{ display: 'none' }} />
                    </label>
                    <textarea
                      ref={taRef}
                      value={text}
                      onChange={e => setText(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() } }}
                      onInput={e => { const t = e.currentTarget; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 120) + 'px' }}
                      placeholder="Type a message..."
                      maxLength={4000}
                      dir="auto"
                      rows={1}
                      style={{ flex: 1, minWidth: 0, background: 'var(--s3)', border: '1px solid var(--br)', borderRadius: 18, padding: '10px 16px', color: 'var(--t)', fontSize: 14, fontFamily: 'var(--font)', outline: 'none', resize: 'none', maxHeight: 120, overflowY: 'auto', lineHeight: 1.4, boxSizing: 'border-box' }}
                    />
                    <button onClick={sendMessage} disabled={(!text.trim() && !imgFile) || sending} style={{ width: 42, height: 42, borderRadius: '50%', flexShrink: 0, border: 'none', background: (text.trim() || imgFile) ? 'var(--accent)' : 'var(--s3)', color: (text.trim() || imgFile) ? 'white' : 'var(--t3)', cursor: (text.trim() || imgFile) ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}</button>
                  </div>
                </div>
                )}
              </>
            )}
          </section>
        </div>
      </main>

      {showNew && (
        <div onClick={() => setShowNew(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: 'min(420px,100%)', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 18, padding: 22, maxHeight: '70vh', overflowY: 'auto' }}>
            <h2 style={{ fontSize: 17, fontWeight: 800, color: 'var(--t)', marginBottom: 4 }}>New message</h2>
            <p style={{ fontSize: 13, color: 'var(--t3)', marginBottom: 12 }}>
              Message anyone on AIU Vanguard — students, course TAs and staff.
            </p>
            <input
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder="Search by name..."
              autoFocus
              style={{
                width: '100%', boxSizing: 'border-box', marginBottom: 12,
                background: 'var(--s3)', border: '1px solid var(--br)',
                borderRadius: 10, padding: '10px 14px', color: 'var(--t)',
                fontSize: 13.5, fontFamily: 'var(--font)', outline: 'none',
              }}
            />
            {(() => {
              if (!people) return <div style={{ display: 'flex', justifyContent: 'center', padding: 24, color: 'var(--t3)' }}><Loader2 size={18} className="animate-spin" /></div>
              const q = searchQ.trim().toLowerCase()
              const shown = people.filter(p => (p.full_name || '').toLowerCase().includes(q))
              if (shown.length === 0) return <p style={{ color: 'var(--t3)', fontSize: 13, textAlign: 'center', padding: '10px 0' }}>No one found.</p>
              return shown.map(s => (
              <button key={s.id} onClick={() => startConversation(s)} style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '12px', borderRadius: 12, background: 'var(--s3)', border: '1px solid var(--br)', cursor: 'pointer', marginBottom: 8, textAlign: 'left' }}>
                <Avatar party={s} size={40} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingRight: 2 }}>
                    <span style={{ minWidth: 0, fontWeight: 600, color: 'var(--t)', fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.full_name}</span>
                    {isOnline(s) && <OnlineDot />}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--t3)' }}>
                    {s.role === 'student' && taMap[s.id]?.length
                      ? `TA — ${taMap[s.id].join(', ')}`
                      : roleLabel(s.role) + (taMap[s.id]?.length ? ` · ${taMap[s.id].join(', ')}` : '')}
                  </div>
                </div>
              </button>
              ))
            })()}
          </div>
        </div>
      )}

      <style jsx>{`
        .msg-del { opacity: 0.4; transition: opacity 0.15s; }
        .msg-del:hover { opacity: 1; }
        @media (min-width: 768px) {
          .msg-sidebar[data-hidden="true"], .msg-thread[data-hidden="true"] { display: flex !important; }
          .msg-back { display: none !important; }
        }
        @media (max-width: 767px) {
          .msg-sidebar { width: 100% !important; border-right: none !important; }
          .msg-sidebar[data-hidden="true"] { display: none !important; }
          .msg-thread[data-hidden="true"] { display: none !important; }
        }
      `}</style>
    </div>
  )
}

const headBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 10px', borderRadius: 8, background: 'var(--s3)', border: '1px solid var(--br)', color: 'var(--t2)', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font)' }
