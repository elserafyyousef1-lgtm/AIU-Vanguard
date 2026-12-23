// src/lib/ai/ppt.ts
// ───────────────────────────────────────────────────────────
// Text extractor for the OLD binary PowerPoint format (.ppt / .pps, PowerPoint 97-2003).
//
// The file is an OLE container (opened with `cfb`). Its "PowerPoint Document" stream is a tree of
// records: u16 version+instance, u16 type, u32 length, then the body. PowerPoint appends every save to
// the end of the file, so old copies of slides stay inside it. To read only what the presentation shows
// now, and in slide order, follow the file's own index:
//   "Current User" → last edit → table of record positions → document → list of slides → each slide.
// If that index is damaged, fall back to reading every piece of text in the stream.
// ───────────────────────────────────────────────────────────
import * as CFB from 'cfb'

const T = {
  document: 0x03e8, slide: 0x03ee, persistAtom: 0x03f3, slideList: 0x0ff0,
  textHeader: 0x0f9f, textChars: 0x0fa0, textBytes: 0x0fa8, outlineRef: 0x0f9e,
  userEdit: 0x0ff5, persistDirectory: 0x1772,
}
const ENCRYPTED = 0xf3d1c4df
const MAX_TOTAL = 3 * 1024 * 1024   // extracted-text cap: the file is untrusted
const MAX_RECORDS = 400_000
const utf16 = new TextDecoder('utf-16le')

interface Rec { type: number; instance: number; container: boolean; start: number; end: number }

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

function recordAt(d: DataView, at: number, limit: number): Rec | null {
  if (at < 0 || at + 8 > limit) return null
  const head = d.getUint16(at, true)
  const end = at + 8 + d.getUint32(at + 4, true)
  if (end > limit) return null
  return { type: d.getUint16(at + 2, true), instance: head >> 4, container: (head & 0xf) === 0xf, start: at + 8, end }
}

function* children(d: DataView, from: number, to: number): Generator<Rec> {
  for (let at = from; ;) {
    const r = recordAt(d, at, to)
    if (!r) return
    yield r
    at = r.end
  }
}

function textOf(b: Uint8Array, r: Rec): string {
  const raw = b.subarray(r.start, r.end)
  let s = ''
  if (r.type === T.textChars) s = utf16.decode(raw.subarray(0, raw.length & ~1))
  else for (let i = 0; i < raw.length; i += 8192) s += String.fromCharCode(...raw.subarray(i, i + 8192))
  return s
    .replace(/[\r\v]/g, '\n').replace(/[\x00-\x08\x0c\x0e-\x1f]/g, '')
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l && l !== '*').join('\n')   // '*' = slide-number placeholder
}

/** Every text inside a record, in file order. `outline` holds texts the slide only points to. */
function collect(b: Uint8Array, d: DataView, from: number, to: number, outline: string[], used: Set<number>, budget: { n: number }, depth = 0): string[] {
  const out: string[] = []
  for (const r of children(d, from, to)) {
    if (--budget.n < 0) break
    if (r.type === T.textChars || r.type === T.textBytes) out.push(textOf(b, r))
    else if (r.type === T.outlineRef && r.end - r.start >= 4) {
      const i = d.getUint32(r.start, true)
      if (outline[i] !== undefined && !used.has(i)) { used.add(i); out.push(outline[i]) }
    } else if (r.container && depth < 24) out.push(...collect(b, d, r.start, r.end, outline, used, budget, depth + 1))
  }
  return out
}

/** Slide texts in presentation order, or null when the file's index cannot be followed. */
function slidesInOrder(b: Uint8Array, d: DataView, lastEdit: number, budget: { n: number }): string[] | null {
  // Where every record lives. The newest edit wins; older edits only fill the gaps.
  const where = new Map<number, number>()
  let documentId = 0
  const visited = new Set<number>()
  for (let at = lastEdit; at > 0 && !visited.has(at) && visited.size < 5000;) {
    visited.add(at)
    const edit = recordAt(d, at, b.length)
    if (!edit || edit.type !== T.userEdit || edit.end - edit.start < 20) return null
    if (!documentId) documentId = d.getUint32(edit.start + 16, true)
    const dir = recordAt(d, d.getUint32(edit.start + 12, true), b.length)
    if (!dir || dir.type !== T.persistDirectory) return null
    for (let p = dir.start; p + 4 <= dir.end;) {
      const head = d.getUint32(p, true); p += 4
      const first = head & 0xfffff
      for (let i = 0; i < head >>> 20 && p + 4 <= dir.end; i++, p += 4) {
        if (!where.has(first + i)) where.set(first + i, d.getUint32(p, true))
      }
    }
    at = d.getUint32(edit.start + 8, true)
  }

  const doc = recordAt(d, where.get(documentId) ?? -1, b.length)
  if (!doc || doc.type !== T.document) return null
  const list = [...children(d, doc.start, doc.end)].find(r => r.type === T.slideList && r.instance === 0)   // 1 = masters, 2 = notes
  if (!list) return null

  const slides: { ref: number; outline: string[] }[] = []
  for (const r of children(d, list.start, list.end)) {
    if (r.type === T.persistAtom && r.end - r.start >= 4) { slides.push({ ref: d.getUint32(r.start, true), outline: [] }); continue }
    const s = slides[slides.length - 1]
    if (!s) continue
    if (r.type === T.textHeader) s.outline.push('')
    else if ((r.type === T.textChars || r.type === T.textBytes) && s.outline.length) s.outline[s.outline.length - 1] += textOf(b, r)
  }

  return slides.map(s => {
    const used = new Set<number>()
    const box = recordAt(d, where.get(s.ref) ?? -1, b.length)
    const own = box?.type === T.slide ? collect(b, d, box.start, box.end, s.outline, used, budget) : []
    return [...s.outline.filter((_, i) => !used.has(i)), ...own].filter(Boolean).join('\n')
  })
}

/** All slide text of a .ppt file, in slide order. '' when it has none. Throws when it is locked. */
export function extractPptText(bytes: Uint8Array): string {
  let file: CFB.CFB$Container
  try { file = CFB.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { type: 'buffer' }) } catch { throw new Error('This PowerPoint file is damaged. Open it in PowerPoint, save it again, then upload the new copy.') }
  const stream = CFB.find(file, 'PowerPoint Document')?.content
  if (!stream) return ''
  const b = Uint8Array.from(stream as ArrayLike<number>)
  const d = view(b)
  const budget = { n: MAX_RECORDS }

  let slides: string[] | null = null
  const cu = CFB.find(file, 'Current User')?.content
  if (cu && cu.length >= 20) {
    const c = view(Uint8Array.from(cu as ArrayLike<number>))
    if (c.getUint32(12, true) === ENCRYPTED) throw new Error('This PowerPoint is locked with a password. Upload a copy without one.')
    try { slides = slidesInOrder(b, d, c.getUint32(16, true), budget) } catch { slides = null }
  }
  if (!slides?.some(Boolean)) {
    const all = collect(b, d, 0, b.length, [], new Set(), budget)
    slides = [...new Set(all)].filter(t => t && !/^Click to edit Master/i.test(t))
  }
  return slides.filter(Boolean).join('\n\n').slice(0, MAX_TOTAL)
}
