// src/components/mascot/useSpider.ts — how the spider lives, the same for everybody:
// it strolls right and left on its own, and you can pick it up, carry it, throw it, or walk it with the arrow keys.
// One animation loop writes straight to the DOM; React only hears about taps and arrivals.
import { useEffect, useRef } from 'react'

const SPEED = 46          // px per second when strolling
const GRAVITY = 2600
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

interface Options {
  animations: boolean
  /** Something to stop for (a line to say, the open message box). null = free to stroll. */
  call: string | null
  /** Free space it needs beside it for that. On a phone it first runs to the nearest edge. */
  room?: number
  /** It stands still at x, ready for `call`. Called again each time it is moved. */
  onArrive: (call: string, x: number, width: number) => void
  onTap: () => void
  side?: 'left' | 'right'
}

export function useSpider({ animations, call, room = 0, onArrive, onTap, side = 'left' }: Options) {
  const stage = useRef<HTMLDivElement>(null)
  const now = useRef({ call, room, onArrive, onTap })
  now.current = { call, room, onArrive, onTap }
  const s = useRef({ x: NaN, y: 0, vx: 0, vy: 0, held: false, steer: 0, stand: null as number | null, arrived: null as string | null, calm: false, hop: () => {} })
  const dragged = useRef(false)
  const grab = useRef<{ id: number; dx: number; dy: number; x0: number; y0: number; t: number; px: number } | null>(null)

  const width = () => stage.current?.offsetWidth || 80
  const max = () => Math.max(0, window.innerWidth - width() - 10)
  const put = () => { if (stage.current) stage.current.style.transform = `translate(${Math.round(s.current.x)}px, ${-Math.round(s.current.y)}px)` }
  const set = (k: string, v: string) => { const d = stage.current?.dataset; if (d && d[k] !== v) d[k] = v }
  const arrive = () => {
    const { call, onArrive } = now.current
    if (!call || s.current.arrived === call) return
    s.current.arrived = call
    onArrive(call, s.current.x, width())
  }

  useEffect(() => {
    const el = stage.current, me = s.current
    if (!el) return
    if (Number.isNaN(me.x)) me.x = side === 'right' ? max() - 8 : 24
    me.calm = !animations || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const onResize = () => { me.x = clamp(me.x, 0, max()); me.stand = null; me.arrived = null; put(); if (me.calm) arrive() }
    window.addEventListener('resize', onResize)
    if (me.calm) {
      me.y = 0; put(); set('still', '1'); set('walk', '0'); set('air', '0'); me.hop = () => {}; me.arrived = null; arrive()
      return () => window.removeEventListener('resize', onResize)
    }
    set('still', '0'); put()

    let raf = 0, last = 0, target = me.x, rest = 1
    let t1: ReturnType<typeof setTimeout> | undefined
    const once = (k: string, ms: number) => { set(k, '0'); void el.offsetWidth; set(k, '1'); clearTimeout(t1); t1 = setTimeout(() => { set('hop', '0'); set('land', '0') }, ms) }
    me.hop = () => { if (!me.y && !me.held) once('hop', 640) }

    const step = (t: number) => {
      raf = requestAnimationFrame(step)
      const dt = Math.min(0.04, (t - last) / 1000); last = t
      if (me.held) { set('walk', '0'); me.stand = null; me.arrived = null; return }          // the finger moves it
      if (me.y > 0 || me.vy > 0) {                                                           // let go in the air: it falls
        me.vy -= GRAVITY * dt; me.y += me.vy * dt; me.x += me.vx * dt
        if (me.x < 0 || me.x > max()) { me.vx *= -0.5; me.x = clamp(me.x, 0, max()) }
        if (me.y <= 0) {
          me.y = 0
          if (me.vy < -700) me.vy *= -0.28
          else { me.vy = me.vx = 0; set('air', '0') }
          once('land', 260); target = me.x; rest = t + 900
        }
        put(); return
      }
      me.x = clamp(me.x, 0, max())
      const { call, room } = now.current
      if (me.steer) { target = me.stand = clamp(me.x + me.steer, 0, max()); me.steer = 0; rest = 0; me.arrived = null }
      if (!call) me.stand = null
      else if (me.stand === null) {                                  // stop here, or run to the edge if it is too tight
        const free = Math.max(me.x, window.innerWidth - me.x - width())
        target = me.stand = free >= room ? me.x : me.x < max() / 2 ? 4 : max()
      }

      const gap = target - me.x
      if (Math.abs(gap) >= 1) {
        set('walk', '1'); set('face', gap > 0 ? 'right' : 'left')
        me.x += Math.sign(gap) * Math.min(Math.abs(gap), SPEED * (call ? 3.6 : 1) * dt)
      } else {
        set('walk', '0')
        if (call) { set('face', 'front'); arrive(); rest = t + 1500 }
        else {
          if (!rest) {                                       // got there: rest, look around, maybe hop
            rest = t + 1200 + Math.random() * 4200
            const mood = Math.random()
            if (mood < 0.35) me.hop()
            else if (mood < 0.7) set('face', el.dataset.face === 'left' ? 'right' : 'left')
            else set('face', 'front')
          }
          if (t > rest) { rest = 0; target = Math.random() * max() }
        }
      }
      put()
    }
    raf = requestAnimationFrame(t => { last = t; step(t) })
    return () => { cancelAnimationFrame(raf); clearTimeout(t1); window.removeEventListener('resize', onResize) }
  }, [animations])

  // The loop notices a new call by itself; without animations there is no loop.
  useEffect(() => {
    if (!call) s.current.arrived = null
    else if (s.current.calm) arrive()
  }, [call])

  // ── Your hand ──
  const drop = () => {
    const me = s.current, g = grab.current
    if (!g) return
    grab.current = null
    if (!me.held) return
    me.held = false; set('held', '0')
    setTimeout(() => { dragged.current = false }, 60)        // only the click of this same drag is not a tap
    if (performance.now() - g.t > 80) me.vx = 0             // it was held still before letting go
    if (me.calm) { me.y = 0; me.vx = 0; set('air', '0'); put(); me.arrived = null; arrive() }
    else if (me.y <= 0) { me.y = 0; me.vy = 0.01 }
  }
  const button = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return
      dragged.current = false
      e.currentTarget.setPointerCapture(e.pointerId)
      const me = s.current
      grab.current = { id: e.pointerId, dx: e.clientX - me.x, dy: e.clientY + me.y, x0: e.clientX, y0: e.clientY, t: performance.now(), px: e.clientX }
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      const g = grab.current, me = s.current
      if (!g || g.id !== e.pointerId) return
      if (!me.held) {
        if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 6) return
        me.held = dragged.current = true; me.vx = me.vy = 0; set('held', '1'); set('face', 'front')
      }
      const t = performance.now(), dt = Math.max(8, t - g.t)
      me.vx = clamp(me.vx * 0.6 + ((e.clientX - g.px) / dt) * 1000 * 0.4, -1100, 1100)
      g.t = t; g.px = e.clientX
      me.x = clamp(e.clientX - g.dx, 0, max())
      me.y = clamp(g.dy - e.clientY, 0, window.innerHeight - (stage.current?.offsetHeight || 50) - 70)
      set('air', me.y > 6 ? '1' : '0')
      put()
    },
    onPointerUp: drop,
    onPointerCancel: drop,
    onLostPointerCapture: drop,
    onClick: () => { if (!dragged.current) now.current.onTap() },
    onKeyDown: (e: React.KeyboardEvent) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (!d) return
      e.preventDefault()
      const me = s.current
      if (me.calm) { me.x = clamp(me.x + d * 40, 0, max()); put(); me.arrived = null; arrive() }
      else me.steer = d * 90
    },
  }
  return { stage, button, hop: () => s.current.hop() }
}
