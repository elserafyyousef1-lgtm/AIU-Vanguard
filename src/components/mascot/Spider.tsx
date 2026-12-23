'use client'
// src/components/mascot/Spider.tsx — the Vanguard spider: a tiny pixel sprite, drawn in code.
// Purely visual. What it is doing is set from outside with data attributes on .spider:
//   data-walk="1" legs step · data-talk="1" mouth moves · data-hop="1" one jump · data-held="1" picked up
//   data-mood="happy" narrow smiling eyes, bounces · data-mood="serious" frowns
// Every movement is CSS, so a walking spider never re-renders React.

type Px = [x: number, y: number, w?: number, h?: number]
const W = 20

// Left side only; the right side is the mirror image.
const mirror = (a: Px[]): Px[] => a.map(([x, y, w = 1, h = 1]) => [W - x - w, y, w, h])

const BODY: Px[] = [[6, 0, 8, 1], [5, 1, 10, 6]]
// Four legs a side: raised, bent to the ground, and two under the body. A and B are the two steps.
const LEGS_A: Px[] = [[3, 3, 2], [2, 2], [1, 3, 1, 2], [3, 5, 2], [2, 6, 1, 3], [6, 7, 1, 2], [8, 7]]
const LEGS_B: Px[] = [[3, 3, 2], [2, 3], [1, 4, 1, 2], [3, 5, 2], [2, 6, 1, 2], [6, 7], [8, 7, 1, 2]]
// In the air: all of them hang.
const LEGS_UP: Px[] = [[4, 3], [3, 4, 1, 3], [4, 5], [2, 6, 1, 3], [6, 7, 1, 3], [8, 7, 1, 2]]

const rects = (a: Px[], fill?: string) => a.map(([x, y, w = 1, h = 1], i) => <rect key={i} x={x} y={y} width={w} height={h} fill={fill} />)

export function Spider() {
  return (
    <span className="spider-sprite" aria-hidden="true">
      <svg viewBox={`0 0 ${W} 9`} shapeRendering="crispEdges">
        <g fill="var(--crimson-deep)">
          {/* opposite sides step in turn */}
          <g className="sp-a">{rects(LEGS_A)}{rects(mirror(LEGS_B))}</g>
          <g className="sp-b">{rects(LEGS_B)}{rects(mirror(LEGS_A))}</g>
          <g className="sp-up">{rects(LEGS_UP)}{rects(mirror(LEGS_UP))}</g>
        </g>
        <g className="sp-body">
          {rects(BODY, 'var(--accent)')}
          <g className="sp-look"><g className="sp-eyes">{rects([[7, 3, 1, 2], [12, 3, 1, 2]], '#0d0d11')}</g></g>
          <g className="sp-brows">{rects([[6, 1], [7, 2], [13, 1], [12, 2]], '#0d0d11')}</g>
          <g className="sp-mouth">{rects([[9, 5, 2, 1]], '#0d0d11')}</g>
        </g>
      </svg>
    </span>
  )
}
