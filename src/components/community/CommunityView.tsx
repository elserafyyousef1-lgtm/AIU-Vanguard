'use client'
// src/components/community/CommunityView.tsx
import { useEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SiteNavView } from '@/components/layout/SiteNavView'
import { ScrollProgress } from '@/components/ui/ScrollProgress'
import { createClient, liveTopic } from '@/lib/supabase/client'
import { Heart, MessageCircle, Send, Loader2, Image as ImageIcon, X, MoreHorizontal, Trash2, Pencil, Check, FileText, Video, Hourglass, CircleSlash } from 'lucide-react'
import { COURSES } from '@/lib/data/courses'
import { useAuth } from '@/hooks/useAuth'
import toast from 'react-hot-toast'
import { Linkify, PostAvatar, PostMedia, roleBadge, timeAgo } from './parts'
import { PostReview } from './PostReview'
import { ShareButton } from './ShareButton'

// The University Requirements track (semester 9) is split out so its ~16 courses collapse
// under one toggle instead of flooding the community with tags.
const REQ_SEM_ID = 9

const PAGE = 50
const POST_FIELDS = `
  *,
  profiles:user_id (full_name, avatar_url, role),
  post_likes (user_id),
  comments (id, content, created_at, user_id, reply_to, profiles:user_id (full_name, role, avatar_url), comment_likes (user_id))
`

// The files of a post, as paths inside their storage buckets.
const storedFiles = (post: any): Record<string, string[]> => {
  const out: Record<string, string[]> = { 'post-images': [], 'post-files': [] }
  const urls = [post.image_url, post.file_url, ...(Array.isArray(post.file_urls) ? post.file_urls.map((f: any) => f?.url) : [])]
  for (const u of urls) for (const bucket of Object.keys(out)) {
    const path = typeof u === 'string' ? u.split(`/object/public/${bucket}/`)[1] : undefined
    if (path) { try { out[bucket].push(decodeURIComponent(path)) } catch { /* not one of ours */ } }
  }
  return out
}

