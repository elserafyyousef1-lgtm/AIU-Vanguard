'use client'
// src/components/ui/RoleGuide.tsx — what your role can and can't do, behind a question mark
import { useCallback, useState } from 'react'
import { Check, Ban, HelpCircle } from 'lucide-react'
import { Modal } from './Modal'

type Role = 'owner' | 'admin' | 'doctor' | 'master' | 'guider' | 'student'

const GUIDE: Record<Role, { can: string[]; cant: string[] }> = {
  owner: {
    can: [
      'Full control over the entire platform',
      'Assign any role (admin, doctor, master, guider)',
      'Post & moderate everywhere (general + all courses)',
      'Manage all course enrollments at any time',
      'Message anyone',
    ],
    cant: ['Nothing is restricted for the Owner'],
  },
  admin: {
    can: [
      'Assign roles: doctor, master, guider, student',
      'Post & moderate everywhere',
      'Manage all course enrollments',
      'Message anyone',
    ],
    cant: ['Create or remove Admins', 'Change the Owner'],
  },
  doctor: {
    can: [
      'Post in the general community',
      'Post & moderate in your assigned courses',
      'Assign masters & guiders in your courses',
      'Message anyone',
    ],
    cant: [
      'Publish in other courses without an admin’s approval',
      'Manage roles above you (admin / owner)',
      'Change platform-wide settings',
    ],
  },
  master: {
    can: [
      'Post in the general community',
      'Post & moderate in your assigned courses',
      'Assign guiders in your courses',
      'Manage course enrollments (after the 24h lock)',
      'Message anyone',
    ],
    cant: [
      'Publish in other courses without an admin’s approval',
      'Manage doctors, admins or the owner',
    ],
  },
  guider: {
    can: [
      'Post in your assigned course community',
      'Post anywhere else too (an admin approves it first)',
      'Like, comment and reply everywhere',
      'Message anyone',
    ],
    cant: [
      'Manage any roles or enrollments',
    ],
  },
  student: {
    can: [
      'Post in every community (an admin approves it first)',
      'Like, comment and reply everywhere',
      'Enroll in courses (editable for 24 hours)',
      'Message anyone: other students, TAs, doctors and admins',
      'Customize your profile (photos, bio, links, certificates)',
    ],
    cant: [
      'Cancel an enrollment after 24 hours (ask the course master)',
    ],
  },
}

export function RoleGuide({ role }: { role: string }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const g = GUIDE[(role as Role)] || GUIDE.student
  const label = role.charAt(0).toUpperCase() + role.slice(1)

  const list = (title: string, items: string[], color: string, Icon: typeof Check) => (
    <>
      <h3 style={{ fontSize: 13.5, fontWeight: 600, letterSpacing: 0, color, margin: '18px 0 8px' }}>{title}</h3>
      <ul style={{ display: 'flex', flexDirection: 'column', gap: 10, listStyle: 'none', padding: 0, margin: 0 }}>
        {items.map(item => (
          <li key={item} style={{ display: 'flex', gap: 11, alignItems: 'flex-start', fontSize: 14, color: 'var(--t)', lineHeight: 1.55 }}>
            <Icon size={16} style={{ color, flexShrink: 0, marginTop: 3 }} /> {item}
          </li>
        ))}
      </ul>
    </>
  )

  return (
    <>
      <button type="button" className="icon-btn" onClick={() => setOpen(true)} title="What can I do?" aria-label="What can I do?"><HelpCircle size={18} /></button>
      {open && (
        <Modal title={`Your role: ${label}`} subtitle="What you can and can’t do on AIU Vanguard." onClose={close} size="sm">
          {list('You can', g.can, '#3dd68c', Check)}
          {list(role === 'owner' ? 'Limits' : 'You can’t', g.cant, '#ff8a8a', Ban)}
        </Modal>
      )}
    </>
  )
}
