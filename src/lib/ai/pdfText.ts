// src/lib/ai/pdfText.ts
// ───────────────────────────────────────────────────────────
// PDF → clean text, ONE STRING PER PAGE (so every chunk can cite its page).
//
// Why not just unpdf's extractText()? PDFs printed from a browser store Arabic as
// already-shaped glyphs in VISUAL order ("ﺺﻟﺎﺧ ﺔﻃﺎﺴﺒﺑ" instead of "ببساطة خالص").
// The text looks fine on screen but reads backwards to any AI. For pages like that we
// rebuild each line from glyph positions and put it back in logical order.
// Pages without shaped glyphs take the plain path, unchanged.
// ───────────────────────────────────────────────────────────

export interface PdfItem { str: string; dir: string; transform: number[]; width: number; hasEOL?: boolean }

const SHAPED = /[ﭐ-﷿ﹰ-ﻼ]/
const isArabicLetter = (c: string) => /[؀-ٟ٪-ۯۺ-ࣿﭐ-﷿ﹰ-ﻼ]/.test(c)
const isBaseArabic = (c: string) => /[؀-ٟ٪-ۯۺ-ࢬ]/.test(c)   // what pdf.js treats as RTL
const isLtr = (c: string) => /[A-Za-z0-9À-ɏͰ-Ͽ٠-٩⁰-₟∀-⋿%°]/.test(c)
const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«', '<': '>', '>': '<' }

// Characters Postgres/JSON refuse (NUL, lone surrogates) plus zero-width/bidi noise.
export function sanitizeText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
}

// Reverse the maximal runs that start and end with a char matching `is` (neutrals inside are kept in the run).
function reverseRuns(chars: string[], is: (c: string) => boolean, neutral: (c: string) => boolean): string[] {
  const out = chars.slice()
  for (let i = 0; i < out.length; i++) {
    if (!is(out[i])) continue
    let end = i
    for (let j = i + 1; j < out.length && (is(out[j]) || neutral(out[j])); j++) if (is(out[j])) end = j
    const run = out.slice(i, end + 1).reverse()
    for (let k = 0; k < run.length; k++) out[i + k] = run[k]
    i = end
  }
  return out
}

const neutralChar = (c: string) => !isArabicLetter(c) && !isLtr(c)

// pdf.js already "fixed" the unshaped letters inside each item; undo that to get pure visual order.
function toVisual(item: PdfItem): string {
  const chars = Array.from(item.str)
  if (!chars.some(isBaseArabic)) return item.str
  if (item.dir === 'rtl') {
    return reverseRuns(chars.reverse(), (c) => !isBaseArabic(c) && !neutralChar(c), neutralChar).join('')
  }
  return reverseRuns(chars, isBaseArabic, neutralChar).join('')
}

// Only the shaped Arabic glyphs are folded — NFKC on everything would turn 10⁻⁶ into 10-6.
const foldShaped = (s: string) => s.replace(/[\uFB50-\uFDFF\uFE70-\uFEFC]+/g, (m) => m.normalize('NFKC'))

// One visually-ordered line → logical reading order, with shaped glyphs folded to normal letters.
export function visualToLogical(line: string): string {
  const chars = Array.from(line)
  const arabic = chars.filter(isArabicLetter).length
  if (!arabic) return line
  const latin = chars.filter((c) => /[A-Za-z]/.test(c)).length
  const letters = chars.filter((c) => isArabicLetter(c) || /[A-Za-z]/.test(c))
  let out: string[]
  if (isArabicLetter(letters[letters.length - 1]) || arabic * 2 >= latin) {
    // Right-to-left line: flip everything, then flip the Latin/number islands back.
    // Brackets are mirrored only outside those islands (they display unflipped inside them).
    out = chars.slice().reverse()
    const mirrored = out.map((c) => MIRROR[c] || c)
    for (let i = 0; i < out.length; i++) {
      if (!isLtr(out[i])) continue
      let start = i, end = i
      for (let j = i + 1; j < out.length && !isArabicLetter(out[j]); j++) if (isLtr(out[j])) end = j
      // "SDU (Service Data Unit)": the closing bracket sits just outside the island — pull it in.
      const inside = out.slice(start, end + 1)
      const count = (c: string) => inside.filter((x) => x === c).length
      if (count('(') > count(')') && out[start - 1] === ')') start--
      else if (count(')') > count('(') && out[end + 1] === '(') end++
      const run = out.slice(start, end + 1).reverse()
      for (let k = 0; k < run.length; k++) mirrored[start + k] = run[k]
      i = end
    }
    out = mirrored
  } else {
    out = reverseRuns(chars, isArabicLetter, (c) => c === ' ')
  }
  return foldShaped(out.join(''))
}

// Rebuild a page whose Arabic is shaped glyphs, from item positions.
export function rebuildPage(items: PdfItem[]): string {
  const lines: { y: number; size: number; parts: { x: number; y: number; size: number; w: number; s: string }[] }[] = []
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue
    const [, , , d, x, y] = it.transform
    const size = Math.abs(d) || Math.abs(it.transform[1]) || 10
    const line = lines.find((l) => Math.abs(l.y - y) <= Math.min(l.size, size) * 0.35)
    const part = { x, y, size, w: it.width, s: toVisual(it) }
    if (line) line.parts.push(part)
    else lines.push({ y, size, parts: [part] })
  }
  lines.sort((a, b) => b.y - a.y)
  return lines.map((l) => {
    l.parts.sort((a, b) => a.x - b.x)
    // Wide gaps are column/cell boundaries: order each cell on its own, then read the row in its direction.
    const base = l.parts.reduce((m, p) => (p.size > m.size ? p : m), l.parts[0])
    const cells: string[] = []
    let cur = '', right = -Infinity
    for (const p of l.parts) {
      const gap = p.x - right
      if (cur && gap > l.size * 1.8) { cells.push(cur); cur = '' }
      // Small raised/lowered pieces are exponents and subscripts: 10⁻⁶ must not read as "106".
      const shift = p.y - base.y
      const script = cur && p.size < base.size * 0.85 && /^[\w+\-−,.]+$/.test(p.s.trim()) && gap < base.size * 0.3
        ? (shift > base.size * 0.12 ? '^' : shift < -base.size * 0.05 ? '_' : '') : ''
      cur += (script || (cur && gap > l.size * 0.12 && !cur.endsWith(' ') ? ' ' : '')) + p.s
      right = Math.max(right, p.x + p.w)
    }
    if (cur) cells.push(cur)
    const logical = cells.map((c) => visualToLogical(c).replace(/\s+/g, ' ').trim()).filter(Boolean)
    if (logical.some((c) => /[؀-ۿ]/.test(c))) logical.reverse()
    return logical.join(' | ')
  }).filter(Boolean).join('\n')
}

// Plain path: same text pdf.js gives, one line per visual line.
function plainPage(items: PdfItem[]): string {
  return items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('').normalize('NFC')
}

export async function extractPdfPages(pdf: any): Promise<string[]> {
  const pages: string[] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    const content = await page.getTextContent()
    const items = (content.items as any[]).filter((i) => typeof i.str === 'string') as PdfItem[]
    const shaped = items.some((i) => SHAPED.test(i.str))
    pages.push(sanitizeText(shaped ? rebuildPage(items) : plainPage(items)).trim())
  }
  return pages
}
