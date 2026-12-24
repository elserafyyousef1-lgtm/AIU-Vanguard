'use client'
// src/components/dashboard/AdminHub.tsx — Owner/Admin dashboard:
// live stats, teach requests, full course management (create/edit/delete), Student Center.
import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import toast from 'react-hot-toast'
import { Users, GraduationCap, BookOpen, Hourglass, Plus, Pencil, Trash2, UserCog, ArrowRight, X } from 'lucide-react'
import { TeachRequests } from '@/components/course/TeachRequests'
import { StudentCenter } from './StudentCenter'
import { CourseModal, type CourseRow } from './CourseModal'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { StatSkeleton, deleteBtn } from './DoctorHub'

export function AdminHub() {
  const supabase = createClient()
  const [stats, setStats] = useState({ students: 0, doctors: 0, courses: 0, pending: 0, posts: 0 })
  const [courses, setCourses] = useState<CourseRow[]>([])
  const [modal, setModal] = useState<{ course: CourseRow | null } | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [st, dr, cs, pd, list, po] = await Promise.all([
      supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'student'),
      supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'doctor'),
      supabase.from('courses').select('id', { count: 'exact', head: true }),
      supabase.from('teach_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('courses')
        .select('id, code, title, semester_id, description, requirements, instructor, credit_hours, color, icon, tags, has_ai, has_formulas, published')
        .order('semester_id').order('code'),
      supabase.from('posts').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ])
    // Supabase returns errors instead of throwing: unchecked, a dropped connection reads as "0 students, no courses".
    const bad = [st, dr, cs, pd, list, po].some(r => r.error)
    setFailed(bad)
    if (!bad) {
      setStats({ students: st.count || 0, doctors: dr.count || 0, courses: cs.count || 0, pending: pd.count || 0, posts: po.count || 0 })
      setCourses((list.data as any) || [])
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const deleteCourse = async (c: CourseRow) => {
    // Guarded by a two-step inline confirm in the row (no off-brand native dialog).
    setConfirmDelete(null)
    await supabase.from('enrollments').delete().eq('course', c.code)
    await supabase.from('course_assignments').delete().eq('course', c.code)
    const { error } = await supabase.from('courses').delete().eq('id', c.id as string)
    if (error) { toast.error('Could not delete the course.'); return }
    toast.success(`${c.code} deleted.`); load()
  }

  const card = (icon: any, label: string, value: number, color: string) => (
    <Card padding={18}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <div style={{ width: 30, height: 30, borderRadius: 9, background: `color-mix(in srgb, ${color} 10%, transparent)`, display: 'flex', alignItems: 'center', justifyContent: 'center', color }}>{icon}</div>
        <span style={{ fontSize: 12, color: 'var(--t3)', fontWeight: 600 }}>{label}</span>
      </div>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 800, color: 'var(--t)', letterSpacing: '-0.02em' }}>{failed ? '—' : value}</div>
    </Card>
  )

  return (<>
    <div className="anim-2">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px,1fr))', gap: 14, marginBottom: 26 }}>
        {loading ? [0, 1, 2, 3].map(i => <StatSkeleton key={i} />) : (
          <>
            {card(<Users size={15} />, 'Students', stats.students, 'var(--accent-text)')}
            {card(<GraduationCap size={15} />, 'Doctors', stats.doctors, '#10b981')}
            {card(<BookOpen size={15} />, 'Courses', stats.courses, '#8b5cf6')}
            {card(<Hourglass size={15} />, 'Pending Requests', stats.pending, '#f59e0b')}
          </>
        )}
      </div>

      {stats.posts > 0 && (
        <Link href="/community#review" style={{ textDecoration: 'none' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '14px 18px', marginBottom: 14, background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: 14 }}>
            <Hourglass size={18} style={{ color: '#f59e0b', flexShrink: 0 }} />
            <span style={{ flex: 1, fontWeight: 700, color: 'var(--t)', fontSize: 14.5 }}>{stats.posts === 1 ? 'A student post is waiting for approval' : `${stats.posts} student posts are waiting for approval`}</span>
            <ArrowRight size={17} style={{ color: '#f59e0b', flexShrink: 0 }} />
          </div>
        </Link>
      )}

      <Link href="/admin/people" style={{ textDecoration: 'none' }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 13, padding: '16px 18px', marginBottom: 26,
          background: 'linear-gradient(90deg, rgba(224,38,75,0.12), rgba(168,19,47,0.08))',
          border: '1px solid var(--accent-br)', borderRadius: 14, cursor: 'pointer',
        }}>
          <div style={{ width: 38, height: 38, borderRadius: 10, background: 'rgba(224,38,75,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-text)', flexShrink: 0 }}>
            <UserCog size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, color: 'var(--t)', fontSize: 15 }}>People &amp; Roles</div>
            <div style={{ fontSize: 12.5, color: 'var(--t2)' }}>Search everyone, change roles, assign masters &amp; guiders to courses</div>
          </div>
          <ArrowRight size={17} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
        </div>
      </Link>

      <TeachRequests />

      {/* Course management */}
      <section style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 800, color: 'var(--t)' }}>
            <BookOpen size={16} style={{ color: 'var(--accent-text)' }} /> Course Management
          </h2>
          <Button onClick={() => setModal({ course: null })} size="sm" icon={<Plus size={14} />}>Create Course</Button>
        </div>

        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {[0, 1, 2].map(i => <div key={i} className="skeleton" style={{ height: 44, borderRadius: 10, background: 'var(--s3)' }} />)}
          </div>
        ) : failed ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <p style={{ color: 'var(--t3)', fontSize: 13.5 }}>Could not load the courses and numbers.</p>
            <Button size="sm" variant="subtle" onClick={() => { setLoading(true); load() }}>Try again</Button>
          </div>
        ) : courses.length === 0 ? (
          <p style={{ color: 'var(--t3)', fontSize: 13.5 }}>No courses yet — create the first one.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
            {courses.map(c => (
              <div key={c.id} style={{
                display: 'flex', alignItems: 'center', gap: '6px 10px', flexWrap: 'wrap',
                padding: '6px 7px 6px 13px', borderRadius: 10, background: 'var(--s3)', border: '1px solid var(--br)',
              }}>
                <span style={{ width: 22, height: 22, borderRadius: 6, background: `color-mix(in srgb, ${c.color || 'var(--accent)'} 13%, transparent)`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, flexShrink: 0 }}>{c.icon || '📘'}</span>
                <span style={{ fontSize: 11, color: 'var(--t3)', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>S{c.semester_id}</span>
                <span style={{ fontSize: 12.5, fontWeight: 800, color: c.color || 'var(--accent)', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>{c.code}</span>
                <span style={{ flex: '1 1 110px', fontSize: 13, fontWeight: 600, color: 'var(--t)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                {c.has_ai && <span title="AI enabled" style={{ fontSize: 11, color: 'var(--accent-text)' }}>✦</span>}
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginInlineStart: 'auto' }}>
                  <button title="Edit course" aria-label={`Edit ${c.code}`} onClick={() => setModal({ course: c })} className="btn-subtle btn-icon" style={{ color: 'var(--t2)' }}><Pencil size={15} /></button>
                  {confirmDelete === c.id ? (
                    <>
                      <button title="Confirm delete (removes enrollments & assignments)" onClick={() => deleteCourse(c)} className="btn-danger btn-sm" style={{ marginInlineStart: 6 }}>Delete</button>
                      <button title="Cancel" aria-label="Cancel" onClick={() => setConfirmDelete(null)} className="btn-subtle btn-icon" style={{ color: 'var(--t2)' }}><X size={15} /></button>
                    </>
                  ) : (
                    <button title="Delete course" aria-label={`Delete ${c.code}`} onClick={() => setConfirmDelete(c.id as string)} className={deleteBtn} style={{ marginInlineStart: 6 }}><Trash2 size={15} /></button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <StudentCenter />
    </div>

    {/* Outside .anim-2: its transform would hold a fixed window inside the hub instead of the screen. */}
    {modal && (
      <CourseModal
        course={modal.course}
        onClose={() => setModal(null)}
        onSaved={() => { setModal(null); load() }}
      />
    )}
  </>)
}
