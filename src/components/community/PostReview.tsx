'use client'
// src/components/community/PostReview.tsx — owner/admins: student posts waiting for a yes or a no.
// The database enforces who may review (review_post); this is only the screen.
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Check, X, Loader2, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import { createClient, liveTopic } from '@/lib/supabase/client'
import { Linkify, PostAvatar, PostMedia, roleBadge, timeAgo } from './parts'

export function PostReview({ course, onImage, onDone }: { course: string | null; onImage: (url: string) => void; onDone: () => void }) {
  const [posts, setPosts] = useState<any[]>([])
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [refusing, setRefusing] = useState<string | null>(null)
  const [reason, setReason] = useState('')

  const load = useCallback(async () => {
    let q = createClient().from('posts')
      .select('*, profiles:user_id (full_name, avatar_url, role)')
      .eq('status', 'pending').order('created_at', { ascending: true }).limit(50)
    if (course) q = q.eq('course_tag', course)
    const { data, error } = await q
    setFailed(!!error)
    if (data) setPosts(data)
  }, [course])

  useEffect(() => {
    load()
    const supabase = createClient()
    const channel = supabase.channel(liveTopic('post-review'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, load)
      .subscribe()
    const back = () => { if (document.visibilityState === 'visible') void load() }
    const show = async (e: Event) => {
      if ((e as CustomEvent).detail !== 'review') return
      await load()
      setTimeout(() => document.getElementById('review')?.scrollIntoView({ behavior: 'smooth' }), 50)
    }
    document.addEventListener('visibilitychange', back); window.addEventListener('online', back); window.addEventListener('aiu-open-post', show)
    return () => {
      supabase.removeChannel(channel)
      document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back); window.removeEventListener('aiu-open-post', show)
    }
  }, [load])

  const decide = async (post: any, approve: boolean) => {
    setBusy(post.id)
    const { data, error } = await createClient().rpc('review_post', {
      p_post: post.id, p_approve: approve, p_seen: post.content, p_note: approve ? null : reason,
    })
    setBusy(null)
    if (error) { toast.error('Could not save your decision. Please try again.'); return }
    if (data === 'published') toast.success('Approved. Everyone can see it now.')
    else if (data === 'rejected') toast.success('Not approved. The author was told.')
    else if (data === 'changed') toast('The author has just changed this post. Read the new version first.')
    else if (data === 'gone') toast('The author deleted this post.')
    else toast('Another admin already reviewed this post.')
    if (data !== 'changed') { setRefusing(null); setReason('') }
    load(); onDone()
  }

  if (failed && posts.length === 0) return (
    <div id="review" style={{ ...box, display:'flex', alignItems:'center', gap:12, flexWrap:'wrap', fontSize:13.5, color:'var(--t2)' }}>
      Could not load the posts waiting for approval.
      <button onClick={load} style={btn('var(--s3)', 'var(--t)')}>Try again</button>
    </div>
  )
  if (posts.length === 0) return null

  return (
    <section id="review" aria-label="Posts waiting for approval" style={box}>
      <h2 style={{ display:'flex', alignItems:'center', gap:8, fontSize:15, fontWeight:800, color:'var(--t)', marginBottom:4 }}>
        <ShieldCheck size={17} style={{ color:'#f59e0b' }} /> Waiting for approval · {posts.length}
      </h2>
      <p style={{ fontSize:12.5, color:'var(--t3)', marginBottom:14 }}>Only the owner and admins see this. Nobody else can read these posts yet.</p>
      <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
        {posts.map(p => {
          const badge = roleBadge(p.profiles?.role)
          return (
            <article key={p.id} style={{ background:'var(--s1)', border:'1px solid var(--br)', borderRadius:14, padding:16 }}>
              <div style={{ display:'flex', gap:11, marginBottom:10 }}>
                <PostAvatar name={p.profiles?.full_name} url={p.profiles?.avatar_url} size={36} />
                <div style={{ minWidth:0 }}>
                  <Link href={`/profile/${p.user_id}`} style={{ fontWeight:700, fontSize:14, color:'var(--t)', textDecoration:'none' }}>{p.profiles?.full_name || 'User'}</Link>
                  <div style={{ fontSize:12, color:'var(--t3)' }}>
                    {badge?.label} · {timeAgo(p.updated_at || p.created_at)} · {p.course_tag || 'General'}{p.published_at && ' · edited after it was approved'}
                  </div>
                </div>
              </div>
              {p.content && <p dir="auto" style={{ fontSize:14.5, color:'var(--t)', lineHeight:1.6, marginBottom:12, whiteSpace:'pre-wrap', overflowWrap:'anywhere' }}><Linkify text={p.content} /></p>}
              <PostMedia post={p} onImage={onImage} />
              {refusing === p.id ? (
                <form onSubmit={e => { e.preventDefault(); decide(p, false) }} style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                  <input autoFocus dir="auto" value={reason} onChange={e => setReason(e.target.value)} maxLength={300}
                    aria-label="Reason" placeholder="Reason for the author (optional)"
                    style={{ flex:'1 1 200px', minWidth:0, background:'var(--s3)', border:'1px solid var(--br)', borderRadius:10, padding:'9px 12px', color:'var(--t)', fontSize:13.5, fontFamily:'var(--font)', outline:'none' }} />
                  <button type="submit" disabled={busy === p.id} style={btn('#ef4444', 'white')}>{busy === p.id && <Loader2 size={14} className="animate-spin" />} Don’t approve</button>
                  <button type="button" onClick={() => { setRefusing(null); setReason('') }} style={btn('var(--s3)', 'var(--t2)')}>Cancel</button>
                </form>
              ) : (
                <div style={{ display:'flex', gap:8 }}>
                  <button disabled={!!busy} onClick={() => decide(p, true)} style={btn('#10b981', 'white')}>
                    {busy === p.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={15} />} Approve
                  </button>
                  <button disabled={!!busy} onClick={() => { setRefusing(p.id); setReason('') }} style={btn('var(--s3)', 'var(--t)')}><X size={15} /> Reject</button>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}

const box: React.CSSProperties = {
  background:'var(--s2)', border:'1px solid rgba(245,158,11,0.45)', borderRadius:16, padding:18, marginBottom:28, scrollMarginTop:80,
}
const btn = (bg: string, color: string): React.CSSProperties => ({
  display:'inline-flex', alignItems:'center', gap:6, padding:'8px 16px', borderRadius:10, background:bg, color,
  border:'1px solid var(--br)', fontSize:13, fontWeight:700, cursor:'pointer', fontFamily:'var(--font)',
})
