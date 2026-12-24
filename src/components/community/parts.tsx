// src/components/community/parts.tsx — the pieces of a post that the feed, the review list and the shared page
// use. Not marked 'use client' on purpose: the shared page (/p/<id>) renders them on the server.
import { Fragment } from 'react'
import { FileText } from 'lucide-react'

// Relative "time ago" — feels alive, like any social feed (falls back to a date after a week).
export function timeAgo(iso: string): string {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'now'
  const m = Math.floor(s / 60); if (m < 60) return `${m}m`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h`
  const d = Math.floor(h / 24); if (d < 7) return `${d}d`
  const thisYear = new Date(iso).getFullYear() === new Date().getFullYear()
  return new Date(iso).toLocaleDateString('en-EG', { month: 'short', day: 'numeric', year: thisYear ? undefined : 'numeric' })
}
/** The exact moment, for the tooltip over a short time. */
export const fullTime = (iso: string) => new Date(iso).toLocaleString('en-EG', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Africa/Cairo' })

// Text with links that can be pressed. The full stop, comma or bracket after a link is not part of it.
// Everything else stays plain text for React to escape.
export function Linkify({ text, color = 'var(--accent-text)' }: { text: string; color?: string }) {
  return <>{text.split(/((?:https?:\/\/|www\.)[^\s<>"]+)/gi).map((part, i) => {
    if (i % 2 === 0) return part
    let end = part.match(/[.,;:!?،؛؟۔\]}»”’'"*]+$/)?.[0] ?? ''
    let link = part.slice(0, part.length - end.length)
    if (link.endsWith(')') && !link.includes('(')) { link = link.slice(0, -1); end = ')' + end }
    const href = /^www\./i.test(link) ? `https://${link}` : link
    const label = link.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
    return <Fragment key={i}>
      <a href={href} title={href} target="_blank" rel="noopener noreferrer" dir="ltr"
        style={{ color, wordBreak: 'break-all', textDecoration: 'underline', textDecorationThickness: 1, textUnderlineOffset: 3, unicodeBidi: 'isolate' }}>
        {label.length > 54 ? label.slice(0, 52) + '…' : label}</a>{end}
    </Fragment>
  })}</>
}

/** Which way a line runs: a line with one English word in it is still an Arabic line. */
const lineDir = (line: string) => {
  const t = line.replace(/https?:\/\/\S+/g, '')
  const ar = (t.match(/[\u0600-\u06ff]/g) || []).length, la = (t.match(/[a-z]/gi) || []).length
  return ar && ar * 2 >= la ? 'rtl' : 'ltr'
}
/** The words of a post, comment or message: every line runs in its own direction. */
export function RichLines({ text, color }: { text: string; color?: string }) {
  return <>{text.split('\n').map((line, i) => (
    <span key={i} dir={lineDir(line)} style={{ display: 'block', minHeight: '1.5em', textAlign: 'start' }}><Linkify text={line} color={color} /></span>
  ))}</>
}

// Friendly label + color for a user's role
export function roleBadge(role?: string | null): { label: string; color: string } | null {
  switch (role) {
    case 'owner':  return { label: 'Owner', color: '#f59e0b' }
    case 'admin':  return { label: 'Admin', color: '#818cf8' }
    case 'doctor': return { label: 'Doctor', color: '#10b981' }
    case 'master': return { label: 'Master', color: '#a78bfa' }
    case 'guider': return { label: 'Guider', color: '#06b6d4' }
    case 'student':return { label: 'Student', color: 'var(--t3)' }
    default: return null
  }
}

/** The id of a YouTube video in any of its usual link shapes, or null. */
export const youtubeId = (url?: string | null) =>
  url?.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/live\/|\/embed\/)([\w-]{11})/)?.[1] ?? null

export function PostVideo({ url }: { url: string }) {
  const id = youtubeId(url)
  return id ? (
    <div style={{ position:'relative', paddingBottom:'56.25%', height:0, marginBottom:14, borderRadius:14, overflow:'hidden', border:'1px solid var(--br)' }}>
      <iframe
        src={`https://www.youtube.com/embed/${id}`}
        title="video"
        loading="lazy"
        allowFullScreen
        style={{ position:'absolute', top:0, left:0, width:'100%', height:'100%', border:'none' }}
      />
    </div>
  ) : (
    <a href={url} target="_blank" rel="noopener noreferrer" style={{ display:'inline-block', marginBottom:14, color:'var(--accent-text)', fontSize:13.5 }}>
      Watch video
    </a>
  )
}

/** Picture, PDFs and video of one post. */
export function PostMedia({ post, onImage }: { post: any; onImage?: (url: string) => void }) {
  const files: { name: string; url: string }[] =
    Array.isArray(post.file_urls) && post.file_urls.length
      ? post.file_urls
      : post.file_url ? [{ name: 'PDF attachment', url: post.file_url }] : []
  return (
    <>
      {/* contain (never crop away a slide/proof) + tap to view full size */}
      {post.image_url && (
        <button type="button" className="post-photo" data-flat onClick={() => onImage?.(post.image_url)}>
          <img src={post.image_url} alt={`Picture posted by ${post.profiles?.full_name || 'a user'}. Open it full size.`} loading="lazy" decoding="async" />
        </button>
      )}
      {files.filter(f => /^https:\/\//.test(f.url)).map((f, i) => (
        <a key={i} href={f.url} target="_blank" rel="noopener noreferrer" className="post-file">
          <FileText size={20} />
          <span dir="auto">{String(f.name)}</span>
          <small>PDF</small>
        </a>
      ))}
      {post.video_url && <PostVideo url={post.video_url} />}
    </>
  )
}
