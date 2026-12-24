'use client'
// src/components/ai/RichText.tsx
// Premium renderer for the AI tutor's markdown-ish answers. Handles code fences, headings,
// ordered/unordered lists, GFM tables, blockquote callouts, **bold**, `inline code`, links,
// inline $math$ AND multi-line $$display$$ blocks (matrices, systems, \boxed answers) via KaTeX.
// No markdown dependency: it covers exactly what a tutor's answer contains, keeps all non-math
// text going through React (auto-escaped) so it stays XSS-safe, and auto-detects RTL/LTR per
// block so Arabic and English both read naturally.
import { memo, useState } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { Copy, Check } from 'lucide-react'
import { tableCells, copyText, textDir } from '@/lib/ai/markdown'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
))

// While an answer streams in, the same formulas are rendered again on every update — keep them.
const mathCache = new Map<string, string>()

function math(tex: string, display: boolean): string {
  const key = (display ? 'D' : 'I') + tex
  const hit = mathCache.get(key)
  if (hit !== undefined) return hit
  // KaTeX HTML is safe. If it throws, fall back to the ESCAPED source so nothing raw ever
  // reaches dangerouslySetInnerHTML (no XSS).
  let html: string
  try { html = katex.renderToString(tex, { displayMode: display, throwOnError: false }) }
  catch { html = esc(tex) }
  if (mathCache.size > 600) mathCache.clear()
  mathCache.set(key, html)
  return html
}

function CopyBtn({ text, label }: { text: string; label: string }) {
  const [ok, setOk] = useState(false)
  return (
    <button type="button" aria-label={label} title={label}
      onClick={async () => { if (await copyText(text)) { setOk(true); setTimeout(() => setOk(false), 1500) } }}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 38, padding: '8px 10px', borderRadius: 10, background: 'transparent', border: 'none', color: ok ? '#3fae6a' : 'var(--t2)', cursor: 'pointer', fontSize: 12, fontFamily: 'var(--font)' }}>
      {ok ? <Check size={14} /> : <Copy size={14} />} {ok ? 'Copied' : 'Copy'}
    </button>
  )
}

const barStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 2px 0 13px', background: 'var(--s2)', borderBottom: '1px solid var(--br)', fontSize: 11, color: 'var(--t3)', fontFamily: 'var(--font-mono)' }

// Normalize the LaTeX delimiters some models emit (\[ \], \( \)) to $$ and $ so they render.
function normalizeMath(s: string): string {
  return s.replace(/\\\[/g, '$$$$').replace(/\\\]/g, '$$$$').replace(/\\\(/g, '$').replace(/\\\)/g, '$')
}

const safeHref = (u: string) => (/^(https?:\/\/|\/|mailto:)/i.test(u) ? u : null)

