'use client'
// src/components/ui/Lightbox.tsx — one picture on the whole screen. Escape, the X, or a press anywhere closes it.
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Z } from '@/lib/z'

export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  const close = useRef(onClose)
  close.current = onClose
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current() }
      if (e.key === 'Tab') { e.preventDefault(); btn.current?.focus() }      // the X is the only thing to reach here
    }
    document.addEventListener('keydown', onKey, true)
    document.body.style.overflow = 'hidden'
    btn.current?.focus()
    return () => { document.removeEventListener('keydown', onKey, true); document.body.style.overflow = overflow; before?.focus?.({ preventScroll: true }) }
  }, [])
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Picture" onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: Z.modal, background: 'rgba(6,6,9,.94)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, cursor: 'zoom-out', animation: 'fadeIn .16s ease' }}>
      <img src={src} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 10 }} />
      <button ref={btn} type="button" aria-label="Close" className="icon-btn"
        style={{ position: 'absolute', top: 'max(14px, env(safe-area-inset-top))', right: 14, background: 'rgba(30,30,38,.85)', color: 'white' }}><X size={20} /></button>
    </div>, document.body)
}