export function CommunityView({ courseFilter }: { courseFilter: string | null }) {
  const [posts, setPosts] = useState<any[]>([])
  const [mine, setMine] = useState<any[]>([])                 // my own posts that are waiting or were not approved
  const [limit, setLimit] = useState(PAGE)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [newPost, setNewPost] = useState('')
  const [courseTag, setCourseTag] = useState(courseFilter || '')
  const [posting, setPosting] = useState(false)
  const [user, setUser] = useState<any>(null)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [pdfFiles, setPdfFiles] = useState<File[]>([])
  const [videoUrl, setVideoUrl] = useState('')
  const [showVideoInput, setShowVideoInput] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [commentText, setCommentText] = useState<Record<string, string>>({})
  const [replyTo, setReplyTo] = useState<Record<string, { id: string; name: string } | null>>({})
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({})
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({})
  const [menuOpen, setMenuOpen] = useState<string | null>(null)
  const [editingPost, setEditingPost] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const { role, isStaff, isMaster, myCourses, userId, profile: myProfile, isAdmin, loading: authLoading } = useAuth()
  const router = useRouter()
  // Everybody can post. These people publish straight away; a student's post goes to the admins first.
  // Only a label here: the database decides (can_publish_in / post_guard).
  const postsFreely = (target: string) => isAdmin || (target ? myCourses.includes(target) : (isStaff || isMaster))
  const supabase = createClient()
  const [csCodes, setCsCodes] = useState<string[]>([])
  const [reqCodes, setReqCodes] = useState<string[]>([])
  const [showReqs, setShowReqs] = useState(false)
  const [showCourses, setShowCourses] = useState(false)
  const [loadError, setLoadError] = useState(false)          // failed load vs truly-empty feed
  const [lightbox, setLightbox] = useState<string | null>(null)  // full-size image viewer
  const [confirmDelPost, setConfirmDelPost] = useState<string | null>(null)  // two-step post delete
  const deepLinked = useRef(false)                            // resolve a post link once
  const wanted = useRef<string | null | undefined>(undefined) // the post a link asked for (#post-… or ?post=…)

  // The composer offers only courses this person may post to (same rule as posts_insert_own).
  const canTag = (code: string) => isAdmin || myCourses.includes(code)
  const tagCs = csCodes.filter(canTag)
  const tagReqs = reqCodes.filter(canTag)
  const free = postsFreely(courseFilter || courseTag)
  const ready = !!(newPost.trim() || imageFile || pdfFiles.length || videoUrl.trim()) && !!user

  // Compact tag-button style (shared by the composer). Requirement courses (not in the
  // static COURSES map) fall back to the sky accent used by the requirements track.
  const tagBtn = (active: boolean, slug: string): React.CSSProperties => ({
    padding: '4px 10px', borderRadius: 6, fontSize: 11.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font)',
    background: active ? (slug ? (COURSES[slug]?.colorBg || 'rgba(56,189,248,0.12)') : 'var(--s4)') : 'var(--s3)',
    color: active ? (slug ? (COURSES[slug]?.color || '#38bdf8') : 'var(--t)') : 'var(--t3)',
    border: `1px solid ${active && slug ? ((COURSES[slug]?.color || '#38bdf8') + '44') : 'var(--br)'}`,
  })

  // Current user (local session read — RLS still guards every query) + the REAL course list
  // for the filter chips (was a hardcoded 4-course array from the study-package era).
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null))
    supabase.from('courses').select('code, semester_id').order('semester_id').order('code')
      .then(({ data }) => {
        const rows = (data || []) as { code: string; semester_id: number }[]
        setCsCodes(rows.filter(c => c.semester_id !== REQ_SEM_ID).map(c => c.code))
        setReqCodes(rows.filter(c => c.semester_id === REQ_SEM_ID).map(c => c.code))
      })
  }, [])

  // Load posts
  const loadPosts = useCallback(async () => {
    if (wanted.current === undefined) {
      const id = window.location.hash.match(/^#post-([\da-f-]{36})$/i)?.[1] ?? new URLSearchParams(window.location.search).get('post')
      wanted.current = id && /^[\da-f-]{36}$/i.test(id) ? id : null
    }
    // Per-course community: only this course's posts. General community: only posts with no course tag.
    const here = (q: any) => courseFilter ? q.eq('course_tag', courseFilter) : q.is('course_tag', null)
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session?.user?.id
    const [feed, own] = await Promise.all([
      here(supabase.from('posts').select(POST_FIELDS).eq('status', 'published'))
        .order('published_at', { ascending: false }).limit(limit + 1),
      uid
        ? here(supabase.from('posts').select('*, profiles:user_id (full_name, avatar_url, role)').eq('user_id', uid).neq('status', 'published'))
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
    ])
    if (feed.error) { setLoadError(true); setLoading(false); return }

    const rows: any[] = (feed.data || []).slice(0, limit)
    // A link can point at a post older than the ones on screen: fetch that one too.
    if (wanted.current && !rows.some(r => r.id === wanted.current) && !(own.data || []).some((r: any) => r.id === wanted.current)) {
      const { data: one } = await here(supabase.from('posts').select(POST_FIELDS).eq('status', 'published').eq('id', wanted.current)).maybeSingle()
      if (one) rows.push(one)
    }
    setLoadError(false)
    setHasMore((feed.data || []).length > limit)
    setPosts(rows)
    if (!own.error) setMine(own.data || [])
    setLoading(false)
  }, [courseFilter, limit])

  useEffect(() => { loadPosts() }, [loadPosts])
  // Reset the two-step delete confirmation whenever the post menu closes.
  useEffect(() => { if (!menuOpen) setConfirmDelPost(null) }, [menuOpen])
  // Escape closes the image lightbox (backdrop click also closes).
  useEffect(() => {
    if (!lightbox) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setLightbox(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox])

  // Post link: scroll to the post and highlight it ONCE per mount. Guarded by a ref so realtime
  // refreshes (any like/comment) can't keep yanking the reader back to it.
  useEffect(() => {
    if (loading || deepLinked.current || !wanted.current) return
    const el = document.getElementById(`post-${wanted.current}`)
    if (!el) return
    deepLinked.current = true
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.style.transition = 'box-shadow 0.3s'
    el.style.boxShadow = '0 0 0 2px var(--accent)'
    history.replaceState(null, '', window.location.pathname)  // don't re-jump on a later refresh
    setTimeout(() => { el.style.boxShadow = '' }, 2000)
  }, [loading, posts, mine])

  // Realtime subscription
  useEffect(() => {
    const channel = supabase
      .channel(liveTopic('community'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, loadPosts)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'post_likes' }, loadPosts)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comments' }, loadPosts)
      .subscribe()
    return () => { channel.unsubscribe() }
  }, [loadPosts])

  // A phone that slept missed the live events: catch up. And a notification can ask for a post while this page is open.
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') void loadPosts() }
    const show = (e: Event) => {
      const id = (e as CustomEvent).detail
      if (id === 'review') return                             // the review list listens for itself
      wanted.current = id; deepLinked.current = false
      void loadPosts()
    }
    document.addEventListener('visibilitychange', back); window.addEventListener('online', back); window.addEventListener('aiu-open-post', show)
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back); window.removeEventListener('aiu-open-post', show) }
  }, [loadPosts])

  // Handle picking an image (with basic validation)
  const handleImagePick = (file: File | null) => {
    setImagePreview(prev => { if (prev) URL.revokeObjectURL(prev); return null })  // don't leak blobs
    if (!file) { setImageFile(null); return }
    if (!file.type.startsWith('image/')) {
      toast.error('Please choose an image file.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be under 5 MB.')
      return
    }
    setImageFile(file)
    setImagePreview(URL.createObjectURL(file))
  }

  const handlePdfPick = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const picked: File[] = []
    for (const file of Array.from(files)) {
      if (file.type !== 'application/pdf') {
        toast.error(`"${file.name}" is not a PDF.`)
        continue
      }
      if (file.size > 15 * 1024 * 1024) {
        toast.error(`"${file.name}" is over 15 MB.`)
        continue
      }
      picked.push(file)
    }
    if (picked.length) setPdfFiles(prev => [...prev, ...picked])
  }

  const removePdf = (index: number) => {
    setPdfFiles(prev => prev.filter((_, i) => i !== index))
  }

  // Validate + normalize a YouTube link. Returns null if invalid.
  const normalizeVideoUrl = (raw: string): string | null => {
    const url = raw.trim()
    if (!url) return null
    const ok = /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\/.+/i.test(url)
    if (!ok) return null
    return url.startsWith('http') ? url : `https://${url}`
  }

  const submitPost = async () => {
    const hasContent = newPost.trim() || imageFile || pdfFiles.length > 0 || videoUrl.trim()
    if (!hasContent) return
    if (!user) { toast.error('Please login to post'); return }

    // Validate video link early (before any upload)
    let finalVideoUrl: string | null = null
    if (videoUrl.trim()) {
      finalVideoUrl = normalizeVideoUrl(videoUrl)
      if (!finalVideoUrl) {
        toast.error('Please enter a valid YouTube link.')
        return
      }
    }

    setPosting(true)
    const uploaded: Record<string, string[]> = { 'post-images': [], 'post-files': [] }
    const upload = async (bucket: string, file: File, name: string, contentType: string) => {
      const path = `${user.id}/${crypto.randomUUID()}${name}`
      const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType })
      if (error) throw new Error(/row-level security|unauthorized/i.test(error.message)
        ? 'You have uploaded a lot today. Please try again tomorrow.'
        : 'Could not upload the file. Check your connection and try again.')
      uploaded[bucket].push(path)
      return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
    }
    try {
      setUploading(!!imageFile || pdfFiles.length > 0)
      let imageUrl: string | null = null
      const fileItems: { name: string; url: string }[] = []
      if (imageFile) {
        const ext = (imageFile.type.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '')
        imageUrl = await upload('post-images', imageFile, `.${ext}`, imageFile.type)
      }
      for (const pdf of pdfFiles) {
        const safeName = pdf.name.replace(/[^a-zA-Z0-9.-]/g, '-').slice(-80)
        fileItems.push({ name: pdf.name.slice(-200), url: await upload('post-files', pdf, `-${safeName}`, 'application/pdf') })
      }
      setUploading(false)

      const { data: saved, error } = await supabase.from('posts').insert({
        user_id: user.id,
        content: newPost.trim(),
        course_tag: courseFilter || courseTag || null,
        image_url: imageUrl,
        file_urls: fileItems,
        video_url: finalVideoUrl,
      }).select('status').single()
      // P0001 = a sentence written for people (post_guard). Anything else is technical.
      if (error) throw new Error(error.code === 'P0001' ? error.message : 'Could not post. Please try again.')

      setNewPost('')
      setCourseTag(courseFilter || '')
      handleImagePick(null)
      setPdfFiles([])
      setVideoUrl('')
      setShowVideoInput(false)
      if (saved?.status === 'pending') toast.success('Sent to the admins. We will tell you when it is approved.', { duration: 6000 })
      else toast.success('Posted!')
      loadPosts()
    } catch (err: any) {
      // Nothing was posted, so do not leave its files behind.
      for (const [bucket, paths] of Object.entries(uploaded)) if (paths.length) void supabase.storage.from(bucket).remove(paths)
      toast.error(err.message || 'Could not post. Please try again.')
    } finally {
      setPosting(false)
      setUploading(false)
    }
  }

  const toggleLike = async (postId: string, liked: boolean) => {
    if (!user) { toast.error('Please login'); return }
    const { error } = liked
      ? await supabase.from('post_likes').delete().match({ post_id: postId, user_id: user.id })
      : await supabase.from('post_likes').insert({ post_id: postId, user_id: user.id })
    if (error && error.code !== '23505') toast.error('Could not save your like. Please try again.')   // 23505 = tapped twice: it is saved
    loadPosts()
  }

  const submitComment = async (postId: string) => {
    const text = (commentText[postId] || '').trim()
    if (!text) return
    if (!user) { toast.error('Please login to comment'); return }
    const { error } = await supabase.from('comments').insert({
      post_id: postId,
      user_id: user.id,
      content: text,
      reply_to: replyTo[postId]?.id || null,
    })
    if (error) { toast.error('Could not post comment.'); return }
    const parentId = replyTo[postId]?.id
    if (parentId) setExpandedReplies(s => ({ ...s, [parentId]: true }))
    setCommentText(c => ({ ...c, [postId]: '' }))
    setReplyTo(r => ({ ...r, [postId]: null }))
    loadPosts()
  }

  const deletePost = async (post: any) => {
    setMenuOpen(null)
    const { error } = await supabase.from('posts').delete().eq('id', post.id)
    if (error) { toast.error('Could not delete the post.'); return }
    for (const [bucket, paths] of Object.entries(storedFiles(post))) if (paths.length) void supabase.storage.from(bucket).remove(paths)
    toast.success('Post deleted.')
    loadPosts()
  }

  const startEdit = (postId: string, current: string) => {
    setMenuOpen(null)
    setEditingPost(postId)
    setEditText(current)
  }

  const saveEdit = async (postId: string) => {
    const { data, error } = await supabase
      .from('posts')
      .update({ content: editText.trim() })
      .eq('id', postId)
      .select('status').single()
    if (error) { toast.error(error.code === 'P0001' ? error.message : 'Could not save changes.'); return }
    setEditingPost(null)
    setEditText('')
    if (data?.status === 'pending') toast.success('Saved. The admins will check it again.', { duration: 6000 })
    else toast.success('Post updated.')
    loadPosts()
  }

  const deleteComment = async (commentId: string) => {
    const { error } = await supabase.from('comments').delete().eq('id', commentId)
    if (error) { toast.error('Could not delete the comment.'); return }
    loadPosts()
  }

  const toggleCommentLike = async (commentId: string, liked: boolean) => {
    if (!user) { toast.error('Please login'); return }
    if (liked) {
      await supabase.from('comment_likes').delete().match({ comment_id: commentId, user_id: user.id })
    } else {
      await supabase.from('comment_likes').insert({ comment_id: commentId, user_id: user.id })
    }
    loadPosts()
  }

  // A student's edit is read again before others see it.
  const editBox = (post: any) => (
    <div style={{ marginBottom:14 }}>
      <textarea
        value={editText}
        onChange={e => setEditText(e.target.value)}
        rows={3}
        maxLength={5000}
        dir="auto"
        aria-label="Edit post"
        style={{
          width:'100%', background:'var(--s3)', border:'1px solid var(--accent)',
          borderRadius:10, padding:'10px 14px', color:'var(--t)',
          fontSize:15, fontFamily:'var(--font)', resize:'none', outline:'none',
          boxSizing:'border-box',
        }}
      />
      {!postsFreely(post.course_tag || '') && <p style={{ fontSize:12.5, color:'var(--t3)', marginTop:6 }}>An admin checks the new text before others see the post again.</p>}
      <div style={{ display:'flex', gap:8, marginTop:8 }}>
        <button
          onClick={() => saveEdit(post.id)}
          style={{ ...smallBtn, background:'var(--accent)', color:'white', border:'none' }}
        ><Check size={14} /> Save</button>
        <button onClick={() => { setEditingPost(null); setEditText('') }} style={smallBtn}>Cancel</button>
      </div>
    </div>
  )

  const handleLogout = async () => { await supabase.auth.signOut(); toast.success('Logged out'); router.push('/'); router.refresh() }
  const navUser = (!authLoading && userId)
    ? { id: userId, name: (myProfile as any)?.full_name || 'User', role: role ? role[0].toUpperCase() + role.slice(1) : undefined, avatarUrl: (myProfile as any)?.avatar_url ?? null, semester: (myProfile as any)?.semester ?? null }
    : null

  return (
    <>
      <ScrollProgress />
      <SiteNavView active="/community" user={navUser} isAdmin={isAdmin} loading={authLoading} onLogout={handleLogout} />
      <main style={{ maxWidth:680, margin:'0 auto', padding:'40px 20px 80px' }}>

        {/* Header */}
        <div className="anim-1" style={{ marginBottom:20 }}>
          <div style={{ fontFamily:'var(--font-mono)', fontSize:11, color:'var(--accent)', letterSpacing:'0.1em', textTransform:'uppercase', marginBottom:8 }}>
            {courseFilter ? `${courseFilter} Community` : 'Student Community'}
          </div>
          <h1 style={{ fontSize:'clamp(22px,4vw,34px)', fontWeight:800, letterSpacing:'-0.03em', color:'var(--t)' }}>
            {courseFilter ? (COURSES[courseFilter]?.title || courseFilter) : 'Community Feed'}
          </h1>
          <p style={{ color:'var(--t2)', marginTop:8 }}>
            {courseFilter
              ? 'Posts, resources, and discussion for this course.'
              : 'News, questions and discussion. Everybody can post. Pick a course below for its own feed.'}
          </p>
        </div>

        {/* Course navigation — General + the active course stay inline; every course lives behind ONE
            "Browse courses" toggle (grouped: CS courses, then University Requirements) so the row can
            never become a wall no matter how many courses are added later. */}
        <div className="anim-1" style={{ marginBottom:28 }}>
          <div style={{ display:'flex', gap:8, flexWrap:'wrap', alignItems:'center' }}>
            <Link href="/community" style={{
              padding:'7px 14px', borderRadius:9, fontSize:13, fontWeight:600, textDecoration:'none',
              background: !courseFilter ? 'var(--accent)' : 'var(--s2)',
              color: !courseFilter ? 'white' : 'var(--t2)', border:'1px solid var(--br)',
            }}>General</Link>
            {courseFilter && (
              <span style={{
                padding:'7px 14px', borderRadius:9, fontSize:13, fontWeight:700,
                background: COURSES[courseFilter]?.color || '#38bdf8', color:'white', border:'1px solid transparent',
              }}>{courseFilter}</span>
            )}
            {(csCodes.length + reqCodes.length) > 0 && (
              <button onClick={() => setShowCourses(v => !v)} style={{
                display:'inline-flex', alignItems:'center', gap:6, padding:'7px 14px', borderRadius:9,
                fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'var(--font)',
                background:'var(--s2)', color:'var(--t2)', border:'1px solid var(--br)',
              }}>
                {showCourses ? 'Hide courses ▴' : `Browse courses · ${csCodes.length + reqCodes.length}`}
              </button>
            )}
          </div>

          {showCourses && (
            <div style={{ marginTop:12, padding:14, borderRadius:14, background:'var(--s1)', border:'1px solid var(--br)', maxHeight:260, overflowY:'auto' }}>
              {csCodes.length > 0 && (
                <>
                  <div style={{ fontFamily:'var(--font-mono)', fontSize:10, color:'var(--t3)', letterSpacing:'0.08em', textTransform:'uppercase', marginBottom:8 }}>Courses</div>
                  <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginBottom: reqCodes.length ? 16 : 0 }}>
                    {csCodes.map(slug => (
                      <Link key={slug} href={`/community/${slug}`} style={{
                        padding:'6px 12px', borderRadius:8, fontSize:12.5, fontWeight:600, textDecoration:'none',
                        background: courseFilter === slug ? (COURSES[slug]?.color || 'var(--accent)') : 'var(--s2)',
                        color: courseFilter === slug ? 'white' : 'var(--t2)', border:'1px solid var(--br)',
                      }}>{slug}</Link>
                    ))}
                  </div>
                </>
              )}
              {reqCodes.length > 0 && (
                <>
                  <div style={{ fontFamily:'var(--font-mono)', fontSize:10, color:'#38bdf8', letterSpacing:'0.08em', textTransform:'uppercase', marginBottom:8 }}>University Requirements</div>
                  <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                    {reqCodes.map(slug => (
                      <Link key={slug} href={`/community/${slug}`} style={{
                        padding:'6px 11px', borderRadius:8, fontSize:12, fontWeight:600, textDecoration:'none',
                        background: courseFilter === slug ? '#38bdf8' : 'var(--s2)',
                        color: courseFilter === slug ? 'white' : 'var(--t3)', border:'1px solid var(--br)',
                      }}>{slug}</Link>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {isAdmin && <PostReview course={courseFilter} onImage={setLightbox} onDone={loadPosts} />}

        {/* New post — open to everybody; student posts wait for an admin */}
        <div className="anim-2" style={{
          background:'var(--s2)', border:'1px solid var(--br)',
          borderRadius:16, padding:20, marginBottom:28,
        }}>
          <textarea
            value={newPost}
            onChange={e => setNewPost(e.target.value)}
            placeholder={!user ? 'Login to post...' : free ? 'Share an announcement with your students...' : courseFilter ? `Ask or share something about ${courseFilter}...` : 'Share something with everyone...'}
            disabled={!user}
            rows={3}
            maxLength={5000}
            dir="auto"
            aria-label="New post"
            style={{
              width:'100%', background:'var(--s3)', border:'1px solid var(--br)',
              borderRadius:10, padding:'12px 14px', color:'var(--t)',
              fontSize:14, fontFamily:'var(--font)', resize:'none', outline:'none',
              boxSizing:'border-box',
            }}
            onFocus={e => e.target.style.borderColor = 'var(--accent)'}
            onBlur={e => e.target.style.borderColor = 'var(--br)'}
          />

          {/* Image preview */}
          {imagePreview && (
            <div style={{ position:'relative', marginTop:12, display:'inline-block' }}>
              <img
                src={imagePreview}
                alt="preview"
                style={{ maxHeight:200, maxWidth:'100%', borderRadius:10, border:'1px solid var(--br)' }}
              />
              <button
                onClick={() => handleImagePick(null)}
                style={{
                  position:'absolute', top:8, right:8,
                  width:28, height:28, borderRadius:8,
                  background:'rgba(0,0,0,0.6)', border:'none', color:'white',
                  cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center',
                }}
              ><X size={15} /></button>
            </div>
          )}

          {/* PDF chips */}
          {pdfFiles.map((pdf, i) => (
            <div key={i} style={{
              display:'flex', alignItems:'center', gap:8, marginTop:12,
              padding:'8px 12px', borderRadius:10, background:'var(--s3)',
              border:'1px solid var(--br)', maxWidth:'100%',
            }}>
              <FileText size={16} style={{ color:'var(--accent)', flexShrink:0 }} />
              <span style={{ fontSize:13, color:'var(--t2)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                {pdf.name}
              </span>
              <button onClick={() => removePdf(i)} style={{ marginLeft:'auto', background:'none', border:'none', color:'var(--t3)', cursor:'pointer', display:'flex' }}>
                <X size={15} />
              </button>
            </div>
          ))}

          {/* Video link input */}
          {showVideoInput && (
            <input
              value={videoUrl}
              onChange={e => setVideoUrl(e.target.value)}
              placeholder="Paste a YouTube link..."
              style={{
                width:'100%', marginTop:12, background:'var(--s3)', border:'1px solid var(--br)',
                borderRadius:10, padding:'10px 14px', color:'var(--t)', fontSize:13.5,
                fontFamily:'var(--font)', outline:'none', boxSizing:'border-box',
              }}
            />
          )}

          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginTop:12, gap:10, flexWrap:'wrap' }}>
            {/* Course tag selector */}
            <div style={{ display:'flex', gap:6, flexWrap:'wrap', alignItems:'center' }}>
              {/* Upload image button */}
              <label style={{
                display:'flex', alignItems:'center', justifyContent:'center',
                width:32, height:30, borderRadius:6, cursor:'pointer',
                background:'var(--s3)', border:'1px solid var(--br)', color:'var(--t2)',
              }} title="Add image">
                <ImageIcon size={15} />
                <input
                  type="file"
                  accept="image/*"
                  onChange={e => { handleImagePick(e.target.files?.[0] || null); e.currentTarget.value = '' }}
                  style={{ display:'none' }}
                />
              </label>
              {/* Upload PDF button */}
              <label style={{
                display:'flex', alignItems:'center', justifyContent:'center',
                width:32, height:30, borderRadius:6, cursor:'pointer',
                background: pdfFiles.length ? 'var(--accent)' : 'var(--s3)',
                border:'1px solid var(--br)', color: pdfFiles.length ? 'white' : 'var(--t2)',
              }} title="Attach PDF(s)">
                <FileText size={15} />
                <input
                  type="file"
                  accept="application/pdf"
                  multiple
                  onChange={e => { handlePdfPick(e.target.files); e.currentTarget.value = '' }}
                  style={{ display:'none' }}
                />
              </label>
              {/* Video link button */}
              <button
                type="button"
                onClick={() => setShowVideoInput(v => !v)}
                style={{
                  display:'flex', alignItems:'center', justifyContent:'center',
                  width:32, height:30, borderRadius:6, cursor:'pointer',
                  background: (videoUrl || showVideoInput) ? 'var(--accent)' : 'var(--s3)',
                  border:'1px solid var(--br)', color: (videoUrl || showVideoInput) ? 'white' : 'var(--t2)',
                }} title="Add YouTube link"
              >
                <Video size={15} />
              </button>
              {!courseFilter && tagCs.length + tagReqs.length > 0 && (
                <>
                  {['', ...tagCs].map(slug => (
                    <button key={slug} onClick={() => setCourseTag(slug)} style={tagBtn(courseTag === slug, slug)}>
                      {slug || 'General'}
                    </button>
                  ))}
                  {tagReqs.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowReqs(v => !v)}
                        style={{
                          padding:'4px 10px', borderRadius:6, fontSize:11.5, fontWeight:600, cursor:'pointer',
                          fontFamily:'var(--font)', background:'var(--s3)', color:'var(--t2)', border:'1px solid var(--br)',
                        }}
                      >
                        Requirements {showReqs ? '▾' : `· ${tagReqs.length}`}
                      </button>
                      {(showReqs || tagReqs.includes(courseTag)) && tagReqs.map(slug => (
                        <button key={slug} onClick={() => setCourseTag(slug)} style={tagBtn(courseTag === slug, slug)}>
                          {slug}
                        </button>
                      ))}
                    </>
                  )}
                </>
              )}
            </div>

            <button
              onClick={submitPost}
              disabled={!ready || posting}
              style={{
                display:'flex', alignItems:'center', gap:7,
                padding:'8px 18px', borderRadius:10,
                background: ready ? 'linear-gradient(135deg, var(--accent), var(--accent-2))' : 'var(--s3)',
                color: ready ? 'white' : 'var(--t3)',
                border:'none', fontSize:13, fontWeight:700,
                cursor: ready ? 'pointer' : 'not-allowed',
                fontFamily:'var(--font)',
              }}
            >
              {posting ? <Loader2 size={14} /> : <Send size={14} />}
              {uploading ? 'Uploading...' : posting ? 'Posting...' : authLoading || free ? 'Post' : 'Send for approval'}
            </button>
          </div>
          {!authLoading && user && !free && (
            <p style={{ display:'flex', alignItems:'flex-start', gap:7, marginTop:12, fontSize:12.5, color:'var(--t3)', lineHeight:1.5 }}>
              <Hourglass size={13} style={{ flexShrink:0, marginTop:2.5 }} /> An admin reads your post first. Once it is approved, everyone here can see it and share it outside the site.
            </p>
          )}
        </div>

        {/* My posts that nobody else can see yet */}
        {mine.length > 0 && (
          <div style={{ display:'flex', flexDirection:'column', gap:16, marginBottom:16 }}>
            {mine.map(post => {
              const waiting = post.status === 'pending'
              const tone = waiting ? '#f59e0b' : '#ef4444'
              return (
                <div key={post.id} id={`post-${post.id}`} style={{ background:'var(--s2)', border:`1px dashed ${tone}88`, borderRadius:16, padding:20 }}>
                  <div style={{ display:'flex', alignItems:'center', gap:8, color:tone, fontSize:13, fontWeight:700, marginBottom:10 }}>
                    {waiting ? <Hourglass size={15} /> : <CircleSlash size={15} />}
                    {waiting ? 'Waiting for approval' : 'Not approved'}
                    <span style={{ color:'var(--t3)', fontWeight:400, fontSize:12.5 }}>· only you and the admins see this</span>
                  </div>
                  {!waiting && (
                    <p style={{ fontSize:13.5, color:'var(--t2)', lineHeight:1.6, marginBottom:12 }}>
                      {post.review_note ? <>Reason: <span dir="auto">{post.review_note}</span>. </> : null}Change the text to send it again, or delete it.
                    </p>
                  )}
                  {editingPost === post.id ? editBox(post) : post.content && (
                    <p dir="auto" style={{ fontSize:15, color:'var(--t)', lineHeight:1.6, marginBottom:14, whiteSpace:'pre-wrap', overflowWrap:'anywhere' }}><Linkify text={post.content} /></p>
                  )}
                  <PostMedia post={post} onImage={setLightbox} />
                  {editingPost !== post.id && (
                    <div style={{ display:'flex', gap:8 }}>
                      <button onClick={() => startEdit(post.id, post.content || '')} style={smallBtn}><Pencil size={14} /> Edit</button>
                      {confirmDelPost === post.id ? (
                        <>
                          <button onClick={() => { setConfirmDelPost(null); deletePost(post) }} style={{ ...smallBtn, background:'var(--accent-red, #ef4444)', color:'white' }}>Delete</button>
                          <button onClick={() => setConfirmDelPost(null)} style={smallBtn}>Cancel</button>
                        </>
                      ) : (
                        <button onClick={() => setConfirmDelPost(post.id)} style={{ ...smallBtn, color:'var(--accent-red)' }}><Trash2 size={14} /> Delete</button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Feed */}
        {loading ? (
          <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
            {[0,1,2].map(i => (
              <div key={i} style={{ background:'var(--s2)', border:'1px solid var(--br)', borderRadius:16, padding:20 }}>
                <div style={{ display:'flex', gap:12, marginBottom:14 }}>
                  <div className="skeleton" style={{ width:44, height:44, borderRadius:'50%' }} />
                  <div style={{ flex:1 }}>
                    <div className="skeleton" style={{ width:'40%', height:12, borderRadius:6, marginBottom:8 }} />
                    <div className="skeleton" style={{ width:'25%', height:10, borderRadius:6 }} />
                  </div>
                </div>
                <div className="skeleton" style={{ width:'92%', height:12, borderRadius:6, marginBottom:8 }} />
                <div className="skeleton" style={{ width:'68%', height:12, borderRadius:6 }} />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div style={{ textAlign:'center', padding:60, color:'var(--t3)' }}>
            <div style={{ fontSize:36, marginBottom:12 }}>⚠️</div>
            <p style={{ marginBottom:14 }}>Couldn't load the feed. Check your connection.</p>
            <button onClick={() => { setLoading(true); loadPosts() }} style={{ padding:'8px 16px', borderRadius:10, background:'var(--accent)', color:'white', border:'none', cursor:'pointer', fontSize:13, fontWeight:700, fontFamily:'var(--font)' }}>Try again</button>
          </div>
        ) : posts.length === 0 ? (
          <div style={{ textAlign:'center', padding:60, color:'var(--t3)' }}>
            <div style={{ fontSize:36, marginBottom:12 }}>💬</div>
            <p>No posts yet — be the first to share something!</p>
          </div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
            {posts.map(post => {
              const liked = post.post_likes?.some((l: any) => l.user_id === user?.id)
              const likeCount = post.post_likes?.length || 0
              const course = post.course_tag ? COURSES[post.course_tag] : null
              const relTime = timeAgo(post.published_at || post.created_at)

              return (
                <div key={post.id} id={`post-${post.id}`} style={{
                  background:'var(--s2)', border:'1px solid var(--br)',
                  borderRadius:16, padding:20,
                  animation:'fadeUp 0.3s var(--ease-out) both',
                }}>
                  {/* Author */}
                  <div style={{ display:'flex', alignItems:'flex-start', gap:12, marginBottom:12 }}>
                    <Link href={`/profile/${post.user_id}`} style={{ flexShrink:0, textDecoration:'none' }}>
                      <PostAvatar name={post.profiles?.full_name} url={post.profiles?.avatar_url} />
                    </Link>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                        <Link
                          href={`/profile/${post.user_id}`}
                          style={{ fontWeight:700, fontSize:15, color:'var(--t)', textDecoration:'none' }}
                        >
                          {post.profiles?.full_name || 'User'}
                        </Link>
                        {(() => {
                          const b = roleBadge(post.profiles?.role)
                          return b ? (
                            <span style={{
                              padding:'2px 8px', borderRadius:20, fontSize:11, fontWeight:700,
                              background:`${b.color}1a`, color:b.color, border:`1px solid ${b.color}40`,
                            }}>{b.label}</span>
                          ) : null
                        })()}
                      </div>
                      <div style={{ fontSize:12.5, color:'var(--t3)', marginTop:2 }}>
                        {relTime}
                        {course && <span style={{ color:course.color, marginLeft:6 }}>· {course.code}</span>}
                      </div>
                    </div>

                    {/* Controls menu (owner of post can edit+delete; staff can delete any) */}
                    {(post.user_id === user?.id || isStaff) && (
                      <div style={{ position:'relative', flexShrink:0 }}>
                        <button
                          onClick={() => setMenuOpen(menuOpen === post.id ? null : post.id)}
                          style={{
                            width:32, height:32, borderRadius:8, background:'none',
                            border:'none', color:'var(--t3)', cursor:'pointer',
                            display:'flex', alignItems:'center', justifyContent:'center',
                          }}
                        ><MoreHorizontal size={18} /></button>
                        {menuOpen === post.id && (
                          <div style={{
                            position:'absolute', right:0, top:36, zIndex:10,
                            background:'var(--s3)', border:'1px solid var(--br)',
                            borderRadius:10, padding:6, minWidth:130,
                            boxShadow:'0 8px 24px rgba(0,0,0,0.3)',
                          }}>
                            {post.user_id === user?.id && (
                              <button
                                onClick={() => startEdit(post.id, post.content || '')}
                                style={{
                                  display:'flex', alignItems:'center', gap:8, width:'100%',
                                  padding:'8px 10px', borderRadius:7, background:'none',
                                  border:'none', color:'var(--t)', cursor:'pointer',
                                  fontSize:13, fontFamily:'var(--font)', textAlign:'left',
                                }}
                              ><Pencil size={14} /> Edit</button>
                            )}
                            {confirmDelPost === post.id ? (
                              <div style={{ display:'flex', alignItems:'center', gap:6, padding:'6px 8px' }}>
                                <button
                                  onClick={() => { deletePost(post); setConfirmDelPost(null); setMenuOpen(null) }}
                                  style={{ flex:1, padding:'7px 8px', borderRadius:7, background:'var(--accent-red, #ef4444)', border:'none', color:'white', cursor:'pointer', fontSize:12.5, fontWeight:700, fontFamily:'var(--font)' }}
                                >Delete</button>
                                <button
                                  onClick={() => setConfirmDelPost(null)}
                                  style={{ padding:'7px 8px', borderRadius:7, background:'var(--s2)', border:'1px solid var(--br)', color:'var(--t3)', cursor:'pointer', fontSize:12.5, fontFamily:'var(--font)' }}
                                >Cancel</button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setConfirmDelPost(post.id)}
                                style={{
                                  display:'flex', alignItems:'center', gap:8, width:'100%',
                                  padding:'8px 10px', borderRadius:7, background:'none',
                                  border:'none', color:'var(--accent-red)', cursor:'pointer',
                                  fontSize:13, fontFamily:'var(--font)', textAlign:'left',
                                }}
                              ><Trash2 size={14} /> Delete</button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Content (or edit box) */}
                  {editingPost === post.id ? editBox(post) : (
                    post.content && (
                      <p dir="auto" style={{ fontSize:15, color:'var(--t)', lineHeight:1.6, marginBottom:14, whiteSpace:'pre-wrap', overflowWrap:'anywhere' }}>
                        <Linkify text={post.content} />
                      </p>
                    )
                  )}

                  <PostMedia post={post} onImage={setLightbox} />

                  {/* Actions */}
                  <div style={{ display:'flex', gap:24, alignItems:'center', paddingTop:8, borderTop:'1px solid var(--br)' }}>
                    <button
                      onClick={() => toggleLike(post.id, liked)}
                      style={{
                        display:'flex', alignItems:'center', gap:6,
                        background:'none', border:'none',
                        color: liked ? 'var(--accent-red)' : 'var(--t3)',
                        cursor:'pointer', fontSize:14, fontFamily:'var(--font)',
                        transition:'color 0.15s', padding:'6px 0',
                      }}
                    >
                      <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
                      {likeCount}
                    </button>
                    <button
                      onClick={() => setOpenComments(o => ({ ...o, [post.id]: !o[post.id] }))}
                      style={{
                        display:'flex', alignItems:'center', gap:6,
                        background:'none', border:'none', color:'var(--t3)',
                        cursor:'pointer', fontSize:14, fontFamily:'var(--font)', padding:'6px 0',
                      }}
                    >
                      <MessageCircle size={17} />
                      {post.comments?.length || 0}
                    </button>
                    <ShareButton id={post.id} author={post.profiles?.role === 'student' ? post.profiles.full_name?.trim().split(/\s+/)[0] : post.profiles?.full_name} text={post.content} />
                  </div>

                  {/* Comments section */}
                  {openComments[post.id] && (
                    <div style={{ marginTop:14, paddingTop:14, borderTop:'1px solid var(--br)' }}>
                      {/* Existing comments — replies nested under their parent */}
                      {(() => {
                        const all = (post.comments || []).slice()
                          .sort((a:any,b:any)=> new Date(a.created_at).getTime()-new Date(b.created_at).getTime())
                        const tops = all.filter((c:any) => !c.reply_to)
                        const ordered: any[] = []
                        tops.forEach((top:any) => {
                          const replies = all.filter((r:any) => r.reply_to === top.id)
                          ordered.push({ ...top, _depth: 0, _replyCount: replies.length })
                          if (expandedReplies[top.id]) {
                            replies.forEach((r:any) => ordered.push({ ...r, _depth: 1 }))
                          }
                        })
                        // Orphan replies (parent deleted): show at top level
                        all.filter((c:any) => c.reply_to && !tops.find((t:any)=>t.id===c.reply_to))
                           .forEach((c:any) => ordered.push({ ...c, _depth: 0 }))
                        return ordered
                      })()
                        .map((c:any) => {
                          const cb = roleBadge(c.profiles?.role)
                          return (
                            <div key={c.id} style={{ marginBottom:12, marginLeft: c._depth ? 38 : 0 }}>
                            <div style={{ display:'flex', gap:10 }}>
                              {/* comment author avatar + name → their profile */}
                              <Link href={`/profile/${c.user_id}`} style={{ flexShrink:0 }}>
                                <div style={{
                                  width:32, height:32, borderRadius:'50%', overflow:'hidden',
                                  background:'var(--s4)', display:'flex', alignItems:'center',
                                  justifyContent:'center', fontWeight:700, fontSize:12, color:'var(--t2)',
                                }}>
                                  {c.profiles?.avatar_url
                                    ? <img src={c.profiles.avatar_url} alt="" style={{ width:'100%', height:'100%', objectFit:'cover' }} />
                                    : (c.profiles?.full_name || 'U')[0].toUpperCase()
                                  }
                                </div>
                              </Link>
                              <div style={{ flex:1, minWidth:0 }}>
                                <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
                                  <Link href={`/profile/${c.user_id}`} style={{ fontWeight:700, fontSize:13, color:'var(--t)', textDecoration:'none' }}>
                                    {c.profiles?.full_name || 'User'}
                                  </Link>
                                  {cb && (
                                    <span style={{ fontSize:10, fontWeight:700, color:cb.color }}>{cb.label}</span>
                                  )}
                                  <span style={{ fontSize:11, color:'var(--t3)' }}>{timeAgo(c.created_at)}</span>
                                  {(c.user_id === user?.id || isStaff) && (
                                    <button
                                      onClick={() => deleteComment(c.id)}
                                      title="Delete comment"
                                      style={{
                                        marginLeft:'auto', background:'none', border:'none',
                                        color:'var(--t3)', cursor:'pointer', padding:2,
                                        display:'flex', alignItems:'center',
                                      }}
                                    ><Trash2 size={13} /></button>
                                  )}
                                </div>
                                {c.reply_to && (() => {
                                  const parent = (post.comments || []).find((x:any) => x.id === c.reply_to)
                                  const pname = parent?.profiles?.full_name || 'a comment'
                                  return (
                                    <div style={{ fontSize:11.5, color:'var(--accent)', marginTop:2 }}>
                                      Replying to {pname}
                                    </div>
                                  )
                                })()}
                                <p dir="auto" style={{ fontSize:13.5, color:'var(--t2)', lineHeight:1.5, marginTop:2, whiteSpace:'pre-wrap', overflowWrap:'anywhere' }}>
                                  <Linkify text={c.content} />
                                </p>
                                <div style={{ display:'flex', alignItems:'center', gap:16, marginTop:5 }}>
                                {(() => {
                                  const cLiked = c.comment_likes?.some((l: any) => l.user_id === user?.id)
                                  const cCount = c.comment_likes?.length || 0
                                  return (
                                    <button
                                      onClick={() => toggleCommentLike(c.id, cLiked)}
                                      style={{
                                        display:'flex', alignItems:'center', gap:5,
                                        background:'none', border:'none', cursor:'pointer',
                                        color: cLiked ? 'var(--accent-red)' : 'var(--t3)',
                                        fontSize:12, fontFamily:'var(--font)', padding:0,
                                      }}
                                    >
                                      <Heart size={13} fill={cLiked ? 'currentColor' : 'none'} />
                                      {cCount > 0 && cCount}
                                    </button>
                                  )
                                })()}
                                  <button
                                    onClick={() => {
                                      setReplyTo(r => ({ ...r, [post.id]: { id: c.id, name: c.profiles?.full_name || 'User' } }))
                                      setOpenComments(o => ({ ...o, [post.id]: true }))
                                    }}
                                    style={{
                                      display:'flex', alignItems:'center', gap:5,
                                      background:'none', border:'none', cursor:'pointer',
                                      color:'var(--t3)', fontSize:12, fontFamily:'var(--font)', padding:0,
                                    }}
                                  >
                                    <MessageCircle size={13} /> Reply
                                  </button>
                                </div>
                              </div>
                            </div>
                            {c._replyCount > 0 && (
                              <button
                                onClick={() => setExpandedReplies(s => ({ ...s, [c.id]: !s[c.id] }))}
                                style={{
                                  marginLeft:42, marginTop:2, background:'none', border:'none',
                                  color:'var(--t3)', cursor:'pointer', fontSize:12.5, fontWeight:600,
                                  fontFamily:'var(--font)', padding:0,
                                }}
                              >
                                {expandedReplies[c.id]
                                  ? 'Hide replies'
                                  : `View ${c._replyCount} ${c._replyCount === 1 ? 'reply' : 'replies'}`}
                              </button>
                            )}
                            </div>
                          )
                        })}

                      {/* Add a comment — everyone can comment */}
                      {user && (
                        <div style={{ marginTop:4 }}>
                          {replyTo[post.id] && (
                            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:6, fontSize:12, color:'var(--accent)' }}>
                              <span>Replying to {replyTo[post.id]!.name}</span>
                              <button
                                onClick={() => setReplyTo(r => ({ ...r, [post.id]: null }))}
                                style={{ background:'none', border:'none', color:'var(--t3)', cursor:'pointer', display:'flex', padding:0 }}
                              ><X size={13} /></button>
                            </div>
                          )}
                          <div style={{ display:'flex', gap:8 }}>
                          <input
                            value={commentText[post.id] || ''}
                            onChange={e => setCommentText(c => ({ ...c, [post.id]: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') submitComment(post.id) }}
                            placeholder="Write a comment..."
                            style={{
                              flex:1, background:'var(--s3)', border:'1px solid var(--br)',
                              borderRadius:20, padding:'8px 14px', color:'var(--t)',
                              fontSize:13.5, fontFamily:'var(--font)', outline:'none',
                            }}
                          />
                          <button
                            onClick={() => submitComment(post.id)}
                            disabled={!(commentText[post.id] || '').trim()}
                            style={{
                              display:'flex', alignItems:'center', justifyContent:'center',
                              width:38, height:38, borderRadius:'50%', flexShrink:0,
                              background:(commentText[post.id] || '').trim() ? 'var(--accent)' : 'var(--s3)',
                              color:(commentText[post.id] || '').trim() ? 'white' : 'var(--t3)',
                              border:'none', cursor:(commentText[post.id] || '').trim() ? 'pointer' : 'not-allowed',
                            }}
                          ><Send size={15} /></button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
            {hasMore && (
              <button onClick={() => setLimit(l => l + PAGE)} style={{ ...smallBtn, alignSelf:'center', padding:'10px 20px' }}>Show older posts</button>
            )}
          </div>
        )}
      </main>

      {/* Full-size image viewer */}
      {lightbox && (
        <div onClick={() => setLightbox(null)} style={{ position:'fixed', inset:0, zIndex:200, background:'rgba(0,0,0,0.92)', display:'flex', alignItems:'center', justifyContent:'center', padding:20, cursor:'zoom-out' }}>
          <img src={lightbox} alt="" style={{ maxWidth:'95vw', maxHeight:'95vh', objectFit:'contain', borderRadius:8 }} />
        </div>
      )}
      {/* CommandPalette is rendered by SiteNav */}
    </>
  )
}

const smallBtn: React.CSSProperties = {
  display:'flex', alignItems:'center', gap:6, padding:'7px 14px', borderRadius:9, background:'var(--s3)', color:'var(--t2)',
  border:'1px solid var(--br)', fontSize:13, fontWeight:600, cursor:'pointer', fontFamily:'var(--font)',
}