// One line of prose → React nodes (bold / inline code / inline math / links / plain).
function inline(text: string, k: string): React.ReactNode[] {
  const out: React.ReactNode[] = []
  const re = /(\$[^$\n]+\$|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g
  let last = 0, m: RegExpExecArray | null, i = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    if (t.startsWith('$')) {
      out.push(<span key={k + i} dangerouslySetInnerHTML={{ __html: math(t.slice(1, -1), false) }} />)
    } else if (t.startsWith('**')) {
      out.push(<strong key={k + i} style={{ fontWeight: 700, color: 'var(--t)' }}>{inline(t.slice(2, -2), k + i + 'b')}</strong>)
    } else if (t.startsWith('`')) {
      out.push(<code key={k + i} style={{ background: 'var(--s4)', padding: '1.5px 5px', borderRadius: 5, fontFamily: 'var(--font-mono)', fontSize: 'max(11px, 0.86em)' }}>{t.slice(1, -1)}</code>)
    } else {
      const mm = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)!
      const href = safeHref(mm[2])
      out.push(href
        ? <a key={k + i} href={href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-text)', textDecoration: 'underline', textUnderlineOffset: 2 }}>{mm[1]}</a>
        : mm[1])
    }
    last = m.index + t.length; i++
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const isTableSep = (s: string) => /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(s) && s.includes('-')

// List items with their nesting depth → real nested <ul>/<ol>.
interface Item { depth: number; ordered: boolean; start: number; text: string; id: number }
function renderList(items: Item[], key: string): React.ReactNode {
  const { ordered, depth, start } = items[0]
  const rows: { item: Item; kids: Item[] }[] = []
  const rest: Item[] = []
  for (const it of items) {
    if (rest.length) { rest.push(it); continue }
    if (it.depth > depth && rows.length) rows[rows.length - 1].kids.push(it)
    else if (it.ordered === ordered) rows.push({ item: it, kids: [] })
    else rest.push(it)               // "1." list directly followed by a "-" list at the same level
  }
  // NOTE: set listStyleType explicitly — the app's global CSS reset strips list markers, and
  // display:flex would also remove them. Keep it a plain block list with real bullets/numbers.
  const base: React.CSSProperties = { margin: '7px 0', paddingInlineStart: 22, listStylePosition: 'outside' }
  const dir = textDir(items.map((x) => x.text).join(' '))   // one side for the whole list, so the markers line up
  const lis = rows.map(({ item, kids }) => (
    <li key={key + 'li' + item.id} dir={dir} style={{ lineHeight: 1.6, marginBottom: 4, paddingInlineStart: 3 }}>
      {inline(item.text, key + item.id + '-')}
      {kids.length > 0 && renderList(kids, key + item.id + 'k')}
    </li>
  ))
  return (
    <div key={key + 'l' + items[0].id} style={{ display: 'contents' }}>
      {ordered
        ? <ol start={start} dir={dir} style={{ ...base, listStyleType: 'decimal' }}>{lis}</ol>
        : <ul dir={dir} style={{ ...base, listStyleType: 'disc' }}>{lis}</ul>}
      {rest.length > 0 && renderList(rest, key + 'r')}
    </div>
  )
}
const LIST_LINE = /^(\s*)(?:([-*•])|(\d+)[.)])\s+(.*)$/

