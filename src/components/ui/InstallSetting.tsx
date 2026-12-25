'use client'
// src/components/ui/InstallSetting.tsx — the permanent "install the app" button in Settings.
import { Download, Check } from 'lucide-react'
import { useInstall } from '@/lib/install'
import { InstallSteps } from './InstallSteps'

export function InstallSetting() {
  const { mode, install, steps, closeSteps } = useInstall()
  return (
    <section style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22, marginBottom: 22 }}>
      <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', marginBottom: 6 }}>App</h2>
      <p style={{ fontSize: 12.5, color: 'var(--t3)', marginBottom: 14, lineHeight: 1.6 }}>Put AIU Vanguard on your phone or computer. It opens from its own icon, and notifications arrive on the device itself, like any app.</p>
      {mode === 'installed'
        ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13.5, color: 'var(--accent-green)' }}><Check size={15} /> The app is on this device.</span>
        : <button onClick={install} className="btn-subtle btn-sm"><Download size={15} /> Install the app</button>}
      {steps && <InstallSteps mode={mode} onClose={closeSteps} />}
    </section>
  )
}
