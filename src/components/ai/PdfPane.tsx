'use client'
// src/components/ai/PdfPane.tsx
// ───────────────────────────────────────────────────────────
// The course's PDFs beside the tutor, so a student can read the page while asking about it.
// Uses the browser's own PDF viewer in an <iframe> (#page=N jumps to the cited page).
// Phones can't show a PDF inside a page, so there each file opens in a new tab instead.
// ───────────────────────────────────────────────────────────
import { ArrowLeft, ExternalLink, FileText, X } from 'lucide-react'

export interface PdfDoc { title: string; url: string }
export interface OpenPdf extends PdfDoc { page: number | null }

export const isPdfUrl = (u?: string | null): u is string => !!u && /^https:\/\//i.test(u) && /\.pdf(?:$|[?#])/i.test(u)
export const pdfHref = (d: { url: string; page?: number | null }) => `${d.url}${d.page ? `#page=${d.page}` : ''}`

interface Props {
  docs: PdfDoc[]
  current: OpenPdf | null
  canEmbed: boolean
  onPick: (d: OpenPdf | null) => void
  onClose: () => void
}

const iconBtn: React.CSSProperties = { width: 32, height: 32, borderRadius: 8, flexShrink: 0, background: 'var(--s3)', border: 'none', color: 'var(--t2)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }

export function PdfPane({ docs, current, canEmbed, onPick, onClose }: Props) {
  const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '11px 12px', borderRadius: 10, background: 'var(--s3)', border: '1px solid var(--br)', color: 'var(--t2)', cursor: 'pointer', fontFamily: 'var(--font)', fontSize: 13, textAlign: 'start', textDecoration: 'none' }
  const show = canEmbed ? current : null

  return (
    <section aria-label="Course PDF" style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--s1)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid var(--br)', flexShrink: 0, background: 'var(--s2)' }}>
        {show && docs.length > 1 && (
          <button onClick={() => onPick(null)} title="All files" aria-label="All files" style={iconBtn}><ArrowLeft size={14} /></button>
        )}
        <FileText size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <span dir="auto" title={show?.title} style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: 'var(--t)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {show ? show.title : 'ملفات المادة'}
        </span>
        {show && <a href={pdfHref(show)} target="_blank" rel="noopener noreferrer" title="Open in a new tab" aria-label="Open in a new tab" style={iconBtn}><ExternalLink size={14} /></a>}
        <button onClick={onClose} title="Close PDF" aria-label="Close PDF" style={iconBtn}><X size={14} /></button>
      </div>

      {show ? (
        // key → a new page/file remounts the viewer; changing only the #hash is ignored by some viewers.
        <iframe key={pdfHref(show)} src={`${show.url}#${show.page ? `page=${show.page}&` : ''}navpanes=0`} title={show.title} style={{ flex: 1, width: '100%', minHeight: 0, border: 'none', background: 'var(--s1)' }} />
      ) : (
        <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 7 }}>
          {!canEmbed && <p dir="auto" style={{ fontSize: 12, color: 'var(--t3)', lineHeight: 1.6, margin: '0 0 4px' }}>الملف هيفتح في تاب جديد، والشات هيفضل مفتوح هنا.</p>}
          {docs.map((d) => canEmbed
            ? <button key={d.url} onClick={() => onPick({ ...d, page: null })} style={row}><FileText size={14} style={{ flexShrink: 0 }} /><span dir="auto" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{d.title}</span></button>
            : <a key={d.url} href={d.url} target="_blank" rel="noopener noreferrer" style={row}><FileText size={14} style={{ flexShrink: 0 }} /><span dir="auto" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{d.title}</span></a>)}
        </div>
      )}
    </section>
  )
}
