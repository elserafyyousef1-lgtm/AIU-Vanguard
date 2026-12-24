'use client'
// src/components/ui/InstallBar.tsx — the slim bar above the menu: one press installs the site as an app.
// It never shows inside the installed app, and closing it hides it for two weeks (Settings keeps the button).
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useInstall, wasInstalled } from '@/lib/install'
import { InstallSteps } from './InstallSteps'

const CLOSED = 'aiu-install-closed'
const QUIET_MS = 14 * 86_400_000
let decided: boolean | null = null      // every page has its own nav: remember, so the bar does not jump in on each page

const closedLately = () => { try { return Date.now() - Number(localStorage.getItem(CLOSED) || 0) < QUIET_MS } catch { return false } }

export function InstallBar() {
  const { mode, install, steps, closeSteps } = useInstall()
  const [show, setShow] = useState(decided === true)
  useEffect(() => {
    if (!mode) return
    decided = mode !== 'installed' && mode !== 'desktop' && mode !== 'none' && !closedLately() && !(mode !== 'prompt' && wasInstalled())
    setShow(decided)
  }, [mode])

  // The Messages page fills the screen: tell it how much height the bar takes.
  useEffect(() => {
    document.documentElement.style.setProperty('--install-h', show ? '52px' : '0px')
    return () => { document.documentElement.style.setProperty('--install-h', '0px') }
  }, [show])

  if (!show) return steps ? <InstallSteps mode={mode} onClose={closeSteps} /> : null
  const close = () => { try { localStorage.setItem(CLOSED, String(Date.now())) } catch { /* private mode */ } decided = false; setShow(false) }
  return (
    <div className="install-bar" role="region" aria-label="Install the app">
      <img src="/icon-192.png" alt="" width={30} height={30} />
      <span className="install-text"><b>AIU Vanguard</b><span dir="auto">نزّله برنامج على جهازك</span></span>
      <button className="btn-primary btn-sm" style={{ flexShrink: 0 }} onClick={install}>Install</button>
      <button className="icon-btn" style={{ marginRight: -10 }} onClick={close} aria-label="Close"><X size={16} /></button>
      {steps && <InstallSteps mode={mode} onClose={closeSteps} />}
    </div>
  )
}
