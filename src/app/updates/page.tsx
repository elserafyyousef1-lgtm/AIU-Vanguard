'use client'
// src/app/updates/page.tsx — "the system has been updated": every new thing, one press away.
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { SiteNav } from '@/components/layout/SiteNav'
import { InstallSteps } from '@/components/ui/InstallSteps'
import { UPDATE, type UpdateItem } from '@/lib/data/updates'
import { useInstall } from '@/lib/install'
import { useUIStore } from '@/lib/store'
import { useUniversityOpen } from '@/lib/university'

export default function UpdatesPage() {
  const { mode, install, steps, closeSteps } = useInstall()
  const setCmdOpen = useUIStore(s => s.setCmdOpen)
  const university = useUniversityOpen()

  const run = (a: UpdateItem['action']) => {
    if (a === 'ai') window.dispatchEvent(new Event('aiu-open-ai'))
    if (a === 'search') setCmdOpen(true)
    if (a === 'install') void install()
  }

  const inside = ({ icon: Icon, title, text, cta, action }: UpdateItem) => (
    <>
      <span className="upd-icon"><Icon size={19} /></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <b>{title}</b>
        <span className="upd-text">{text}</span>
        <span className="upd-cta">{action === 'install' && mode === 'installed' ? 'نزّلته بالفعل ✓' : <>{cta} <ArrowLeft size={14} /></>}</span>
      </span>
    </>
  )

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <SiteNav />
      <main dir="rtl" style={{ maxWidth: 920, margin: '0 auto', padding: 'clamp(26px,5vw,48px) 18px 90px' }}>
        <p style={{ fontSize: 13, color: 'var(--t3)', marginBottom: 6 }}>{UPDATE.date}</p>
        <h1 style={{ fontSize: 'clamp(25px,5vw,36px)', fontWeight: 800, color: 'var(--t)', letterSpacing: 0, lineHeight: 1.35 }}>{UPDATE.title}</h1>
        <p style={{ color: 'var(--t2)', fontSize: 15, lineHeight: 1.8, margin: '8px 0 26px' }}>دوس على أي حاجة وجرّبها.</p>
        {university && <Link href={UPDATE.university.card.href!} className="upd-card upd-main">{inside(UPDATE.university.card)}</Link>}
        <div className="upd-grid">
          {UPDATE.items.map(it => it.href
            ? <Link key={it.title} href={it.href} className="upd-card">{inside(it)}</Link>
            : <button key={it.title} onClick={() => run(it.action)} className="upd-card">{inside(it)}</button>)}
        </div>
      </main>
      {steps && <InstallSteps mode={mode} onClose={closeSteps} />}
    </div>
  )
}
