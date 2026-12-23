// src/app/p/[id]/page.tsx — a community post as somebody outside the site sees it (the Share button's link).
// Readable without an account. shared_post() decides what may be shown: approved posts only, a student's first
// name only, no comments and no file links.
import { cache } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { createClient } from '@supabase/supabase-js'
import { FileText, Heart, MessageCircle } from 'lucide-react'
import { Linkify, PostAvatar, PostVideo, roleBadge, youtubeId } from '@/components/community/parts'

export const dynamic = 'force-dynamic'

interface SharedPost {
  id: string; content: string; image_url: string | null; video_url: string | null; files: string[]
  course: string | null; published_at: string; author: string; role: string; likes: number; comments: number
}

// undefined = could not ask; null = there is no such post (deleted, or not approved)
const getPost = cache(async (id: string): Promise<SharedPost | null | undefined> => {
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return null
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
    global: { fetch: (url, init) => fetch(url, { ...init, cache: 'no-store' }) },   // a deleted post disappears at once
  })
  const { data, error } = await supabase.rpc('shared_post', { p_id: id })
  return error ? undefined : data
})

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const post = await getPost(params.id)
  const words = post?.content.replace(/\s+/g, ' ').trim()
  const title = post ? `${post.author} on AIU Vanguard` : 'AIU Vanguard'
  const description = words ? (words.length > 180 ? words.slice(0, 180) + '…' : words) : 'Open the post on AIU Vanguard.'
  const video = youtubeId(post?.video_url)
  const image = post?.image_url || (video ? `https://i.ytimg.com/vi/${video}/hqdefault.jpg` : null)
  return {
    metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://aiu-hub.vercel.app'),
    title: { absolute: title }, description,
    robots: { index: false, follow: false },   // for people who get the link, not for search engines
    openGraph: { type: 'article', siteName: 'AIU Vanguard', title, description, images: [image || '/icon-512.png'] },
    twitter: { card: image ? 'summary_large_image' : 'summary', title, description, images: [image || '/icon-512.png'] },
  }
}

export default async function SharedPostPage({ params }: { params: { id: string } }) {
  const post = await getPost(params.id)
  const badge = roleBadge(post?.role)
  const inside = `/community${post?.course ? `/${post.course}` : ''}${post ? `?post=${post.id}` : ''}`

  return (
    <main style={{ minHeight:'100dvh', maxWidth:620, margin:'0 auto', padding:'28px 18px 60px', display:'flex', flexDirection:'column', gap:20 }}>
      <Link href="/" style={{ fontFamily:'var(--font-display)', fontSize:19, fontWeight:800, color:'var(--t)', textDecoration:'none', letterSpacing:'-0.02em' }}>
        AIU <span style={{ color:'var(--accent)' }}>Vanguard</span>
      </Link>

      {!post ? (
        <div style={{ textAlign:'center', padding:'70px 20px', color:'var(--t2)' }}>
          <h1 style={{ fontSize:20, fontWeight:800, color:'var(--t)', marginBottom:8 }}>
            {post === null ? 'This post is not available' : 'Could not load this post'}
          </h1>
          <p style={{ fontSize:14.5, lineHeight:1.6 }}>
            {post === null ? 'It was deleted, or it is not public.' : 'Check your connection and reload the page.'}
          </p>
        </div>
      ) : (
        <>
          <article style={{ background:'var(--s2)', border:'1px solid var(--br)', borderRadius:18, padding:20 }}>
            <header style={{ display:'flex', gap:12, alignItems:'center', marginBottom:14 }}>
              <PostAvatar name={post.author} />
              <div style={{ minWidth:0 }}>
                <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
                  <h1 style={{ fontSize:15.5, fontWeight:700, color:'var(--t)', letterSpacing:0 }}>{post.author}</h1>
                  {badge && <span style={{ fontSize:11, fontWeight:700, color:badge.color }}>{badge.label}</span>}
                </div>
                <div style={{ fontSize:12.5, color:'var(--t3)', marginTop:2 }}>
                  {new Date(post.published_at).toLocaleDateString('en-EG', { day:'numeric', month:'long', year:'numeric', timeZone:'Africa/Cairo' })}
                  {post.course && ` · ${post.course}`}
                </div>
              </div>
            </header>
            {post.content && (
              <p dir="auto" style={{ fontSize:16, color:'var(--t)', lineHeight:1.7, marginBottom:14, whiteSpace:'pre-wrap', overflowWrap:'anywhere' }}><Linkify text={post.content} /></p>
            )}
            {post.image_url && (
              <img src={post.image_url} alt={`Shared by ${post.author}`} style={{ width:'100%', maxHeight:560, objectFit:'contain', borderRadius:14, border:'1px solid var(--br)', background:'var(--s1)', marginBottom:14 }} />
            )}
            {post.video_url && <PostVideo url={post.video_url} />}
            {post.files.map((name, i) => (
              <div key={i} style={{ display:'flex', alignItems:'center', gap:10, padding:'12px 14px', marginBottom:10, borderRadius:12, background:'var(--s3)', border:'1px solid var(--br)', color:'var(--t2)', fontSize:13.5 }}>
                <FileText size={18} style={{ color:'var(--accent)', flexShrink:0 }} />
                <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', flex:1, minWidth:0 }}>{name}</span>
                <span style={{ fontSize:12, color:'var(--t3)', flexShrink:0 }}>Sign in to open</span>
              </div>
            ))}
            <footer style={{ display:'flex', gap:22, paddingTop:12, borderTop:'1px solid var(--br)', color:'var(--t3)', fontSize:14 }}>
              <span style={{ display:'flex', gap:6, alignItems:'center' }} aria-label={`${post.likes} likes`}><Heart size={16} /> {post.likes}</span>
              <span style={{ display:'flex', gap:6, alignItems:'center' }} aria-label={`${post.comments} comments`}><MessageCircle size={16} /> {post.comments}</span>
            </footer>
          </article>

          {/* A plain link, not <Link>: the site checks the sign-in on the way and comes back to this post. */}
          <a href={inside} style={{ display:'block', textAlign:'center', padding:'14px 20px', borderRadius:13, background:'linear-gradient(135deg, var(--accent), var(--accent-2))', color:'white', fontSize:15, fontWeight:700, textDecoration:'none' }}>
            Like, comment and see more
          </a>
          <p style={{ textAlign:'center', fontSize:13, color:'var(--t3)', lineHeight:1.6, marginTop:-6 }}>
            The study site of AIU computer science students. Sign in or create an account to join in.
          </p>
        </>
      )}
    </main>
  )
}
