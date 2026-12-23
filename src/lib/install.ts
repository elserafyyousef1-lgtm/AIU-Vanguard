// src/lib/install.ts — "install the site as an app": what this browser can do, and doing it.
//   prompt    Chrome/Edge/Samsung offered a real install window (captured by the script in app/layout.tsx)
//   ios       iPhone/iPad: Apple has no install window, only Share → Add to Home Screen
//   inapp     opened inside Instagram/Facebook/…: cannot install from there at all
//   menu      other phone browsers: from the browser's own menu
//   installed running as the app right now
//   desktop   Chrome/Edge on a computer, before (or without) its offer: from the address bar or the menu
//   none      a computer browser with no install button
import { useCallback, useEffect, useState } from 'react'

export type InstallMode = 'prompt' | 'ios' | 'inapp' | 'menu' | 'desktop' | 'installed' | 'none'
const INSTALLED = 'aiu-app-installed'

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true

export function installMode(): InstallMode {
  if (isStandalone()) return 'installed'
  if ((window as any).__installEvent) return 'prompt'
  const ua = navigator.userAgent
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  const phone = ios || /Android/i.test(ua)
  if (phone && /FBAN|FBAV|FB_IAB|Instagram|Snapchat|musical_ly|TikTok|Line\/|; wv\)/i.test(ua)) return 'inapp'
  return ios ? 'ios' : phone ? 'menu' : /Chrome\//.test(ua) ? 'desktop' : 'none'
}

/** True when this device already installed the app (the browser told us so once). */
export const wasInstalled = () => { try { return localStorage.getItem(INSTALLED) === '1' } catch { return false } }

export function useInstall() {
  const [mode, setMode] = useState<InstallMode | null>(null)   // null until the browser has been asked
  const [steps, setSteps] = useState(false)
  useEffect(() => {
    const read = () => setMode(installMode())
    const done = () => { try { localStorage.setItem(INSTALLED, '1') } catch { /* private mode */ } (window as any).__installEvent = null; setMode('installed') }
    const again = () => { try { localStorage.removeItem(INSTALLED) } catch { /* private mode */ } read() }   // offered again = it was uninstalled
    read()
    window.addEventListener('aiu-installable', again)
    window.addEventListener('appinstalled', done)
    return () => { window.removeEventListener('aiu-installable', again); window.removeEventListener('appinstalled', done) }
  }, [])
  const install = useCallback(async () => {
    if (mode === 'installed') return
    const e = (window as any).__installEvent
    if (!e) { setSteps(true); return }
    ;(window as any).__installEvent = null      // the browser allows one use per offer
    await e.prompt()
    await e.userChoice.catch(() => {})
    setMode(m => (m === 'installed' ? m : installMode()))     // 'appinstalled' may have said so already
  }, [mode])
  return { mode, install, steps, closeSteps: () => setSteps(false) }
}