// Prose (no code fences, no display math) → block nodes: headings, lists, tables, quotes, paragraphs.
function renderProse(text: string, key: string): React.ReactNode[] {
  const blocks: React.ReactNode[] = []
  const lines = text.split('\n')
  let list: Item[] = []
  let indents: number[] = []          // open indentation levels, outermost first
  const flushList = () => {
    if (list.length) blocks.push(renderList(list, key + 'L' + blocks.length))
    list = []; indents = []
  }

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    const t = line.trim()
    if (!t) {
      // A blank line between items doesn't end the list (it used to, so "1. … 2. …" showed 1, 1, 1).
      let n = li + 1
      while (n < lines.length && !lines[n].trim()) n++
      if (list.length && n < lines.length && LIST_LINE.test(lines[n])) continue
      flushList(); continue
    }

    // Table: a row with '|' immediately followed by a separator row.
    if (t.includes('|') && li + 1 < lines.length && isTableSep(lines[li + 1])) {
      flushList()
      const header = tableCells(t)
      const rows: string[][] = []
      let j = li + 2
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) { rows.push(tableCells(lines[j])); j++ }
      li = j - 1
      blocks.push(
        <div key={key + 't' + blocks.length} style={{ margin: '8px 0', border: '1px solid var(--br)', borderRadius: 10, overflow: 'hidden' }}>
          <div dir="ltr" style={{ ...barStyle, justifyContent: 'flex-end' }}><CopyBtn label="Copy table" text={[header, ...rows].map((r) => r.join('\t')).join('\n')} /></div>
          <div style={{ overflowX: 'auto' }}>
          <table dir={textDir(header.join(' ')) === 'rtl' ? 'rtl' : 'ltr'} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'max(11.5px, 0.92em)' }}>
            <thead><tr>{header.map((h, x) => (
              <th key={x} style={{ textAlign: 'start', padding: '7px 11px', background: 'var(--s2)', color: 'var(--t)', fontWeight: 700, fontFamily: 'var(--font-mono)', fontSize: 'max(11.5px, 0.9em)', letterSpacing: '0.02em', borderBottom: '1px solid var(--br2)', whiteSpace: 'nowrap' }}><span dir={textDir(h)} style={{ display: 'inline-block' }}>{inline(h, key + 'th' + x)}</span></th>
            ))}</tr></thead>
            <tbody>{rows.map((r, y) => (
              <tr key={y} style={{ background: y % 2 ? 'rgba(127,127,127,0.05)' : 'transparent' }}>{r.map((c, x) => (
                <td key={x} style={{ textAlign: 'start', padding: '7px 11px', color: 'var(--t2)', borderBottom: y < rows.length - 1 ? '1px solid var(--br)' : 'none', verticalAlign: 'top' }}><span dir={textDir(c)} style={{ display: 'inline-block' }}>{inline(c, key + 'td' + y + '-' + x)}</span></td>
              ))}</tr>
            ))}</tbody>
          </table>
          </div>
        </div>
      )
      continue
    }

    // Blockquote → typed callout. A leading label (Exam tip / Trap / Check / Definition,
    // or Arabic نصيحة / فخ / تحقق / تعريف) colors the border + label so the tutor's
    // exam tips and traps read as purpose-built study callouts, not generic quotes.
    if (t.startsWith('>')) {
      flushList()
      const quote: string[] = []
      let j = li
      while (j < lines.length && lines[j].trim().startsWith('>')) { quote.push(lines[j].trim().replace(/^>\s?/, '')); j++ }
      li = j - 1
      const first = quote[0] || ''
      const m0 = first.match(/^(exam tip|tip|trap|warning|check(?: yourself)?|definition|note|نصيحة(?:\s*للامتحان)?|فخ|تحقق|تعريف|ملاحظة|ملحوظة)\s*[:：]\s*/i)
      let accent = 'var(--accent)'
      if (m0) {
        const lbl = m0[1].toLowerCase()
        accent = /trap|warning|فخ/.test(lbl) ? '#e0913a'
          : /check|تحقق/.test(lbl) ? '#3fae6a'
            : /definition|تعريف/.test(lbl) ? '#5b8def'
              : /tip|نصيحة/.test(lbl) ? '#d99b2b'
                : 'var(--accent)'
      }
      blocks.push(
        <div key={key + 'q' + li} dir={textDir(quote.join(' ').slice(m0 ? m0[0].length : 0))} style={{ margin: '9px 0', padding: '9px 13px', background: 'var(--s2)', borderInlineStart: `3px solid ${accent}`, borderStartEndRadius: 8, borderEndEndRadius: 8, color: 'var(--t2)', fontSize: '0.96em', lineHeight: 1.6 }}>
          {quote.map((q, x) => {
            if (x === 0 && m0) {
              return <div key={x}><strong style={{ color: accent === 'var(--accent)' ? 'var(--accent-text)' : accent, fontWeight: 700 }}>{q.slice(0, m0[0].length)}</strong>{inline(q.slice(m0[0].length), key + 'qi' + x)}</div>
            }
            return <div key={x}>{inline(q, key + 'qi' + x)}</div>
          })}
        </div>
      )
      continue
    }

    // Lists (ordered / unordered, nested by indentation)
    const m = /^([-*_])\1{2,}$/.test(t) ? null : line.match(LIST_LINE)
    if (m) {
      const indent = m[1].replace(/\t/g, '    ').length
      while (indents.length && indent < indents[indents.length - 1]) indents.pop()
      if (!indents.length || indent > indents[indents.length - 1] + 1) indents.push(indent)
      list.push({ depth: indents.length - 1, ordered: Boolean(m[3]), start: m[3] ? Number(m[3]) : 1, text: m[4], id: li })
      continue
    }
    // An indented line under an item is that item's second line, not a new paragraph.
    if (list.length && /^\s{2,}\S/.test(line)) { list[list.length - 1].text += ' ' + t; continue }
    flushList()

    // Headings
    const h = t.match(/^(#{1,6})\s+(.*)/)
    if (h) {
      const lvl = h[1].length
      const hStyle: React.CSSProperties = lvl === 1
        ? { fontWeight: 800, fontSize: '1.12em', margin: '12px 0 5px', letterSpacing: '-0.01em', color: 'var(--t)' }
        : lvl === 2
          ? { fontWeight: 800, fontSize: '1.04em', margin: '13px 0 5px', letterSpacing: '-0.01em', color: 'var(--t)' }
          : { fontWeight: 700, fontSize: '0.98em', margin: '9px 0 3px', color: 'var(--t2)' }
      blocks.push(<div key={key + 'h' + li} dir={textDir(h[2])} style={hStyle}>{inline(h[2], key + li + '-')}</div>)
      continue
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(t)) { blocks.push(<div key={key + 'hr' + li} style={{ height: 1, background: 'var(--br)', margin: '10px 0' }} />); continue }

    // Paragraph
    blocks.push(<div key={key + 'p' + li} dir={textDir(line)} style={{ margin: '0 0 6px', lineHeight: 1.62 }}>{inline(line, key + li + '-')}</div>)
  }
  flushList()
  return blocks
}

