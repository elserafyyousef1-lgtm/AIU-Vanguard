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

  const link: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, background: 'var(--s3)', border: '1px solid var(--br2)', color: 'var(--t)', fontSize: 13, fontWeight: 700, textDecoration: 'none' }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 13, padding: '12px 16px', marginBottom: 20 }}>
      <Mail size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
      <span style={{ flex: '1 1 180px', minWidth: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--t)' }}>{me.email ? 'University mail' : 'Connect your university e-mail'}</span>
      {me.email
        ? <a href={OUTLOOK} target="_blank" rel="noopener noreferrer" style={link}>Open Outlook <ArrowUpRight size={14} /></a>
        : <>
            <Link href="/settings#university" style={link}>Connect</Link>
            <button onClick={() => { setHidden(true); try { localStorage.setItem(HIDE, '1') } catch {} }} aria-label="Hide this" style={{ background: 'none', border: 'none', color: 'var(--t3)', cursor: 'pointer', padding: 6, display: 'flex' }}><X size={15} /></button>
          </>}
    </div>
  )
}
