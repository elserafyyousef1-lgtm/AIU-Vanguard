'use client'
// src/components/ui/InstallSteps.tsx — how to install by hand, for browsers with no install window.
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Share, SquarePlus, EllipsisVertical, X, Check, ExternalLink } from 'lucide-react'
import { Z } from '@/lib/z'
import { wasInstalled, type InstallMode } from '@/lib/install'

const STEPS: Record<string, { icon: typeof Share; text: string }[]> = {
  ios: [
    { icon: Share, text: 'دوس على علامة المشاركة (Share) في المتصفح.' },
    { icon: SquarePlus, text: 'انزل شوية واختار «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).' },
    { icon: Check, text: 'دوس «إضافة» (Add)، وهتلاقي أيقونة AIU Vanguard على شاشتك.' },
  ],
  inapp: [
    { icon: EllipsisVertical, text: 'إنت فاتح الموقع من جوه برنامج تاني. دوس على القايمة (⋮ أو ⋯) فوق.' },
    { icon: ExternalLink, text: 'اختار «فتح في المتصفح» (Open in browser).' },
    { icon: Check, text: 'من المتصفح دوس Install تاني.' },
  ],
  menu: [
    { icon: EllipsisVertical, text: 'افتح قايمة المتصفح (⋮).' },
    { icon: SquarePlus, text: 'اختار «تثبيت التطبيق» (Install app) أو «إضافة إلى الشاشة الرئيسية» (Add to Home screen).' },
    { icon: Check, text: 'وافق، وهتلاقي أيقونة AIU Vanguard على شاشتك.' },
  ],
  desktop: [
    { icon: SquarePlus, text: 'لو شايف علامة التثبيت في آخر شريط العنوان فوق، دوس عليها واختار «تثبيت» (Install).' },
    { icon: EllipsisVertical, text: 'لو مش شايفها: في Chrome افتح القايمة (⋮) واختار Cast, save and share وبعدها Install page as app. في Edge افتح القايمة (⋯) واختار Apps وبعدها Install this site as an app.' },
  ],
  none: [
    { icon: ExternalLink, text: 'المتصفح ده مفيهوش زرار تثبيت. افتح الموقع من Chrome أو Edge أو من تليفونك، ودوس Install.' },
  ],
}

export function InstallSteps({ mode, onClose }: { mode: InstallMode | null; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const steps = STEPS[mode ?? 'menu'] ?? STEPS.menu
  return createPortal(
    <div onClick={e => e.target === e.currentTarget && onClose()} style={{ position: 'fixed', inset: 0, zIndex: Z.modal, background: 'rgba(0,0,0,.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', padding: 14 }}>
      <div role="dialog" aria-modal="true" aria-label="تثبيت البرنامج" dir="rtl" style={{ width: 'min(430px,100%)', marginBottom: 'env(safe-area-inset-bottom)', background: 'var(--s2)', border: '1px solid var(--br2)', borderRadius: 18, padding: 20, animation: 'scaleIn .22s var(--ease-premium)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <img src="/icon-192.png" alt="" width={42} height={42} style={{ borderRadius: 11 }} />
          <strong style={{ flex: 1, fontSize: 16, color: 'var(--t)' }}>نزّل AIU Vanguard</strong>
          <button onClick={onClose} aria-label="قفل" style={{ display: 'flex', padding: 7, borderRadius: 9, background: 'var(--s3)', border: 'none', color: 'var(--t2)', cursor: 'pointer' }}><X size={15} /></button>
        </div>
        {wasInstalled() && <p style={{ margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.65, color: 'var(--t2)' }}>إنت نزّلته على الجهاز ده قبل كده. دوّر على أيقونة AIU Vanguard وسط برامجك، ولو مسحته نزّله تاني كده:</p>}
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {steps.map(({ icon: Icon, text }) => (
            <li key={text} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 14, lineHeight: 1.65, color: 'var(--t)' }}>
              <span style={{ width: 36, height: 36, flexShrink: 0, borderRadius: 10, background: 'var(--s3)', color: 'var(--accent-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon size={17} /></span>
              {text}
            </li>
          ))}
        </ol>
      </div>
    </div>, document.body)
}