// memo: while one answer streams in, the finished answers above it are not parsed again.
export const RichText = memo(function RichText({ content }: { content: string }) {
  const blocks: React.ReactNode[] = []
  normalizeMath(content || '').split(/```/).forEach((part, pi) => {
    // Odd segments are fenced code blocks.
    if (pi % 2 === 1) {
      const lang = part.match(/^([a-zA-Z0-9+#-]*)[ \t]*\n/)?.[1] || ''
      const code = part.replace(/^[a-zA-Z0-9+#-]*[ \t]*\n/, '').replace(/\n$/, '')
      blocks.push(
        <div key={'c' + pi} dir="ltr" style={{ margin: '8px 0', border: '1px solid var(--br2)', borderRadius: 10, overflow: 'hidden' }}>
          <div style={barStyle}><span>{lang || 'code'}</span><CopyBtn label="Copy code" text={code} /></div>
          <pre style={{ background: 'var(--s1)', padding: '11px 13px', overflowX: 'auto', fontSize: 'max(11px, 0.88em)', fontFamily: 'var(--font-mono)', margin: 0, lineHeight: 1.6, color: 'var(--t2)' }}>
            <code>{code}</code>
          </pre>
        </div>
      )
      return
    }
    // Within prose, split on $$ so DISPLAY math (matrices, systems, \boxed answers, which may
    // span many lines) becomes its own centered "card" — the equation feels like a first-class object.
    const segs = part.split(/\$\$/)
    segs.forEach((seg, si) => {
      // An opening $$ with no closing one yet (still streaming): show the source quietly instead of
      // letting KaTeX flash a red error until the rest arrives.
      if (si % 2 === 1 && si === segs.length - 1) {
        if (seg.trim()) blocks.push(<div key={'p' + pi + '-' + si} dir="ltr" style={{ margin: '12px 0', padding: '10px 14px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 12, overflowX: 'auto', fontFamily: 'var(--font-mono)', fontSize: 'max(11px, 0.84em)', color: 'var(--t3)' }}>{seg.trim()}</div>)
        return
      }
      if (si % 2 === 1) {
        const tex = seg.trim()
        if (!tex) return
        // A lone \boxed{...} is the final answer — give it a distinct copper "Final answer" card
        // so the one thing a student scans for under exam pressure pops.
        const boxed = /^\\boxed/.test(tex)
        blocks.push(
          <div key={'m' + pi + '-' + si} style={{ margin: '12px 0', padding: boxed ? '7px 14px 11px' : '10px 14px',
            background: boxed ? 'rgba(201,128,58,0.09)' : 'var(--s2)',
            border: boxed ? '1.5px solid rgba(201,128,58,0.5)' : '1px solid var(--br)',
            borderRadius: 12, overflowX: 'auto' }}>
            {boxed && <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, textTransform: 'uppercase', color: '#c9803a', fontWeight: 700, marginBottom: 4 }}>Final answer · الإجابة النهائية</div>}
            <div style={{ textAlign: 'center' }} dangerouslySetInnerHTML={{ __html: math(tex, true) }} />
          </div>
        )
        return
      }
      if (seg) blocks.push(...renderProse(seg, pi + '-' + si + '-'))
    })
  })
  return <>{blocks}</>
})
