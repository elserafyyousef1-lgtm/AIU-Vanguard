'use client'
// Registers public/sw.js: only shows the "no internet" page, it stores nothing else.
import { useEffect } from 'react'

export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('/sw.js').catch(e => console.warn('[sw]', e))
  }, [])
  return null
}
