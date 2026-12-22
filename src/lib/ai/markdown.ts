// src/lib/ai/markdown.ts
// ───────────────────────────────────────────────────────────
// Pure text helpers behind the answer renderer (RichText) and its copy buttons.
// ───────────────────────────────────────────────────────────

// Split a table row into cells. A '|' only separates cells when it is not escaped (\|), not inside
// `code` and not inside $math$ — "A \| B" and $[0|5]$ are ordinary content.
export function tableCells(row: string): string[] {
  const s = row.trim()
  const out: string[] = []
  let cur = '', inCode = false, inMath = false
  // "$500 | $450" and "$t0 | $t1" are prices and registers, not a formula: real math has no space
  // just inside its dollar signs.
  const opensMath = (i: number) => {
    const end = s.indexOf('$', i + 1)
    if (end < i + 2) return false
    const body = s.slice(i + 1, end)
    return !/^\s|\s$/.test(body) && !(body.endsWith('|') && !body.startsWith('|'))
  }
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\\' && s[i + 1] === '|') { cur += inMath ? '\\|' : '|'; i++; continue }
    if (c === '`') inCode = !inCode && s.indexOf('`', i + 1) > -1
    else if (c === '$' && !inCode && s[i - 1] !== '\\') inMath = !inMath && opensMath(i)
    if (c === '|' && !inCode && !inMath) { out.push(cur); cur = ''; continue }
    cur += c
  }
  out.push(cur)
  if (s.startsWith('|')) out.shift()
  if (out.length > 1 && !out[out.length - 1].trim()) out.pop()
  return out.map((x) => x.trim())
}

// Which way a line reads. dir="auto" looks only at the first letter, so an Arabic sentence that starts
// with an English term ("HDLC بيستخدم…") came out scrambled. Decide by the share of Arabic letters.
export function textDir(s: string): 'rtl' | 'ltr' | 'auto' {
  const t = s.replace(/\$[^$]*\$|`[^`]*`/g, ' ')
  const ar = (t.match(/[\u0621-\u064A]/g) || []).length
  const en = (t.match(/[A-Za-z]/g) || []).length
  if (!ar && !en) return 'auto'
  return ar / (ar + en) >= 0.3 ? 'rtl' : 'ltr'
}

// Markdown → text that pastes cleanly into Word / WhatsApp. Code and formulas keep their content.
export function toPlainText(md: string): string {
  return md
    .split(/(```[\s\S]*?(?:```|$))/)
    .map((part) => {
      if (part.startsWith('```')) return part.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '')
      return part.split('\n')
        .filter((l) => !/^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/.test(l))
        .map((l) => (/^\s*\|.*\|\s*$/.test(l) ? tableCells(l).join('\t') : l))
        .join('\n')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .replace(/^\s*>\s?/gm, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
        .replace(/\\boxed\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1')
        .replace(/\${1,2}([^$]+)\${1,2}/g, '$1')
    })
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
