'use client'
// src/components/ui/Lightbox.tsx — one picture on the whole screen. Escape, the X, or a press anywhere closes it.
// With `onGo` it walks through a gallery: the two arrows, the arrow keys, or a swipe.
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Z } from '@/lib/z'

export function Lightbox({ src, onClose, at = 0, of = 1, onGo }: { src: string; onClose: () => void; at?: number; of?: number; onGo?: (i: number) => void }) {
  const close = useRef(onClose)
  close.current = onClose
  const box = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const many = !!onGo && of > 1
  const step = (d: number) => { if (many) onGo((at + d + of) % of) }
  const go = useRef(step)
  go.current = step
  const from = useRef<number | null>(null)       // where the finger went down
  const swiped = useRef(false)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current() }
      if (e.key === 'ArrowLeft') go.current(-1)
      if (e.key === 'ArrowRight') go.current(1)
      if (e.key === 'Tab') {                                                 // only the buttons here can be reached
        e.preventDefault()
        const all = [...(box.current?.querySelectorAll('button') || [])], i = all.indexOf(document.activeElement as HTMLButtonElement)
        all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    document.body.style.overflow = 'hidden'
    btn.current?.focus()
    return () => { document.removeEventListener('keydown', onKey, true); document.body.style.overflow = overflow; before?.focus?.({ preventScroll: true }) }
  }, [])
  return createPortal(
    <div ref={box} role="dialog" aria-modal="true" aria-label="Picture" onClick={() => { if (!swiped.current) onClose(); swiped.current = false }}
      onTouchStart={e => { swiped.current = false; from.current = e.touches.length === 1 && (window.visualViewport?.scale ?? 1) < 1.05 ? e.touches[0].clientX : null /* zoomed in: the finger is reading, not turning pages */ }}
      onTouchEnd={e => { if (from.current === null) return; const d = e.changedTouches[0].clientX - from.current; from.current = null; if (many && Math.abs(d) > 45) { swiped.current = true; setTimeout(() => { swiped.current = false }, 350); step(d < 0 ? 1 : -1) } }}
      style={{ position: 'fixed', inset: 0, zIndex: Z.modal, background: 'rgba(6,6,9,.94)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, cursor: 'zoom-out', animation: 'fadeIn .16s ease' }}>
      <img src={src} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 10 }} />
      <button ref={btn} type="button" aria-label="Close" className="icon-btn"
        style={{ position: 'absolute', top: 'max(14px, env(safe-area-inset-top))', right: 14, background: 'rgba(30,30,38,.85)', color: 'white' }}><X size={20} /></button>
      {many && <>
        <button type="button" aria-label="Previous photo" className="icon-btn" onClick={e => { e.stopPropagation(); step(-1) }}
          style={{ position: 'absolute', left: 10, top: '50%', marginTop: -20, background: 'rgba(30,30,38,.85)', color: 'white' }}><ChevronLeft size={22} /></button>
        <button type="button" aria-label="Next photo" className="icon-btn" onClick={e => { e.stopPropagation(); step(1) }}
          style={{ position: 'absolute', right: 10, top: '50%', marginTop: -20, background: 'rgba(30,30,38,.85)', color: 'white' }}><ChevronRight size={22} /></button>
        <span aria-live="polite" style={{ position: 'absolute', bottom: 'max(16px, env(safe-area-inset-bottom))', left: '50%', transform: 'translateX(-50%)', padding: '4px 12px', borderRadius: 20, background: 'rgba(30,30,38,.85)', color: 'white', fontSize: 13 }}>{at + 1} / {of}</span>
      </>}
    </div>, document.body)
}
