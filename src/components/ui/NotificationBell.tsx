'use client'
// src/components/ui/NotificationBell.tsx
// ───────────────────────────────────────────────────────────
// Bell icon + unread badge + dropdown list of notifications.
// Data/realtime/sound live in the TAB-WIDE store (src/lib/notificationStore) so navigating
// between pages never refetches, resubscribes, or re-plays sounds — Twitter/Canvas style.
// This component is just the UI: badge, shake, dropdown, deep links, mark-as-read.
// ───────────────────────────────────────────────────────────
import { Fragment, useEffect, useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createPortal } from 'react-dom'
import { createClient } from '@/lib/supabase/client'
import { Z } from '@/lib/z'
import { Bell, Heart, MessageCircle, CornerUpLeft, Mail, Trash2, Megaphone, Award, GraduationCap, BookOpen, UserCog, ClipboardList, Sparkles, Hourglass, ShieldAlert, ArrowLeft, CheckCheck, type LucideIcon } from 'lucide-react'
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

// Never by itself, only for a big update: a new id and date here switch it on again, for everybody. The bell swings
// and sends a blue light left and right through the top bar until it is opened once on that device. After that a
// message is only the sound and one swing.
const GLOW = { id: 'app-2026-12-25', until: Date.parse('2027-01-03T00:00:00Z') }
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

const RED = '#dc2f4f', GREEN = '#0e9f6e', AMBER = '#c97a06', VIOLET = '#7c5cf0', BLUE = '#3b74e8'
/** The small sign on the corner of the picture: what kind of news this is. */
const SIGN: Record<string, [LucideIcon, string]> = {
  like: [Heart, RED], comment: [MessageCircle, BLUE], reply: [CornerUpLeft, BLUE], spider_reply: [CornerUpLeft, BLUE],
  message: [Mail, GREEN], email_down: [Mail, RED],
  post: [Megaphone, VIOLET], student_post: [Megaphone, VIOLET], post_approved: [Megaphone, GREEN], post_rejected: [Megaphone, RED],
  post_pending: [Hourglass, AMBER], university_mismatch: [Hourglass, AMBER], security: [ShieldAlert, AMBER],
  promotion: [Award, AMBER], role_changed: [UserCog, VIOLET], profile_updated: [UserCog, VIOLET],
  new_course: [BookOpen, GREEN], new_semester: [GraduationCap, GREEN],
  teach_request: [GraduationCap, AMBER], teach_approved: [GraduationCap, GREEN], teach_rejected: [GraduationCap, RED],
  course_assigned: [BookOpen, VIOLET], enroll_removed: [BookOpen, RED], enroll_moved: [BookOpen, AMBER], enroll_updated: [BookOpen, VIOLET],
  material: [BookOpen, VIOLET], grade_released: [Award, GREEN], assignment: [ClipboardList, VIOLET], welcome: [Sparkles, AMBER],
}
const signOf = (n: Notif) => n.meta === 'ai_credit' ? [Sparkles, AMBER] as const : SIGN[n.type]

