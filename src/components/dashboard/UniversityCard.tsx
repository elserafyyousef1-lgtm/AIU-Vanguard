'use client'
// src/components/dashboard/UniversityCard.tsx — one line on the student's dashboard: connect the university
// account, or, once connected, open Outlook. Shown only after the owner opened the feature.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Mail, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { OUTLOOK, type MyUniversity } from '@/lib/university'

const HIDE = 'aiu-university-hidden'

export function UniversityCard() {
  const [me, setMe] = useState<MyUniversity | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    try { setHidden(!!localStorage.getItem(HIDE)) } catch {}
    createClient().rpc('my_university').then(({ data }) => setMe(data))
  }, [])
  if (!me?.open || (!me.email && hidden)) return null

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 13, padding: '12px 16px', marginBottom: 20 }}>
      <Mail size={16} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
      <span style={{ flex: '1 1 110px', minWidth: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--t)' }}>{me.email ? 'University mail' : 'Connect your university e-mail'}</span>
      {me.email
        ? <a href={OUTLOOK} target="_blank" rel="noopener noreferrer" className="btn-subtle btn-sm">Open Outlook <ArrowUpRight size={14} /></a>
        : <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Link href="/settings#university" className="btn-subtle btn-sm">Connect</Link>
            <button onClick={() => { setHidden(true); try { localStorage.setItem(HIDE, '1') } catch {} }} aria-label="Hide this" className="icon-btn" style={{ margin: '-4px -8px -4px 0' }}><X size={16} /></button>
          </span>}
    </div>
  )
}
