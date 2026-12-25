'use client'
// Registers public/sw.js (the "no internet" page and the app's notifications), and goes where a tapped notification points.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

// Tapped on the phone = read, as if it had been tapped in the bell. (The bell hears about it from the database.)
const markRead = async (id: unknown) => {
  if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id)) return
  const { createClient } = await import('@/lib/supabase/client')     // only now: most visits never need it here
  await createClient().from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).is('read_at', null)
}

export function ServiceWorker() {
  const router = useRouter()
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    if (process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/sw.js').catch(e => console.warn('[sw]', e))
    // The tap opened the site: its address carries which notification it was.
    const here = new URL(location.href), tapped = here.searchParams.get('n')
    if (tapped) {
      void markRead(tapped)
      here.searchParams.delete('n')
      window.history.replaceState(window.history.state, '', here.pathname + here.search + here.hash)
    }
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== 'aiu-open' || typeof e.data.url !== 'string') return
      void markRead(e.data.id)
      const to = new URL(e.data.url, location.origin)
      if (to.origin !== location.origin) return
      // Already on that page: a new ?c= or #… does not load it again, so ask the page itself (as the bell does).
      const same = to.pathname.toLowerCase() === location.pathname.toLowerCase()
      const chat = to.searchParams.get('c'), post = to.hash.match(/^#(?:post-)?(.+)$/)?.[1]
      if (same && to.pathname === '/messages' && chat) window.dispatchEvent(new CustomEvent('aiu-open-chat', { detail: chat }))
      else if (same && to.pathname.startsWith('/community') && post) window.dispatchEvent(new CustomEvent('aiu-open-post', { detail: post }))
      else router.push(to.pathname + to.search + to.hash)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [router])
  return null
}
