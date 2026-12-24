// src/components/ui/NightSky.tsx — stars only: the colours of the sky belong to whoever uses it (globals.css, "THE SKY").
// Three sheets of stars; two of them slowly fade in and out. The fading is on the whole sheet, never on single
// stars, so a phone has nothing to redraw. The places come from a fixed seed: the server and the browser agree.
import { useMemo } from 'react'

const COLORS = ['#ffffff', '#ffffff', '#d5d9ff', '#b9c4ff', '#ffd3dc']

function sheet(n: number, w: number, h: number, seed: number) {
  let s = seed
  const next = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 5; i++) next()
  return Array.from({ length: n }, () => ({
    x: Math.round(next() * w),
    y: Math.round(next() ** 1.25 * h),                       // a few more up high than near the ground
    r: Math.round((0.45 + next() ** 4 * 1.35) * 100) / 100,  // most are dust, a handful are bright
    o: Math.round((0.35 + next() * 0.6) * 100) / 100,
    c: COLORS[Math.floor(next() * COLORS.length)],
  }))
}

export function NightSky({ w = 1200, h = 700, stars = 170, shooting = false }: { w?: number; h?: number; stars?: number; shooting?: boolean }) {
  const sheets = useMemo(() => [sheet(Math.round(stars * 0.6), w, h, 71), sheet(Math.round(stars * 0.2), w, h, 1301), sheet(Math.round(stars * 0.2), w, h, 9973)], [w, h, stars])
  return (
    <span className="sky-stars" aria-hidden="true">
      {sheets.map((all, i) => (
        <svg key={i} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMin slice">
          {all.map((p, j) => <circle key={j} cx={p.x} cy={p.y} r={p.r} fill={p.c} opacity={p.o} />)}
        </svg>
      ))}
      {shooting && <i className="sky-shoot" />}
    </span>
  )
}
