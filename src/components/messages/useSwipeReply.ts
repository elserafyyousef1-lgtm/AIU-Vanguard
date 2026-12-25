'use client'
// Phone: pull a message to the right and let go to answer it, as in WhatsApp.
// One set of handlers on the whole list. A message is any element with data-id; the part that moves has data-row.
// The list needs `touch-action: pan-y`: the browser keeps scrolling up and down, and sideways belongs to us.
import { useRef, type PointerEvent, type MouseEvent } from 'react'

const START = 10          // px before we decide: a tap, a scroll or a pull
const GO = 54             // pulled this far: letting go answers
const MOST = 78
const EDGE = 24           // the edge of an iPhone screen means "back"

interface Pull { id: string; row: HTMLElement; pointer: number; x: number; y: number; moving: boolean; far: number }

export function useSwipeReply(onReply: (id: string) => void, on: boolean) {
  const pull = useRef<Pull | null>(null)
  const ended = useRef(0)

  const move = (row: HTMLElement, px: number) => {
    row.style.transition = px ? 'none' : ''
    row.style.transform = px ? `translateX(${px}px)` : ''
    row.style.setProperty('--pull', String(Math.min(1, px / GO)))
    row.toggleAttribute('data-ready', px >= GO)
  }
  const stop = () => { const p = pull.current; pull.current = null; if (p?.moving) { move(p.row, 0); ended.current = Date.now() } }

  return {
    onPointerDown: (e: PointerEvent) => {
      stop()
      if (!on || e.pointerType === 'mouse' || !e.isPrimary || e.clientX < EDGE) return
      const at = e.target as HTMLElement
      const msg = at.closest<HTMLElement>('[data-id]'), row = msg?.querySelector<HTMLElement>('[data-row]')
      if (!msg || !row || at.closest('input')) return           // the line of a voice message has its own sideways move
      pull.current = { id: msg.dataset.id!, row, pointer: e.pointerId, x: e.clientX, y: e.clientY, moving: false, far: 0 }
    },
    onPointerMove: (e: PointerEvent) => {
      const p = pull.current
      if (!p || e.pointerId !== p.pointer) return
      const dx = e.clientX - p.x, dy = Math.abs(e.clientY - p.y)
      if (!p.moving) {
        if (Math.abs(dx) < START && dy < START) return
        if (dx < START || dy > dx) { pull.current = null; return }
        p.moving = true
      }
      const way = Math.max(0, dx - START), px = way > GO ? Math.min(MOST, GO + (way - GO) * .35) : way
      if (px >= GO && p.far < GO) { try { navigator.vibrate?.(8) } catch {} }
      p.far = px
      move(p.row, px)
    },
    onPointerUp: (e: PointerEvent) => {
      const p = pull.current
      if (!p || e.pointerId !== p.pointer) return
      stop()
      if (p.far >= GO) onReply(p.id)
    },
    onPointerCancel: stop,
    // A pull is not a press: it must not open a picture or the actions of the message.
    onClickCapture: (e: MouseEvent) => { if (Date.now() - ended.current < 350) { e.preventDefault(); e.stopPropagation() } },
  }
}