/** The heading a notification stands under. */
function dayOf(iso: string): string {
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0)
  const at = Date.parse(iso)
  return at >= midnight.getTime() ? 'Today' : at >= midnight.getTime() - 86_400_000 ? 'Yesterday' : at >= midnight.getTime() - 6 * 86_400_000 ? 'This week' : 'Earlier'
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
  const glow = mayGlow && !open && notificationsLoaded()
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
        // It swings when somebody can see it: news that came while the page was hidden swings on coming back.
        if (document.hidden) document.addEventListener('visibilitychange', ring, { once: true })
        else ring()
      }
    })
    let stop: ReturnType<typeof setTimeout>, start: ReturnType<typeof setTimeout>
    function ring() {
      clearTimeout(stop); clearTimeout(start)
      setShake(false)                                         // a second message swings it again from the beginning
      start = setTimeout(() => { setShake(true); stop = setTimeout(() => setShake(false), 1700) }, 30)
    }
    void ensureNotifications() // idempotent — starts once per tab, survives navigation
    return () => { unsub(); clearTimeout(stop); clearTimeout(start); document.removeEventListener('visibilitychange', ring) }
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
      if (mayGlow) { setMayGlow(false); try { localStorage.setItem(GLOW_KEY, GLOW.id) } catch {} }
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
        <div ref={panelRef} className="nf-panel" style={{ top, zIndex: Z.dropdown, maxHeight: `min(78vh, 620px, calc(100dvh - ${top + 12}px))` }}>
          <div className="nf-head">
            <b>Notifications</b>
            {unreadItems > 0 && <span className="nf-count">{unreadItems} new</span>}
            {unreadItems > 0 && <button onClick={markAllRead} className="btn-link nf-all"><CheckCheck size={15} /> Mark all read</button>}
          </div>
          <div className="nf-list">
            {!notificationsLoaded() ? [0, 1, 2, 3].map(i => (
              <div key={i} className="nf-row" data-idle="">
                <Skeleton w={46} h={46} radius="50%" />
                <div style={{ flex: 1 }}>
                  <Skeleton w="80%" h={12} radius={6} style={{ marginBottom: 9 }} />
                  <Skeleton w="35%" h={10} radius={6} />
                </div>
              </div>
            )) : items.length === 0 ? (
              <div className="nf-empty">
                <i><Bell size={26} /></i>
                <b>No notifications yet.</b>
                <span>Messages, posts and grades will show up here.</span>
              </div>
            ) : shown.map((n, i) => {
              const day = dayOf(n.created_at), sign = signOf(n), Sign = sign?.[0]
              // The unread update stands above the days; the first row after it opens its own day.
              const above = shown[i - 1]
              const heading = n.type === 'system_update' && !n.read_at ? null
                : !above || (above.type === 'system_update' && !above.read_at) || dayOf(above.created_at) !== day ? day : null
              return (
                <Fragment key={n.id}>
                  {heading && <div className="nf-day">{heading}</div>}
                  {n.type === 'system_update' ? (
                    <div dir="rtl" className="nf-sky" data-new={n.read_at ? undefined : ''} onClick={() => openNotif(n)}>
                      <NightSky w={340} h={150} stars={46} />
                      <div className="nf-in">
                        <b>{UPDATE.title}</b>
                        <span>{UPDATE.short}{university && ` ${UPDATE.university.notice}`}</span>
                        <div className="nf-foot">
                          <button className="nf-go">{UPDATE.open} <ArrowLeft size={13} /></button>
                          <time dir="ltr">{relTime(n.created_at)}</time>
                          <button onClick={(e) => deleteNotif(e, n)} title="Delete notification" aria-label="Delete notification" className="nf-del"
                            style={{ color: '#c3bfe6', marginInlineStart: 'auto', marginInlineEnd: -8 }}><Trash2 size={15} /></button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      role="button" tabIndex={0} className="nf-row" data-new={n.read_at ? undefined : ''}
                      style={{ '--i': Math.min(i, 9) } as React.CSSProperties}
                      onClick={() => openNotif(n)}
                      onKeyDown={e => {
                        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return   // the trash button answers for itself
                        e.preventDefault(); void openNotif(n)
                      }}
                    >
                      <span className="nf-pic">
                        <span className="nf-face">
                          {n.actor?.full_name ? n.actor.full_name[0].toUpperCase() : null}
                          {(n.actor?.avatar_url || !n.actor?.full_name) && (
                            <img src={n.actor?.avatar_url || '/icon-192.png'} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />
                          )}
                        </span>
                        {Sign && <span className="nf-sign" style={{ background: sign![1] }}><Sign size={11} strokeWidth={2.6} fill={n.type === 'like' ? 'currentColor' : 'none'} /></span>}
                      </span>
                      <span className="nf-text">
                        <span className="nf-say">
                          {!noName(n) && <><b>{n.actor?.full_name || 'Someone'}</b>{' '}</>}
                          <span dir={isNotice(n) ? 'rtl' : undefined} style={{ display: isNotice(n) ? 'block' : undefined, fontWeight: n.type === 'welcome' ? 700 : undefined }}>{typeText(n.type, n.meta, !!n.actor_id)}</span>
                        </span>
                        <time>{relTime(n.created_at)}</time>
                      </span>
                      <button onClick={(e) => deleteNotif(e, n)} title="Delete notification" aria-label="Delete notification" className="nf-del"><Trash2 size={15} /></button>
                      {!n.read_at && <i className="nf-dot" />}
                    </div>
                  )}
                </Fragment>
              )
            })}
            {notificationsLoaded() && hasOlderNotifications() && (
              <button disabled={older} onClick={async () => { setOlder(true); await loadOlderNotifications(); setOlder(false) }} data-flat className="nf-more">
                {older ? 'Loading…' : 'Show older'}
              </button>
            )}
          </div>
        </div>,
        portalEl
      )}

      <style jsx>{`
        @keyframes bellRing {                     /* hit once, then it dies away with the sound */
          0%, 100% { transform: rotate(0); }
          7% { transform: rotate(26deg); }
          20% { transform: rotate(-23deg); }
          33% { transform: rotate(18deg); }
          46% { transform: rotate(-13deg); }
          59% { transform: rotate(9deg); }
          72% { transform: rotate(-5deg); }
          86% { transform: rotate(2deg); }
        }
        .bell-icon { display: flex; }
        .bell-shake .bell-icon { animation: bellRing 1.6s ease-in-out; transform-origin: 50% 2px; color: var(--t); }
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
          .bell-glow .bell-icon, .bell-shake .bell-icon, .bell-light i { animation: none; }
          .bell-light i { transform: translateX(var(--x)); }
        }
      `}</style>
    </div>
  )
}

