'use client'
// src/components/ui/NotificationBell.tsx
// ───────────────────────────────────────────────────────────
// Bell icon + unread badge + dropdown list of notifications.
// Data/realtime/sound live in the TAB-WIDE store (src/lib/notificationStore) so navigating
// between pages never refetches, resubscribes, or re-plays sounds — Twitter/Canvas style.
// This component is just the UI: badge, shake, dropdown, deep links, mark-as-read.
// ───────────────────────────────────────────────────────────
import { useEffect, useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createPortal } from 'react-dom'
import { createClient } from '@/lib/supabase/client'
import { Z } from '@/lib/z'
import { Bell, Heart, MessageCircle, CornerUpLeft, Mail, Trash2, Megaphone, Award, GraduationCap, BookOpen, UserCog, ClipboardList, Sparkles, Hourglass, ShieldAlert, ArrowLeft } from 'lucide-react'
import { playOpeningVoice } from '@/lib/sound'
import { UPDATE } from '@/lib/data/updates'
import { useUserStore } from '@/lib/store'
import { useUniversityOpen } from '@/lib/university'
import {
  type Notif, getNotifications, isBadgeSeen, markBadgeSeen, notificationsLoaded,
  subscribeNotifications, ensureNotifications, reloadNotifications, removeNotificationLocal,
  hasOlderNotifications, loadOlderNotifications, voiceKey, freshWelcome, onScreen,
} from '@/lib/notificationStore'
import { Skeleton } from '@/components/ui/Skeleton'
import { NightSky } from '@/components/ui/NightSky'

const AI_CREDIT_TEXT = 'رصيد الـ AI المدفوع خلص. الموقع شغال على المجاني لحد ما تشحن. دوس هنا للشحن.'

const SECURITY_TEXT = (meta?: string | null) => meta === 'ai_cap'
  ? 'The paid AI answered 800 questions today, far more than usual, so the free AI answers until tomorrow. Tap to check your usage.'
  : meta?.startsWith('google:')
  ? `The Google account ${meta.slice(7)} can now sign in to your account. Not yours? Disconnect it in Settings.`
  : 'Your password was changed. If that was not you, tell Yousef Elserafy, the site owner, now.'

const EMAIL_DOWN_TEXT = (why?: string | null) => why === 'ip'
  ? 'إيميلات الموقع واقفة: Brevo قافل على عناوين السيرفر. دوس هنا واقفل خاصية حظر العناوين.'
  : why === '429'
  ? 'جزء من إيميلات الموقع ماوصلش: إيميلات كتير خرجت في نفس اللحظة، أو حد اليوم في Brevo خلص. الإشعارات جوه الموقع شغالة عادي.'
  : why === 'network'
  ? 'جزء من إيميلات الموقع ماوصلش: Brevo ماردش علينا. الإشعارات جوه الموقع شغالة عادي.'
  : 'إيميلات الموقع واقفة ومش بتوصل للطلبة. دوس هنا وراجع حساب Brevo.'

// Never by itself, only for a big update: a new id and dates here switch it on again.
// This time: the first posts for the students came out on 25 December, and nobody was used to looking
// at the bell. It swings and sends a blue light left and right through the top bar until it is opened once
// on that device, then it is the normal bell again.
const GLOW = { id: 'posts-2026-12-25', since: Date.parse('2026-12-24T23:40:00Z'), until: Date.parse('2027-01-02T00:00:00Z') }
const GLOW_KEY = 'aiu-bell-glow'

// Notices from the system itself: Arabic, no person's name in front.
const isNotice = (n: Notif) => n.meta === 'ai_credit' || n.type === 'email_down'
// News with nobody behind it: the sentence stands alone.
const noName = (n: Notif) => isNotice(n) || ['welcome', 'new_course', 'new_semester', 'post_approved', 'post_rejected', 'security'].includes(n.type)
  || (!n.actor_id && ['course_assigned', 'role_changed', 'promotion'].includes(n.type))
const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : '')

