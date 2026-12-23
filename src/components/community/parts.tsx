// src/components/community/parts.tsx — the pieces of a post that the feed, the review list and the shared page
// use. Not marked 'use client' on purpose: the shared page (/p/<id>) renders them on the server.
import { FileText } from 'lucide-react'

// Relative "time ago" — feels alive, like any social feed (falls back to a date after a week).
export function timeAgo(iso: string): string {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'now'
  const m = Math.floor(s / 60); if (m < 60) return `${m}m`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h`
  const d = Math.floor(h / 24); if (d < 7) return `${d}d`
  return new Date(iso).toLocaleDateString('en-EG', { month: 'short', day: 'numeric' })
}

// Render post text with clickable links; all non-URL text stays React-escaped (XSS-safe).
export function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g)
  return <>{parts.map((p, i) => /^https?:\/\//.test(p)
    ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', wordBreak: 'break-all' }}>{p}</a>
    : p)}</>
}

// Friendly label + color for a user's role
export function roleBadge(role?: string | null): { label: string; color: string } | null {
  switch (role) {
    case 'owner':  return { label: 'Owner', color: '#f59e0b' }
    case 'admin':  return { label: 'Admin', color: '#6366f1' }
    case 'doctor': return { label: 'Doctor', color: '#10b981' }
    case 'master': return { label: 'Master', color: '#8b5cf6' }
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
        allowFullScreen
        style={{ position:'absolute', top:0, left:0, width:'100%', height:'100%', border:'none' }}
      />
    </div>
  ) : (
    <a href={url} target="_blank" rel="noopener noreferrer" style={{ display:'inline-block', marginBottom:14, color:'var(--accent)', fontSize:13.5 }}>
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
        <img
          src={post.image_url}
          alt={`Image posted by ${post.profiles?.full_name || 'a user'}`}
          onClick={() => onImage?.(post.image_url)}
          style={{
            width:'100%', borderRadius:14, marginBottom:14,
            border:'1px solid var(--br)', maxHeight:480, objectFit:'contain',
            background:'var(--s1)', cursor: onImage ? 'zoom-in' : undefined,
          }}
        />
      )}
      {files.filter(f => /^https:\/\//.test(f.url)).map((f, i) => (
        <a
          key={i}
          href={f.url}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display:'flex', alignItems:'center', gap:10, marginBottom:10,
            padding:'12px 14px', borderRadius:12, background:'var(--s3)',
            border:'1px solid var(--br)', textDecoration:'none', color:'var(--t)',
          }}
        >
          <FileText size={20} style={{ color:'var(--accent)', flexShrink:0 }} />
          <span style={{ fontSize:13.5, fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{String(f.name)}</span>
        </a>
      ))}
      {post.video_url && <PostVideo url={post.video_url} />}
    </>
  )
}

export function PostAvatar({ name, url, size = 44 }: { name?: string | null; url?: string | null; size?: number }) {
  return (
    <div style={{
      width:size, height:size, borderRadius:'50%', overflow:'hidden',
      background:'linear-gradient(135deg, var(--accent), var(--accent-2))',
      display:'flex', alignItems:'center', justifyContent:'center',
      fontWeight:700, fontSize:Math.round(size * 0.36), color:'white', flexShrink:0,
    }}>
      {url
        ? <img src={url} alt="" style={{ width:'100%', height:'100%', objectFit:'cover' }} />
        : (name || 'U')[0].toUpperCase()}
    </div>
  )
}
