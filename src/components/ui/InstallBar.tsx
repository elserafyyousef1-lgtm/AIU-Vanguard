'use client'
// src/components/ui/InstallBar.tsx — the slim bar above the menu, one press and it is done:
//   • in a browser:            install the site as an app;
//   • in the installed app:    let its notifications arrive on the device. Like any app, it asks once by itself, on the
//     first tap inside it (not in the browser it was installed from: on Android the app has its own permission). The
//     bar is for whoever did not answer then.
// Closing it hides it for two weeks. Settings keeps both.
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import toast from 'react-hot-toast'
import { isStandalone, useInstall, wasInstalled } from '@/lib/install'
import { PUSH_CLOSED, pushState, turnOnPush } from '@/lib/push'
import { InstallSteps } from './InstallSteps'

type Bar = 'install' | 'push' | null
const CLOSED = { install: 'aiu-install-closed', push: PUSH_CLOSED }
const ASKED = 'aiu-push-asked'
const QUIET_MS = 14 * 86_400_000
let decided: Bar = null      // every page has its own nav: remember, so the bar does not jump in on each page

const closedLately = (bar: 'install' | 'push') => { try { return Date.now() - Number(localStorage.getItem(CLOSED[bar]) || 0) < QUIET_MS } catch { return false } }

export function InstallBar({ uid }: { uid?: string }) {
  const { mode, install, steps, closeSteps } = useInstall()
  const [bar, setBar] = useState<Bar>(decided)
  const [busy, setBusy] = useState(false)
  const turnOn = async (byItself = false) => {
    setBusy(true)
    try {
      if (await turnOnPush(uid!) === 'off') return        // the question was closed without an answer: the bar stays
      decided = null; setBar(null)
    } catch (e) {
      console.warn('[push]', e)
      if (!byItself) toast.error('Could not turn them on. Please try again.')
    } finally { setBusy(false) }
  }
  useEffect(() => {
    if (!mode) return
    const decide = () => {
      decided = mode === 'installed'
        ? (uid && isStandalone() && pushState(uid) === 'off' && !closedLately('push') ? 'push' : null)
        : mode !== 'desktop' && mode !== 'none' && !closedLately('install') && !(mode !== 'prompt' && wasInstalled()) ? 'install' : null
      setBar(decided)
    }
    decide()
    window.addEventListener('aiu-push', decide)           // turned on or off in Settings
    const ask = (e: Event) => {
      if (!isStandalone() || (e.target as Element | null)?.closest?.('.install-bar')) return      // the bar answers for itself
      document.removeEventListener('click', ask, true)
      if (!uid || pushState(uid) !== 'off' || closedLately('push')) return
      try { if (localStorage.getItem(ASKED)) return; localStorage.setItem(ASKED, '1') } catch { return }
      void turnOn(true)
    }
    if (mode === 'installed') document.addEventListener('click', ask, true)
    return () => { window.removeEventListener('aiu-push', decide); document.removeEventListener('click', ask, true) }
  }, [mode, uid])

  // The Messages page fills the screen: tell it how much height the bar takes.
  useEffect(() => {
    document.documentElement.style.setProperty('--install-h', bar ? '52px' : '0px')
    return () => { document.documentElement.style.setProperty('--install-h', '0px') }
  }, [bar])

  if (!bar) return steps ? <InstallSteps mode={mode} onClose={closeSteps} /> : null
  const hide = () => { decided = null; setBar(null) }
  const close = () => { try { localStorage.setItem(CLOSED[bar], String(Date.now())) } catch { /* private mode */ } hide() }
  return (
    <div className="install-bar" role="region" aria-label={bar === 'push' ? 'Notifications' : 'Install the app'}>
      <img src="/icon-192.png" alt="" width={30} height={30} />
      <span className="install-text"><b>{bar === 'push' ? 'Notifications' : 'AIU Vanguard'}</b><span dir="auto">{bar === 'push' ? 'توصلك هنا زي أي أبلكيشن' : 'نزّله برنامج على جهازك'}</span></span>
      <button className="btn-primary btn-sm" style={{ flexShrink: 0 }} disabled={busy} onClick={() => void (bar === 'push' ? turnOn() : install())}>{bar === 'push' ? 'Turn on' : 'Install'}</button>
      <button className="icon-btn" style={{ marginRight: -10 }} onClick={close} aria-label="Close"><X size={16} /></button>
      {steps && <InstallSteps mode={mode} onClose={closeSteps} />}
    </div>
  )
}