const typeText = (t: string, meta?: string | null, hasActor = true) => {
  switch (t) {
    case 'like': return 'liked your post'
    case 'comment': return 'commented on your post'
    case 'reply': return 'replied to your comment'
    case 'message': return meta === 'ai_credit' ? AI_CREDIT_TEXT : 'sent you a message'
    case 'post': case 'student_post': return 'shared a new post'
    case 'post_pending': return 'wants to post in the community. Read it and approve it.'
    case 'university_mismatch': return `connected the university account ${meta || ''}, but that number does not match the student IDs here. Search for it in People.`
    case 'post_approved': return 'Your post was approved. Everyone can see it now 🎉'
    case 'security': return SECURITY_TEXT(meta)
    case 'post_rejected': return `Your post was not approved${meta ? `: ${meta}` : '.'}`
    case 'promotion': return `${hasActor ? 'promoted you to' : 'You are now'} ${meta ? cap(meta) : 'a new role'} 🎉`
    case 'role_changed': return `${hasActor ? 'changed your role to' : 'Your role is now'} ${cap(meta) || 'Student'}`
    case 'new_course': return `New course open for enrollment: ${meta || ''}`
    case 'new_semester': return `New semester added: ${meta || ''}`
    case 'spider_reply': return `answered the spider: ${meta || ''}`
    case 'teach_request': return `requested to teach ${meta || 'a course'}`
    case 'teach_approved': return `approved your request to teach ${meta || ''}`.trim()
    case 'teach_rejected': return `declined your request to teach ${meta || ''}`.trim()
    case 'course_assigned': return hasActor ? `assigned you to ${meta || 'a course'}` : `New on AIU Vanguard: ${meta || 'a course'}`
    case 'email_down': return EMAIL_DOWN_TEXT(meta)
    case 'enroll_removed': return `removed you from ${meta || 'a course'}`
    case 'enroll_moved': return `moved you to ${meta || 'another course'}`
    case 'enroll_updated': return `updated your enrollment in ${meta || 'a course'}`
    case 'profile_updated': return 'updated your account details'
    case 'material': return `added new material in ${meta || 'your course'}`
    case 'grade_released': return `released your grade in ${meta || 'a course'}`
    case 'assignment': return `posted a new assignment in ${meta || 'a course'}`
    case 'welcome': return 'Welcome to AIU Vanguard! 🎉 Tap to explore your dashboard.'
    default: return 'interacted with you'
  }
}

const typeIcon = (t: string) => {
  switch (t) {
    case 'like': return <Heart size={13} fill="var(--accent-red)" color="var(--accent-red)" />
    case 'comment': return <MessageCircle size={13} color="var(--accent)" />
    case 'reply': return <CornerUpLeft size={13} color="var(--accent)" />
    case 'message': return <Mail size={13} color="#10b981" />
    case 'email_down': return <Mail size={13} color="#ef4444" />
    case 'post': case 'student_post': return <Megaphone size={13} color="var(--accent)" />
    case 'post_pending': case 'university_mismatch': return <Hourglass size={13} color="#f59e0b" />
    case 'security': return <ShieldAlert size={13} color="#f59e0b" />
    case 'post_approved': return <Megaphone size={13} color="#10b981" />
    case 'post_rejected': return <Megaphone size={13} color="#ef4444" />
    case 'promotion': return <Award size={13} color="#f59e0b" />
    case 'role_changed': return <UserCog size={13} color="var(--accent)" />
    case 'new_course': return <BookOpen size={13} color="#10b981" />
    case 'new_semester': return <GraduationCap size={13} color="#10b981" />
    case 'spider_reply': return <CornerUpLeft size={13} color="var(--accent)" />
    case 'teach_request': return <GraduationCap size={13} color="#f59e0b" />
    case 'teach_approved': return <GraduationCap size={13} color="#10b981" />
    case 'teach_rejected': return <GraduationCap size={13} color="#ef4444" />
    case 'course_assigned': return <BookOpen size={13} color="var(--accent)" />
    case 'enroll_removed': return <BookOpen size={13} color="#ef4444" />
    case 'enroll_moved': return <BookOpen size={13} color="#f59e0b" />
    case 'enroll_updated': return <BookOpen size={13} color="var(--accent)" />
    case 'profile_updated': return <UserCog size={13} color="var(--accent)" />
    case 'material': return <BookOpen size={13} color="var(--accent)" />
    case 'grade_released': return <Award size={13} color="#10b981" />
    case 'assignment': return <ClipboardList size={13} color="#8b5cf6" />
    case 'welcome': return <Sparkles size={13} color="#f59e0b" />
    default: return null
  }
}

function relTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  // Past a week, show a real date instead of an ever-growing day count.
  return new Date(iso).toLocaleDateString('en-EG', { month: 'short', day: 'numeric' })
}

export function NotificationBell() {
  const router = useRouter()
  const supabase = createClient()
  const [open, setOpen] = useState(false)
  const [shake, setShake] = useState(false)
  const [older, setOlder] = useState(false)
  const [mayGlow, setMayGlow] = useState(false)
  const [top, setTop] = useState(62)
  const [, force] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // Portal target captured once on the client — avoids re-reading document.body each render
  const [portalEl, setPortalEl] = useState<HTMLElement | null>(null)
  useEffect(() => { setPortalEl(document.body) }, [])

  // Tab-wide store is the single source of truth (fetch/realtime/sound live there).
  const items = getNotifications()
  // However often the update was sent, it is one card: on top until it is opened, then in its own place.
  const updates = items.filter(n => n.type === 'system_update')
  const update = updates.find(n => !n.read_at) ?? updates[0]
  const others = items.filter(n => n.type !== 'system_update' || n === update)
  const shown = update && !update.read_at ? [update, ...others.filter(n => n !== update)] : others
  const unreadItems = shown.filter(n => !n.read_at).length
  const badge = isBadgeSeen() ? 0 : shown.filter(n => !n.read_at && !onScreen(n)).length   // not the chat being read right now
  const university = useUniversityOpen(open && !!update)
  const glow = mayGlow && !open && items.some(n => n.type === 'post' && !n.read_at && Date.parse(n.created_at) >= GLOW.since)
  useEffect(() => {
    try { setMayGlow(Date.now() < GLOW.until && localStorage.getItem(GLOW_KEY) !== GLOW.id) } catch {}   // storage closed: no light
  }, [])
  // The light lives in the top bar itself, behind the buttons: where it starts, and how far it goes each way.
  const [beam, setBeam] = useState<{ bar: HTMLElement; x: number; left: number; right: number } | null>(null)
  useEffect(() => {
    const bar = glow ? wrapRef.current?.closest('nav') : null
    if (!bar) { setBeam(null); return }
    const measure = () => {
      const b = bar.getBoundingClientRect(), r = wrapRef.current!.getBoundingClientRect(), x = r.left + r.width / 2 - b.left
      setBeam({ bar, x, left: Math.max(x - 440, 30), right: Math.min(x + 440, b.width - 30) })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [glow])

  useEffect(() => {
    const unsub = subscribeNotifications((event) => {
      force(x => x + 1)
      if (event === 'fresh') { // a genuinely new notification arrived (sound already played)
        setShake(true)
        setTimeout(() => setShake(false), 600)
      }
    })
    void ensureNotifications() // idempotent — starts once per tab, survives navigation
    return unsub
  }, [])

  // The one voice heard on opening the site, once per device:
  //   • first ever sign-in → the welcome fanfare (only while the account is new, so a second phone
  //     months later does not play it);
  //   • otherwise an unread system update → "Attention survivor, the system has been updated", once for the
  //     whole update: rewriting the notice or sending it again stays silent.
  // A new student never hears both: while the welcome is fresh, the update stays silent.
  const alerts = useUserStore(st => st.settings.notifications !== false)
  useEffect(() => {
    if (!alerts) return
    const w = freshWelcome(items)
    if (w) {
      if (!w.read_at) playOpeningVoice('welcome', voiceKey(w))
      return
    }
    const u = items.find(n => n.type === 'system_update' && !n.read_at)
    if (u) playOpeningVoice('notify', voiceKey(u))
  }, [items, alerts])

  // Keep the panel right under the bell: the install bar above the menu pushes the bell down until you scroll.
  useEffect(() => {
    if (!open) return
    const place = () => { const r = wrapRef.current?.getBoundingClientRect(); if (r) setTop(Math.round(r.bottom + 11)) }
    place()
    window.addEventListener('scroll', place, { passive: true }); window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place); window.removeEventListener('resize', place) }
  }, [open])

  // Close dropdown on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node
      // dropdown is portaled to <body>, so it's outside wrapRef — check both
      if (!wrapRef.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  // The rows behind one line of the list: all the update notices, or just this one.
  const same = (n: Notif) => n.type === 'system_update' ? updates.map(u => u.id) : [n.id]

  const openNotif = async (n: Notif) => {
    // mark this one read
    if (!n.read_at) {
      await supabase.from('notifications').update({ read_at: new Date().toISOString() }).in('id', same(n)).is('read_at', null)
    }
    setOpen(false)
    const reload = () => { void reloadNotifications() }
    // Already on that feed: a new #… does not reload the page, so ask it to show the post.
    const feed = (path: string, what: string) => {
      if (location.pathname.toLowerCase() === path.toLowerCase()) window.dispatchEvent(new CustomEvent('aiu-open-post', { detail: what }))
      else router.push(`${path}#${what === 'review' ? what : `post-${what}`}`)
    }
    // deep link to the source
    if (n.type === 'teach_request') { router.push('/admin'); reload(); return }
    if (['teach_approved','teach_rejected','course_assigned','enroll_removed','enroll_moved','enroll_updated','profile_updated','promotion','role_changed'].includes(n.type)) {
      router.push('/dashboard'); reload(); return
    }
    if (n.type === 'material') {
      const course = (n as any).meta
      router.push(course ? `/courses/${String(course).toLowerCase()}/modules` : '/dashboard')
      reload(); return
    }
    if (n.type === 'grade_released' || n.type === 'assignment') {
      const course = n.meta
      router.push(course ? `/courses/${String(course).toLowerCase()}/assignments` : '/dashboard')
      reload(); return
    }
    if (n.type === 'welcome') { router.push('/dashboard'); reload(); return }
    if (n.type === 'university_mismatch') { router.push('/admin/people'); reload(); return }
    if (n.type === 'security') {
      if (n.meta === 'ai_cap') window.open('https://platform.claude.com/usage', '_blank', 'noopener')
      else router.push('/settings')
      reload(); return
    }
    if (n.type === 'post_pending') { feed('/community', 'review'); reload(); return }
    if (n.type === 'system_update') { router.push('/updates'); reload(); return }
    if (n.type === 'new_course') { const code = (n.meta || '').split(':')[0].trim().toLowerCase(); router.push(code ? `/courses/${code}` : '/courses'); reload(); return }
    if (n.type === 'spider_reply') { window.dispatchEvent(new Event('aiu-open-spider')); if (location.pathname !== '/dashboard') router.push('/dashboard#spider'); reload(); return }
    if (n.type === 'new_semester') { router.push('/courses'); reload(); return }
    if (n.type === 'email_down') { window.open(n.meta === 'ip' ? 'https://app.brevo.com/security/authorised_ips' : 'https://app.brevo.com', '_blank', 'noopener'); reload(); return }
    if (n.type === 'message' && n.meta === 'ai_credit') { window.open('https://platform.claude.com/settings/billing', '_blank', 'noopener'); reload(); return }
    if (n.type === 'message') {
      // Already on Messages: a new ?c= does not reload the page, so ask it to open the chat.
      if (n.conversation_id && location.pathname === '/messages') window.dispatchEvent(new CustomEvent('aiu-open-chat', { detail: n.conversation_id }))
      else router.push(n.conversation_id ? `/messages?c=${n.conversation_id}` : '/messages')
    }
    else if (n.post_id) {
      const course = n.post?.course_tag
      feed(course ? `/community/${course}` : '/community', n.post_id)
    }
    else router.push('/community')
    reload()
  }

  // Delete a single notification (with optimistic removal)
  const deleteNotif = async (e: React.MouseEvent, n: Notif) => {
    e.stopPropagation() // don't trigger openNotif
    const ids = same(n)
    ids.forEach(removeNotificationLocal)
    const { error } = await supabase.from('notifications').delete().in('id', ids)
    if (error) void reloadNotifications()   // not deleted: put it back on screen
  }

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next) {
      markBadgeSeen() // clear the red badge, but keep items highlighted until clicked
      if (glow) { setMayGlow(false); try { localStorage.setItem(GLOW_KEY, GLOW.id) } catch {} }
    }
  }

  // Mark every unread notification read in one tap.
  const markAllRead = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session?.user?.id
    if (!uid) return
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', uid).is('read_at', null)
    void reloadNotifications()
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <button
        onClick={toggle}
        aria-label="Notifications" aria-expanded={open}
        className={glow ? 'bell-glow' : shake ? 'bell-shake' : ''}
        style={{
          position: 'relative', width: 38, height: 38, borderRadius: 10,
          background: 'var(--s2)', border: '1px solid var(--br)', color: 'var(--t2)',
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <span className="bell-icon"><Bell size={17} /></span>
        {badge > 0 && (
          <span style={{
            position: 'absolute', top: -5, right: -5, minWidth: 18, height: 18, padding: '0 5px',
            borderRadius: 9, background: 'var(--accent-red)', color: 'white',
            fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: '2px solid var(--bg)',
          }}>{badge > 9 ? '9+' : badge}</span>
        )}
      </button>

      {beam && createPortal(
        <span className="bell-light" aria-hidden style={{ '--x': `${beam.x}px`, '--l': `${beam.left}px`, '--r': `${beam.right}px` } as React.CSSProperties}><i /></span>,
        beam.bar,
      )}

      {open && portalEl && createPortal(
        <div ref={panelRef} style={{
          position: 'fixed', top, right: 16, zIndex: Z.dropdown,
          width: 'min(360px, calc(100vw - 32px))', maxHeight: `min(72vh, 460px, calc(100dvh - ${top + 12}px))`, overflowY: 'auto',
          background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 14,
          boxShadow: '0 12px 40px rgba(0,0,0,0.45)',
          animation: 'notifIn 0.16s ease-out',
        }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--br)', position: 'sticky', top: 0, background: 'var(--s2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, zIndex: 1 }}>
            <span style={{ fontWeight: 700, color: 'var(--t)', fontSize: 14 }}>Notifications</span>
            {unreadItems > 0 && (
              <button onClick={markAllRead} className="btn-link" style={{ margin: '-10px -6px', fontSize: 12.5 }}>
                Mark all read
              </button>
            )}
          </div>
          {!notificationsLoaded() ? (
            <div style={{ padding: 8 }}>
              {[0, 1, 2].map(i => (
                <div key={i} style={{ display: 'flex', gap: 11, padding: '10px 8px' }}>
                  <Skeleton w={38} h={38} radius="50%" />
                  <div style={{ flex: 1 }}>
                    <Skeleton w="80%" h={12} radius={6} style={{ marginBottom: 8 }} />
                    <Skeleton w="35%" h={10} radius={6} />
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div style={{ padding: '34px 20px', textAlign: 'center', color: 'var(--t3)', fontSize: 13.5 }}>
              <Bell size={26} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div>No notifications yet.</div>
            </div>
          ) : shown.map(n => n.type === 'system_update' ? (
            <div key={n.id} dir="rtl" className="nf-sky" data-new={n.read_at ? undefined : ''} onClick={() => openNotif(n)}>
              <NightSky w={340} h={150} stars={46} />
              <div className="nf-in">
                <b>{UPDATE.title}</b>
                <span>{UPDATE.short}{university && ` ${UPDATE.university.notice}`}</span>
                <div className="nf-foot">
                  <button className="nf-go">{UPDATE.open} <ArrowLeft size={13} /></button>
                  <time dir="ltr">{relTime(n.created_at)}</time>
                  <button onClick={(e) => deleteNotif(e, n)} title="Delete notification" aria-label="Delete notification" className="notif-del"
                    style={{ background: 'none', border: 'none', color: '#c3bfe6', cursor: 'pointer', padding: 12, marginBlock: -8, marginInlineStart: 'auto', marginInlineEnd: -8, display: 'flex', borderRadius: 10, opacity: 0.75 }}><Trash2 size={15} /></button>
                </div>
              </div>
            </div>
          ) : (
            <div
              key={n.id}
              role="button" tabIndex={0}
              onClick={() => openNotif(n)}
              onKeyDown={e => {
                if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return   // the trash button answers for itself
                e.preventDefault(); void openNotif(n)
              }}
              style={{
                display: 'flex', alignItems: 'flex-start', gap: 11, width: '100%',
                padding: '12px 16px', textAlign: 'left', cursor: 'pointer', outlineOffset: -2,
                background: n.read_at ? 'transparent' : 'var(--accent-bg, rgba(224,38,75,0.08))',
                borderBottom: '1px solid var(--br)',
              }}
            >
              <div style={{
                width: 38, height: 38, borderRadius: '50%', flexShrink: 0, overflow: 'hidden',
                background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
                display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 700, fontSize: 15,
              }}>
                {n.actor?.avatar_url
                  ? <img src={n.actor.avatar_url} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : n.actor?.full_name ? n.actor.full_name[0].toUpperCase() : <span style={{ fontSize: 11, fontWeight: 800 }}>AIU</span>}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, color: 'var(--t)', lineHeight: 1.4 }}>
                  {!noName(n) && (
                    <><span style={{ fontWeight: 700 }}>{n.actor?.full_name || 'Someone'}</span>{' '}</>
                  )}
                  <span dir={isNotice(n) ? 'rtl' : undefined} style={{ display: isNotice(n) ? 'block' : undefined, color: n.type === 'welcome' ? 'var(--t)' : 'var(--t2)', fontWeight: n.type === 'welcome' ? 700 : 400 }}>{typeText(n.type, n.meta, !!n.actor_id)}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                  {n.meta === 'ai_credit' ? <Sparkles size={13} color="#f59e0b" /> : typeIcon(n.type)}
                  <span style={{ fontSize: 11.5, color: 'var(--t3)' }}>{relTime(n.created_at)}</span>
                </div>
              </div>
              {!n.read_at && (
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--accent)', flexShrink: 0, marginTop: 6 }} />
              )}
              <button
                onClick={(e) => deleteNotif(e, n)}
                title="Delete notification" aria-label="Delete notification"
                className="notif-del"
                style={{
                  background: 'none', border: 'none', color: 'var(--t3)', cursor: 'pointer',
                  padding: 12, margin: '-4px -8px -8px', display: 'flex', flexShrink: 0, borderRadius: 10,
                }}
              ><Trash2 size={15} /></button>
            </div>
          ))}
          {notificationsLoaded() && hasOlderNotifications() && (
            <button disabled={older} onClick={async () => { setOlder(true); await loadOlderNotifications(); setOlder(false) }}
              data-flat className="btn-link" style={{ width: '100%', justifyContent: 'center', padding: 12, opacity: 1, outlineOffset: -2 }}>
              {older ? 'Loading…' : 'Show older'}
            </button>
          )}
        </div>,
        portalEl
      )}

      <style jsx>{`
        @keyframes notifIn {
          from { opacity: 0; transform: translateY(-6px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes bellShake {
          0%, 100% { transform: rotate(0); }
          15% { transform: rotate(12deg); }
          30% { transform: rotate(-10deg); }
          45% { transform: rotate(8deg); }
          60% { transform: rotate(-6deg); }
          75% { transform: rotate(4deg); }
          90% { transform: rotate(-2deg); }
        }
        @media (hover: hover) { .notif-del:hover { opacity: 1 !important; color: var(--accent-red, #ef4444) !important; } }
        .bell-icon { display: flex; }
        .bell-glow .bell-icon { animation: bellSwing 1.3s ease-in-out infinite; transform-origin: 50% 2px; }
        .bell-light { position: absolute; inset: 0; z-index: -1; overflow: hidden; pointer-events: none; }
        .bell-light i {
          position: absolute; top: 0; bottom: 0; left: -170px; width: 340px;
          background:
            radial-gradient(50% 2px at 50% 100%, #bfe3ff, rgba(74,168,255,0.9) 45%, transparent),
            radial-gradient(50% 95% at 50% 100%, rgba(90,180,255,0.95), rgba(40,130,255,0.6) 38%, rgba(30,110,255,0.18) 70%, transparent);
          animation: bellLight 2.6s ease-in-out infinite;
        }
        @keyframes bellLight {
          0%, 100% { transform: translateX(var(--l)); }
          50% { transform: translateX(var(--r)); }
        }
        @keyframes bellSwing {
          0%, 82%, 100% { transform: rotate(0); }
          8% { transform: rotate(34deg); }
          20% { transform: rotate(-32deg); }
          32% { transform: rotate(28deg); }
          44% { transform: rotate(-24deg); }
          56% { transform: rotate(16deg); }
          68% { transform: rotate(-9deg); }
        }
        @media (prefers-reduced-motion: reduce) {
          .bell-glow .bell-icon, .bell-light i { animation: none; }
          .bell-light i { transform: translateX(var(--x)); }
        }
        .bell-shake {
          animation: bellShake 0.6s ease-in-out;
          transform-origin: 50% 4px;
        }
      `}</style>
    </div>
  )
}

