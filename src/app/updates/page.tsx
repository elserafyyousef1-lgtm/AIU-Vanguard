'use client'
// src/app/updates/page.tsx — "the system has been updated": a night sky, then every new thing one press away.
import Link from 'next/link'
import { ArrowLeft, Check, LockOpen, ShieldCheck } from 'lucide-react'
import { SiteNav } from '@/components/layout/SiteNav'
import { Spider } from '@/components/mascot/Spider'
import { InstallSteps } from '@/components/ui/InstallSteps'
import { NightSky } from '@/components/ui/NightSky'
import { createClient } from '@/lib/supabase/client'
import { UPDATE, type UpdateItem } from '@/lib/data/updates'
import { useInstall } from '@/lib/install'
import { useUniversityOpen } from '@/lib/university'

// The little scenes on the big cards. Decoration: a screen reader goes straight to the title.
const ART: Record<NonNullable<UpdateItem['art']>, React.ReactNode> = {
  post: (
    <span className="upd-post">
      <span className="upd-who"><i /><span><b>طالب من AIU</b><small>دلوقتي</small></span></span>
      <span>حد عنده ملخص المحاضرة التالتة؟</span>
      <em><Check size={12} /> الإدارة وافقت</em>
    </span>
  ),
  chat: (
    <span className="upd-chat">
      <span>معاك شيت الأسبوع ده؟</span>
      <span>أيوه، هبعتهولك حالاً</span>
      <small><i /> فاتح دلوقتي</small>
    </span>
  ),
  exam: (
    <span className="upd-exam" dir="ltr">
      <b>Which layer does routing?</b>
      <span>Transport</span>
      <span data-right><Check size={13} /> Network</span>
    </span>
  ),
  spider: <span className="upd-buddy spider" data-mood="happy"><span>أهلاً! أنا العنكبوت</span><Spider /></span>,
}

export default function UpdatesPage() {
  const { mode, install, steps, closeSteps } = useInstall()
  const university = useUniversityOpen()

  const run = async (a: UpdateItem['action']) => {
    if (a === 'ai') {
      // The page is open to everybody, the AI only to people who signed in.
      const { data: { session } } = await createClient().auth.getSession()
      if (session) window.dispatchEvent(new Event('aiu-open-ai'))
      else window.location.assign('/login?redirect=/updates')
    }
    if (a === 'install') void install()
  }

  const card = (it: UpdateItem, className: string) => {
    const Icon = it.icon
    const inside = (
      <>
        {it.art && <span className="upd-art" aria-hidden="true">{ART[it.art]}</span>}
        <span className="upd-body">
          <span className="upd-head">
            <span className="upd-icon"><Icon size={18} /></span>
            <b>{it.title}</b>
            {it.opened && <span className="upd-opened"><LockOpen size={12} /> اتفتح</span>}
          </span>
          <span className="upd-text">{it.text}</span>
          <span className="upd-cta">{it.action === 'install' && mode === 'installed' ? 'نزّلته بالفعل ✓' : <>{it.cta} <ArrowLeft size={14} /></>}</span>
        </span>
      </>
    )
    return it.href
      ? <Link key={it.title} href={it.href} className={`upd-card ${className}`}>{inside}</Link>
      : <button key={it.title} onClick={() => void run(it.action)} className={`upd-card ${className}`}>{inside}</button>
  }

  const { safe } = UPDATE
  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <SiteNav />
      <main dir="rtl" className="upd">
        <header className="upd-hero">
          <NightSky shooting />
          <span className="upd-ground" aria-hidden="true" />
          <h1>{UPDATE.title}</h1>
          <p>{UPDATE.lead}</p>
          <time>{UPDATE.date}</time>
        </header>

        <div className="upd-list">
          {university && card(UPDATE.university.card, 'upd-wide')}
          {UPDATE.big.map(it => card(it, 'upd-big'))}
          {UPDATE.small.map(it => card(it, 'upd-small'))}

          <section className="upd-safe">
            <h2><ShieldCheck size={24} /> {safe.title}</h2>
            <dl>
              {safe.points.map(p => <div key={p.title}><dt>{p.title}</dt><dd>{p.text}</dd></div>)}
            </dl>
            <p>{safe.text}</p>
            <div className="upd-end">
              <Link href={safe.href} className="upd-cta" style={{ padding: '9px 0', margin: '-9px 0' }}>{safe.cta} <ArrowLeft size={14} /></Link>
              <strong>{safe.promise}</strong>
            </div>
          </section>
        </div>
      </main>
      {steps && <InstallSteps mode={mode} onClose={closeSteps} />}
    </div>
  )
}
