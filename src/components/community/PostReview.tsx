'use client'
// src/components/community/PostReview.tsx — owner/admins: student posts waiting for a yes or a no.
// The database enforces who may review (review_post); this is only the screen.
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Check, X, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import { createClient, liveTopic } from '@/lib/supabase/client'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { PostMedia, RichLines, roleBadge, timeAgo } from './parts'
import css from './community.module.css'

const FEW = 3          // a long list would push the feed off the screen

export function PostReview({ course, onImage, onDone }: { course: string | null; onImage: (url: string) => void; onDone: () => void }) {
  const [posts, setPosts] = useState<any[]>([])
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [refusing, setRefusing] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [all, setAll] = useState(false)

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
    <div id="review" className={css.review} style={{ display:'flex', alignItems:'center', gap:12, flexWrap:'wrap', fontSize:14, color:'var(--t2)' }}>
      Could not load the posts waiting for approval.
      <Button variant="subtle" size="sm" onClick={load}>Try again</Button>
    </div>
  )
  if (posts.length === 0) return null
  const shown = all ? posts : posts.slice(0, FEW)

  return (
    <section id="review" aria-label="Posts waiting for approval" className={css.review}>
      <h2><ShieldCheck size={18} style={{ color:'#f59e0b' }} /> Waiting for approval · {posts.length}</h2>
      <p>Only the owner and admins see this. Nobody else can read these posts yet.</p>
      {shown.map(p => (
        <article key={p.id}>
          <div className={css.author}>
            <Avatar name={p.profiles?.full_name} url={p.profiles?.avatar_url} size={40} />
            <div>
              <Link href={`/profile/${p.user_id}`} className={css.name}><bdi>{p.profiles?.full_name || 'User'}</bdi></Link>
              <div className={css.when}>
                {roleBadge(p.profiles?.role)?.label} · {timeAgo(p.updated_at || p.created_at)} · {p.course_tag || 'General'}{p.published_at && ' · edited after it was approved'}
              </div>
            </div>
          </div>
          {p.content && <div className={css.words}><RichLines text={p.content} /></div>}
          <PostMedia post={p} onImage={onImage} />
          {refusing === p.id ? (
            <form onSubmit={e => { e.preventDefault(); decide(p, false) }} className={css.row}>
              <input autoFocus dir="auto" className="input" value={reason} onChange={e => setReason(e.target.value)} maxLength={300}
                aria-label="Reason" placeholder="Reason for the author (optional)" />
              <Button type="submit" size="sm" variant="danger" loading={busy === p.id}>Don’t approve</Button>
              <Button type="button" size="sm" variant="subtle" onClick={() => { setRefusing(null); setReason('') }}>Cancel</Button>
            </form>
          ) : (
            <div className={css.row} style={{ gap:12 }}>
              <Button size="sm" variant="subtle" className={css.approve} icon={<Check size={16} />} loading={busy === p.id} disabled={!!busy} onClick={() => decide(p, true)}>Approve</Button>
              <Button size="sm" variant="subtle" icon={<X size={16} />} disabled={!!busy} onClick={() => { setRefusing(p.id); setReason('') }}>Don’t approve</Button>
            </div>
          )}
        </article>
      ))}
      {posts.length > shown.length && (
        <Button variant="subtle" size="sm" fullWidth style={{ marginTop:12 }} onClick={() => setAll(true)}>Show all {posts.length}</Button>
      )}
    </section>
  )
}
