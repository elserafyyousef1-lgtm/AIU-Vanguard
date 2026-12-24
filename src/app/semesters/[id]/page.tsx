'use client'
// src/app/semesters/[id]/page.tsx — DB-driven semester courses, role-aware actions
// SPEC: students→Enroll | doctor→Request to Teach | owner/admin→direct access
import { useEffect, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { openConversation } from '@/lib/chat'
import { useAuth } from '@/hooks/useAuth'
import { SiteNavView } from '@/components/layout/SiteNavView'
import { Confirm, type Ask } from '@/components/ui/Confirm'
import { COURSES_HREF } from '@/lib/navigation'
import toast from 'react-hot-toast'
import { BookOpen, Clock, Lock, CheckCircle2, MessageSquare, Loader2, ArrowLeft, GraduationCap, Hourglass } from 'lucide-react'

interface Course { id: string; code: string; title: string; subtitle?: string | null }
interface Enrollment { id: string; course: string; enrolled_at: string; completed: boolean }
interface TeachReq { id: string; course_id: string; status: string }

export default function SemesterPage() {
  const params = useParams()
  const router = useRouter()
  const supabase = createClient()
  const semId = parseInt((params?.id as string) || '0')
  const { loading: authLoading, userId, role, isStudent, myCourses, profile, isAdmin } = useAuth()

  const [courses, setCourses] = useState<Course[]>([])
  const [enrollments, setEnrollments] = useState<Enrollment[]>([])
  const [requests, setRequests] = useState<TeachReq[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)

  const load = useCallback(async () => {
    // Supabase returns errors instead of throwing. Unchecked, a dropped connection looks like
    // an empty semester, or like the student is not enrolled in anything.
    let bad = false
    const { data: cs, error: csErr } = await supabase
      .from('courses').select('id, code, title, subtitle')
      .eq('semester_id', semId).order('code')
    if (csErr) bad = true
    else setCourses((cs as any) || [])
    if (userId) {
      if (isStudent) {
        const { data: en, error: enErr } = await supabase
          .from('enrollments').select('id, course, enrolled_at, completed')
          .eq('user_id', userId)
        if (enErr) bad = true
        else setEnrollments((en as any) || [])
      }
      if (role === 'doctor') {
        const { data: tr, error: trErr } = await supabase
          .from('teach_requests').select('id, course_id, status')
          .eq('doctor_id', userId)
        if (trErr) bad = true
        else setRequests((tr as any) || [])
      }
    }
    setFailed(bad)
    setLoading(false)
  }, [semId, userId, isStudent, role])

  useEffect(() => { if (!authLoading) load() }, [authLoading, load])

  // ── student actions ──
  const hoursLeft = (e: Enrollment) =>
    Math.max(0, Math.ceil((24 * 3600 * 1000 - (Date.now() - new Date(e.enrolled_at).getTime())) / 3600000))
  const editable = (e: Enrollment) =>
    Date.now() - new Date(e.enrolled_at).getTime() < 24 * 3600 * 1000

  const enroll = async (code: string) => {
    if (!userId) return
    setBusy(code)
    const { error } = await supabase.from('enrollments').insert({ user_id: userId, course: code })
    setBusy(null)
    if (error) { toast.error('Could not enroll. Please try again.'); return }
    toast.success(`Enrolled in ${code}. You can cancel within 24 hours.`)
    load()
  }
  const cancelOrRemove = async (e: Enrollment) => {
    setBusy(e.course)
    // After 24 hours the database refuses by deleting 0 rows, without an error.
    const { data, error } = await supabase.from('enrollments').delete().eq('id', e.id).select('id')
    setBusy(null)
    if (error) { toast.error('Could not update your enrollment. Please try again.'); return }
    if (!data?.length) { toast.error('The 24-hour window has passed — request a change from the course master.'); load(); return }
    toast.success(e.completed ? 'Course removed.' : 'Enrollment cancelled.')
    load()
  }
  const requestChange = async (code: string) => {
    if (!userId) return
    setBusy(code)
    const { data: masters } = await supabase
      .from('course_assignments').select('user_id')
      .eq('course', code).eq('role_in_course', 'master').limit(1)
    const target = masters?.[0]?.user_id
    if (!target) {
      setBusy(null)
      toast('No master assigned yet — please message the admin.', { icon: 'ℹ️' })
      router.push('/messages'); return
    }
    const { id, error } = await openConversation(supabase, userId, target)
    setBusy(null)
    if (!id) { toast.error(error || 'Could not start the conversation.'); return }
    router.push(`/messages?c=${id}`)
  }

  // ── doctor action ──
  const requestTeach = async (c: Course) => {
    if (!userId) return
    setBusy(c.code)
    const { error } = await supabase.from('teach_requests').insert({ doctor_id: userId, course_id: c.id })
    setBusy(null)
    if (error) { toast.error('Could not send the request (maybe already pending).'); return }
    toast.success(`Request sent to the Owner for ${c.code}.`)
    load()
  }

  const actionArea = (c: Course) => {
    const isBusy = busy === c.code
    const spin = <Loader2 size={13} className="animate-spin" />
    // Owner / Admin: direct full access
    if (role === 'owner' || role === 'admin') {
      return <Link href={`/courses/${c.code.toLowerCase()}`} className="btn-primary btn-sm">Open</Link>
    }
    // Doctor: request → pending → approved(open)
    if (role === 'doctor') {
      if (myCourses.includes(c.code)) {
        return <Link href={`/courses/${c.code.toLowerCase()}`} className="btn-primary btn-sm">Open · Manage</Link>
      }
      const req = requests.find(r => r.course_id === c.id)
      if (req?.status === 'pending') {
        return <span style={{ ...pill, color: '#f59e0b', borderColor: '#f59e0b' }}><Hourglass size={12} /> Pending approval</span>
      }
      return (
        <button onClick={() => requestTeach(c)} disabled={isBusy} className="btn-ghost btn-sm">
          {isBusy ? spin : <GraduationCap size={13} />} Request to Teach
        </button>
      )
    }
    // Master / Guider: open if assigned
    if (role === 'master' || role === 'guider') {
      return myCourses.includes(c.code)
        ? <Link href={`/courses/${c.code.toLowerCase()}`} className="btn-primary btn-sm">Open</Link>
        : <span style={{ ...pill, color: 'var(--t3)', borderColor: 'var(--br)' }}>Not assigned</span>
    }
    // Student: full enrollment flow
    const e = enrollments.find(i => i.course === c.code)
    if (!e) {
      return <button onClick={() => enroll(c.code)} disabled={isBusy} className="btn-primary btn-sm">
        {isBusy && spin} Enroll
      </button>
    }
    if (e.completed) {
      return (
        <div style={rowGap}>
          <span style={{ ...pill, color: '#10b981', borderColor: '#10b981' }}><CheckCircle2 size={12} /> Completed</span>
          <button disabled={isBusy} className="btn-ghost btn-sm" onClick={() => setAsk({
            title: 'Remove this course from your list?',
            text: `The record that you finished ${c.code} will be deleted. This cannot be undone.`,
            yes: 'Remove', run: () => cancelOrRemove(e),
          })}>{isBusy && spin} Remove</button>
        </div>
      )
    }
    if (editable(e)) {
      return (
        <div style={rowGap}>
          <span style={{ ...pill, color: 'var(--t2)', borderColor: 'transparent', padding: '6px 0' }}><Clock size={12} /> Editable {hoursLeft(e)}h</span>
          <Link href={`/courses/${c.code.toLowerCase()}`} className="btn-primary btn-sm">Open</Link>
          {/* "Leave course", because the dialog already has a "Cancel" that means "go back". */}
          <button disabled={isBusy} className="btn-ghost btn-sm" onClick={() => setAsk({
            title: 'Cancel this enrollment?',
            text: `${c.code} will leave your courses. You can enroll in it again later.`,
            yes: 'Leave course', run: () => cancelOrRemove(e),
          })}>{isBusy && spin} Cancel</button>
        </div>
      )
    }
    return (
      <div style={rowGap}>
        <span style={{ ...pill, color: 'var(--t3)', borderColor: 'var(--br)' }}><Lock size={11} /> Enrolled</span>
        <button onClick={() => requestChange(c.code)} disabled={isBusy} className="btn-ghost btn-sm">
          {isBusy ? spin : <MessageSquare size={13} />} Request change
        </button>
        <Link href={`/courses/${c.code.toLowerCase()}`} className="btn-primary btn-sm">Open</Link>
      </div>
    )
  }

  const handleLogout = async () => {
    await supabase.auth.signOut()
    toast.success('Logged out')
    router.push('/'); router.refresh()
  }
  // Feed the unified nav from this page's existing useAuth() (no second auth fetch).
  // null while auth is still loading → SiteNav falls back to the tab's last-known identity.
  const navUser = (!authLoading && userId)
    ? {
        id: userId,
        name: (profile as any)?.full_name || 'Student',
        role: role ? role[0].toUpperCase() + role.slice(1) : undefined,
        avatarUrl: (profile as any)?.avatar_url ?? null,
        semester: (profile as any)?.semester ?? null,
      }
    : null

  if (!semId || semId < 1 || semId > 9) {
    return <div style={center}>This semester doesn't exist.</div>
  }

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <SiteNavView active={COURSES_HREF} user={navUser} isAdmin={isAdmin} loading={authLoading} onLogout={handleLogout} />
      <main style={{ maxWidth: 760, margin: '0 auto', padding: '28px 16px 60px' }}>
        <Link href="/" className="tap" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--t3)', fontSize: 13, textDecoration: 'none', padding: '10px 0', margin: '-10px 0 8px' }}>
          <ArrowLeft size={14} /> All semesters
        </Link>
        <h1 style={{ fontSize: 'clamp(22px,4vw,30px)', fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--t)', marginBottom: 4 }}>
          {semId === 9 ? 'University Requirements' : `Semester ${semId}`}
        </h1>
        <p style={{ color: 'var(--t3)', fontSize: 13.5, marginBottom: 24 }}>
          {semId === 9 ? 'Online university-requirement courses — taken across the whole program.' :
           isStudent ? 'Enroll in your courses. You can cancel within 24 hours.' :
           role === 'doctor' ? 'Request to teach a course — the Owner will review your request.' :
           'Courses in this semester.'}
        </p>

        {loading || authLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 64, borderRadius: 14 }} />
            ))}
          </div>
        ) : failed ? (
          <div style={rowGap}>
            <span style={{ color: 'var(--t3)', fontSize: 14 }}>Could not load this semester.</span>
            <button onClick={() => { setLoading(true); load() }} className="btn-ghost btn-sm">Try again</button>
          </div>
        ) : courses.length === 0 ? (
          <p style={{ color: 'var(--t3)', fontSize: 14 }}>No courses in this semester yet.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {courses.map(c => (
              <div key={c.id} style={{
                display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
                padding: '15px 18px', borderRadius: 14,
                background: 'var(--s2)', border: '1px solid var(--br)',
              }}>
                <BookOpen size={17} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 140 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--accent-text)', fontFamily: 'var(--font-mono)' }}>{c.code}</div>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--t)' }}>{c.title}</div>
                  {c.subtitle && <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 2 }}>{c.subtitle}</div>}
                </div>
                {actionArea(c)}
              </div>
            ))}
          </div>
        )}
      </main>
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}

const center: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '40vh', color: 'var(--t3)' }
const rowGap: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }
const pill: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 11px',
  borderRadius: 8, border: '1px solid', fontSize: 11.5, fontWeight: 700, background: 'transparent',
}
