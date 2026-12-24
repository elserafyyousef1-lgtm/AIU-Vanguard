'use client'
// src/components/community/CommunityView.tsx
// The feed: which course, a new post, my waiting posts, and the list. One post with its comments is PostItem.
import { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SiteNavView } from '@/components/layout/SiteNavView'
import { ScrollProgress } from '@/components/ui/ScrollProgress'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { Confirm, type Ask } from '@/components/ui/Confirm'
import { EmptyState } from '@/components/ui/EmptyState'
import { Lightbox } from '@/components/ui/Lightbox'
import { createClient, liveTopic } from '@/lib/supabase/client'
import { readyImage } from '@/lib/image'
import { MessageCircle, Send, Image as ImageIcon, X, Trash2, Pencil, FileText, Video, Hourglass, CircleSlash, ChevronDown, WifiOff } from 'lucide-react'
import { COURSES } from '@/lib/data/courses'
import { useAuth } from '@/hooks/useAuth'
import toast from 'react-hot-toast'
import { PostMedia, RichLines, timeAgo } from './parts'
import { EditBox, PostItem } from './PostItem'
import { PostReview } from './PostReview'
import css from './community.module.css'

// The University Requirements track (semester 9) is split out so its ~16 courses collapse
// under one toggle instead of flooding the community with tags.
const REQ_SEM_ID = 9

const PAGE = 25
const MAX_FILES = 10          // the database allows this many in one post

// A post that was started and not sent, per person and feed. In memory only: university computers are shared.
const drafts: Record<string, string> = {}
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
  const [uploading, setUploading] = useState('')              // "2 of 3"
  const [editingPost, setEditingPost] = useState<string | null>(null)   // one of my waiting posts
  const [linkedId, setLinkedId] = useState<string | null>(null)          // the post a link led to
  const [showMine, setShowMine] = useState(false)
  const [writing, setWriting] = useState(false)               // the box for a new post is open
  const composer = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const { role, isStaff, isMaster, myCourses, userId, profile: myProfile, isAdmin, loading: authLoading } = useAuth()
  const router = useRouter()
  // Everybody can post. These people publish straight away; a student's post goes to the admins first.
  // Only a label here: the database decides (can_publish_in / post_guard).
  const postsFreely = (target: string) => isAdmin || (target ? myCourses.includes(target) : (isStaff || isMaster))
  const supabase = createClient()
  const [csCodes, setCsCodes] = useState<string[]>([])
  const [reqCodes, setReqCodes] = useState<string[]>([])
  const [titles, setTitles] = useState<Record<string, string>>({})
  const [showReqs, setShowReqs] = useState(false)
  const [showCourses, setShowCourses] = useState(false)
  const [loadError, setLoadError] = useState(false)          // failed load vs truly-empty feed
  const [lightbox, setLightbox] = useState<string | null>(null)  // full-size image viewer
  const [ask, setAsk] = useState<Ask | null>(null)             // "are you sure?" before a delete
  const [older, setOlder] = useState(false)                   // older posts are on their way
  const newest = useRef(0)                                    // an answer older than the last one is ignored
  const soon = useRef<ReturnType<typeof setTimeout>>()
  const deepLinked = useRef(false)                            // resolve a post link once
  const wanted = useRef<string | null | undefined>(undefined) // the post a link asked for (#post-… or ?post=…)

  // The composer offers only courses this person may post to (same rule as posts_insert_own).
  const canTag = (code: string) => isAdmin || myCourses.includes(code)
  const tagCs = csCodes.filter(canTag)
  const tagReqs = reqCodes.filter(canTag)
  const free = postsFreely(courseFilter || courseTag)
  const ready = !!(newPost.trim() || imageFile || pdfFiles.length || videoUrl.trim()) && !!user

  // Current user (local session read — RLS still guards every query) + the REAL course list
  // for the filter chips (was a hardcoded 4-course array from the study-package era).
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null))
    supabase.from('courses').select('code, title, semester_id').order('semester_id').order('code')
      .then(({ data }) => {
        const rows = (data || []) as { code: string; title: string | null; semester_id: number }[]
        setTitles(Object.fromEntries(rows.map(c => [c.code, c.title || ''])))
        setCsCodes(rows.filter(c => c.semester_id !== REQ_SEM_ID).map(c => c.code))
        setReqCodes(rows.filter(c => c.semester_id === REQ_SEM_ID).map(c => c.code))
      })
  }, [])

  // Load posts
  const loadPosts = useCallback(async () => {
    const turn = ++newest.current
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
    if (turn !== newest.current) return                       // a newer request is on its way
    setOlder(false)
    if (feed.error) { setLoadError(true); setLoading(false); return }

    const rows: any[] = (feed.data || []).slice(0, limit)
    // A link can point at a post older than the ones on screen: fetch that one too.
    if (wanted.current && !rows.some(r => r.id === wanted.current) && !(own.data || []).some((r: any) => r.id === wanted.current)) {
      const { data: one, error: lost } = await here(supabase.from('posts').select(POST_FIELDS).eq('status', 'published').eq('id', wanted.current)).maybeSingle()
      if (turn !== newest.current) return
      if (one) rows.push(one)
      else if (!lost) { wanted.current = null; toast('This post is no longer available.') }
    }
    setLoadError(false)
    setHasMore((feed.data || []).length > limit)
    setPosts(rows)
    if (!own.error) setMine(own.data || [])
    setLoading(false)
  }, [courseFilter, limit])

  useEffect(() => { loadPosts() }, [loadPosts])
  const patchPost = (id: string, change: (post: any) => any) => setPosts(list => list.map(p => p.id === id ? change(p) : p))
  // Post link: go to the post and mark it ONCE per mount. Guarded by a ref so realtime
  // refreshes (any like/comment) can't keep yanking the reader back to it.
  useEffect(() => {
    const id = wanted.current
    if (loading || deepLinked.current || !id) return
    if (!showMine && mine.some(p => p.id === id)) { setShowMine(true); return }     // it is inside the closed list
    if (!document.getElementById(`post-${id}`)) return
    deepLinked.current = true
    setLinkedId(id)
    history.replaceState(null, '', window.location.pathname)  // don't re-jump on a later refresh
    setTimeout(() => document.getElementById(`post-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
    setTimeout(() => setLinkedId(now => now === id ? null : now), 2600)
  }, [loading, posts, mine, showMine])

  // Realtime subscription
  useEffect(() => {
    // Several things often change together; one reload answers them all.
    const later = () => { clearTimeout(soon.current); soon.current = setTimeout(() => { void loadPosts() }, 500) }
    const channel = supabase
      .channel(liveTopic('community'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'post_likes' }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comments' }, later)
      .subscribe()
    return () => { clearTimeout(soon.current); channel.unsubscribe() }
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

  // The box is one line until somebody writes, and closes again when nothing was written.
  const started = !!(newPost.trim() || imageFile || pdfFiles.length || videoUrl.trim())
  const draftKey = `${userId}:${courseFilter || ''}`
  useEffect(() => { if (userId) setNewPost(now => now || drafts[draftKey] || '') }, [userId, draftKey])
  useEffect(() => { if (started) setWriting(true) }, [started])
  useEffect(() => {
    if (!writing || started) return
    const out = (e: PointerEvent) => { if (!composer.current?.contains(e.target as Node)) { setWriting(false); setShowVideoInput(false) } }
    document.addEventListener('pointerdown', out)
    return () => document.removeEventListener('pointerdown', out)
  }, [writing, started])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    if (writing) el.style.height = Math.min(el.scrollHeight + 2, window.innerHeight * .45) + 'px'
  }, [newPost, writing])

  const handleImagePick = async (picked: File | null) => {
    const file = picked && await readyImage(picked)
    if (typeof file === 'string') { toast.error(file); return }       // the picture that was already there stays
    setImageFile(file)
    setImagePreview(prev => { if (prev) URL.revokeObjectURL(prev); return file ? URL.createObjectURL(file) : null })  // don't leak blobs
  }

  const handlePdfPick = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const picked: File[] = []
    for (const file of Array.from(files)) {
      // Some phones hand over a file without a type; trust the name then.
      if (file.type !== 'application/pdf' && !(!file.type && /\.pdf$/i.test(file.name))) {
        toast.error(`"${file.name}" is not a PDF.`)
        continue
      }
      if (file.size > 15 * 1024 * 1024) {
        toast.error(`"${file.name}" is over 15 MB.`)
        continue
      }
      picked.push(file)
    }
    if (pdfFiles.length + picked.length > MAX_FILES) toast.error(`Up to ${MAX_FILES} files in one post.`)
    if (picked.length) setPdfFiles(prev => [...prev, ...picked].slice(0, MAX_FILES))
  }

  const removePdf = (index: number) => {
    setPdfFiles(prev => prev.filter((_, i) => i !== index))
  }

  // Validate + normalize a YouTube link. Returns null if invalid.
  const normalizeVideoUrl = (raw: string): string | null => {
    const url = raw.trim()
    if (!url) return null
    const ok = /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com|youtu\.be)\/.+/i.test(url)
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
      const total = (imageFile ? 1 : 0) + pdfFiles.length
      let at = 0
      const next = () => setUploading(total > 1 ? `Uploading ${++at} of ${total}` : 'Uploading')
      let imageUrl: string | null = null
      const fileItems: { name: string; url: string }[] = []
      if (imageFile) {
        next()
        const ext = (imageFile.type.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '')
        imageUrl = await upload('post-images', imageFile, `.${ext}`, imageFile.type)
      }
      for (const pdf of pdfFiles) {
        next()
        const safeName = pdf.name.replace(/[^a-zA-Z0-9.-]/g, '-').slice(-80)
        fileItems.push({ name: pdf.name.slice(-200), url: await upload('post-files', pdf, `-${safeName}`, 'application/pdf') })
      }
      setUploading('')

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

      setNewPost(''); delete drafts[draftKey]
      setCourseTag(courseFilter || '')
      void handleImagePick(null)
      setPdfFiles([])
      setVideoUrl('')
      setShowVideoInput(false)
      setWriting(false)
      if (saved?.status === 'pending') setShowMine(true)
      if (saved?.status === 'pending') toast.success('Sent to the admins. We will tell you when it is approved.', { duration: 6000 })
      else toast.success('Posted!')
      loadPosts()
    } catch (err: any) {
      // Nothing was posted, so do not leave its files behind.
      for (const [bucket, paths] of Object.entries(uploaded)) if (paths.length) void supabase.storage.from(bucket).remove(paths)
      toast.error(err.message || 'Could not post. Please try again.')
    } finally {
      setPosting(false)
      setUploading('')
    }
  }

  const deletePost = async (post: any) => {
    const { error } = await supabase.from('posts').delete().eq('id', post.id)
    if (error) { toast.error('Could not delete the post.'); return }
    for (const [bucket, paths] of Object.entries(storedFiles(post))) if (paths.length) void supabase.storage.from(bucket).remove(paths)
    toast.success('Post deleted.')
    loadPosts()
  }

  const handleLogout = async () => { await supabase.auth.signOut(); toast.success('Logged out'); router.push('/'); router.refresh() }
  const navUser = (!authLoading && userId)
    ? { id: userId, name: (myProfile as any)?.full_name || 'User', role: role ? role[0].toUpperCase() + role.slice(1) : undefined, avatarUrl: (myProfile as any)?.avatar_url ?? null, semester: (myProfile as any)?.semester ?? null }
    : null

  const waitingCount = mine.filter(p => p.status === 'pending').length
  const refusedCount = mine.length - waitingCount
  const target = courseFilter || courseTag
  const courseColor = (code: string) => ({ '--c': COURSES[code]?.color || '#38bdf8' } as React.CSSProperties)
  const courseRows = (codes: string[]) => (
    <div>
      {codes.map(code => (
        <Link key={code} href={`/community/${code}`} className={css.course} style={courseColor(code)} aria-current={courseFilter === code ? 'page' : undefined}>
          <i aria-hidden /><b>{code}</b><span>{titles[code]}</span>
        </Link>
      ))}
    </div>
  )

  return (
    <>
      <ScrollProgress />
      <SiteNavView active="/community" user={navUser} isAdmin={isAdmin} loading={authLoading} onLogout={handleLogout} />
      <main className={css.main}>

        <header className={`anim-1 ${css.header}`}>
          <div className={css.kicker}>{courseFilter ? `${courseFilter} Community` : 'Student Community'}</div>
          <h1>{courseFilter ? (COURSES[courseFilter]?.title || titles[courseFilter] || courseFilter) : 'Community Feed'}</h1>
          <p>
            {courseFilter
              ? 'Posts, resources, and discussion for this course.'
              : 'News, questions and discussion. Everybody can post. Pick a course below for its own feed.'}
          </p>
        </header>

        {/* General + the active course stay inline; every course lives behind ONE "Browse courses" button
            (CS courses, then University Requirements), so the row never becomes a wall of codes. */}
        <nav className="anim-1" aria-label="Course feeds">
          <div className={css.feeds}>
            <Link href="/community" className="chip" aria-current={courseFilter ? undefined : 'page'}>General</Link>
            {courseFilter && <span className="chip" data-course style={courseColor(courseFilter)}>{courseFilter}</span>}
            {(csCodes.length + reqCodes.length) > 0 && (
              <button type="button" className="chip" aria-expanded={showCourses} onClick={() => setShowCourses(v => !v)}>
                {showCourses ? 'Hide courses' : 'Browse courses'} <ChevronDown size={15} />
              </button>
            )}
          </div>
          {showCourses && (
            <div className={css.courses}>
              {csCodes.length > 0 && <><h2>Courses</h2>{courseRows(csCodes)}</>}
              {reqCodes.length > 0 && <><h2>University Requirements</h2>{courseRows(reqCodes)}</>}
            </div>
          )}
        </nav>

        {/* New post: open to everybody; student posts wait for an admin */}
        <div ref={composer} className={`anim-2 ${css.card} ${css.composer}`} data-open={writing}>
          <div className={css.write}>
            <Avatar name={navUser?.name} url={navUser?.avatarUrl} size={44} />
            <textarea
              ref={box}
              value={newPost}
              onChange={e => { setNewPost(e.target.value); drafts[draftKey] = e.target.value }}
              onFocus={() => setWriting(true)}
              onPaste={e => { const f = Array.from(e.clipboardData.files).find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); void handleImagePick(f) } }}
              placeholder={courseFilter ? `Ask or share something about ${courseFilter}...` : free ? 'Share something with your students...' : 'Share something with everyone...'}
              disabled={!user || posting}
              rows={1}
              maxLength={5000}
              dir="auto"
              aria-label="New post"
            />
          </div>

          <div className={css.extras}>
            {newPost.length > 4500 && <div className={css.count} style={{ marginBottom:10 }}>{newPost.length} / 5000</div>}
            {imagePreview && (
              <div className={css.preview}>
                <img src={imagePreview} alt="The picture you picked" />
                <button type="button" className="icon-btn" aria-label="Remove the picture" onClick={() => void handleImagePick(null)}><X size={17} /></button>
              </div>
            )}
            {pdfFiles.map((pdf, i) => (
              <div key={i} className={css.fileChip}>
                <FileText size={17} style={{ color:'var(--accent-text)', flexShrink:0 }} />
                <span dir="auto">{pdf.name}</span>
                <button type="button" className="icon-btn" aria-label={`Remove ${pdf.name}`} onClick={() => removePdf(i)}><X size={16} /></button>
              </div>
            ))}
            {showVideoInput && (
              <input className="input" value={videoUrl} onChange={e => setVideoUrl(e.target.value)} placeholder="Paste a YouTube link" aria-label="YouTube link" inputMode="url" style={{ marginBottom:12 }} />
            )}

            {!courseFilter && tagCs.length + tagReqs.length > 0 && (
              <div className={css.tags} role="group" aria-label="Where to post">
                Post in
                {['', ...tagCs].map(slug => (
                  <button type="button" key={slug} className="chip" aria-pressed={courseTag === slug} onClick={() => setCourseTag(slug)}>{slug || 'General'}</button>
                ))}
                {tagReqs.length > 0 && (
                  <>
                    <button type="button" className="chip" aria-expanded={showReqs} onClick={() => setShowReqs(v => !v)}>Requirements <ChevronDown size={14} style={{ rotate: showReqs ? '180deg' : undefined }} /></button>
                    {(showReqs || tagReqs.includes(courseTag)) && tagReqs.map(slug => (
                      <button type="button" key={slug} className="chip" aria-pressed={courseTag === slug} onClick={() => setCourseTag(slug)}>{slug}</button>
                    ))}
                  </>
                )}
              </div>
            )}

            <div className={css.tools}>
              <label className={css.tool} data-on={!!imageFile}>
                <ImageIcon size={17} /> Photo
                <input type="file" accept="image/*" className="sr-only" disabled={posting} onChange={e => { void handleImagePick(e.target.files?.[0] || null); e.currentTarget.value = '' }} />
              </label>
              <label className={css.tool} data-on={pdfFiles.length > 0}>
                <FileText size={17} /> PDF
                <input type="file" accept="application/pdf,.pdf" multiple className="sr-only" disabled={posting} onChange={e => { handlePdfPick(e.target.files); e.currentTarget.value = '' }} />
              </label>
              <button type="button" className={css.tool} data-on={!!videoUrl || showVideoInput} aria-expanded={showVideoInput} disabled={posting} onClick={() => setShowVideoInput(v => !v)}>
                <Video size={17} /> Video
              </button>
              <Button icon={<Send size={15} />} loading={posting} disabled={!ready} onClick={submitPost} style={{ padding:'0 20px', minHeight:42 }}>
                {uploading || (posting ? 'Posting' : authLoading || free ? 'Post' : 'Send for approval')}
              </Button>
            </div>
            {!authLoading && user && !free && (
              <p className={css.note}>
                <Hourglass size={14} /> An admin reads your post first. Then everyone {target ? `in ${target}` : 'here'} can see it and share it outside the site.
              </p>
            )}
          </div>
        </div>

        {isAdmin && <PostReview course={courseFilter} onImage={setLightbox} onDone={loadPosts} />}

        {/* My posts that nobody else can see yet: one line, so they never push the feed away */}
        {mine.length > 0 && (
          <section className={css.mine} data-refused={refusedCount || undefined} aria-label="Your posts in review">
            <button type="button" className={css.mineHead} data-flat aria-expanded={showMine} onClick={() => setShowMine(v => !v)}>
              <Hourglass size={17} />
              <span>Your posts in review <small>{[waitingCount && `${waitingCount} waiting`, refusedCount && `${refusedCount} not approved`].filter(Boolean).join(' · ')}</small></span>
              <ChevronDown size={17} />
            </button>
            {showMine && mine.map(post => {
              const waiting = post.status === 'pending'
              return (
                <div key={post.id} id={`post-${post.id}`} className={css.mineItem}>
                  <div className={css.state} style={{ color: waiting ? '#f7b23b' : '#ff8a8a' }}>
                    {waiting ? <Hourglass size={15} /> : <CircleSlash size={15} />}
                    {waiting ? 'Waiting for approval' : 'Not approved'}
                  </div>
                  <p className={css.stateNote}>
                    {waiting ? `Sent ${timeAgo(post.updated_at || post.created_at)}${timeAgo(post.updated_at || post.created_at) === 'now' ? '' : ' ago'}. Only you and the admins see this.`
                      : <>{post.review_note ? <>Reason: <bdi>{post.review_note}</bdi>. </> : null}Change the text to send it again, or delete it.</>}
                  </p>
                  {editingPost === post.id ? <EditBox post={post} checked={!postsFreely(post.course_tag || '')} onClose={() => setEditingPost(null)} onSaved={loadPosts} />
                    : post.content && <div className={css.words}><RichLines text={post.content} /></div>}
                  <PostMedia post={post} onImage={setLightbox} />
                  {editingPost !== post.id && (
                    <div className={css.row}>
                      <Button size="sm" variant="subtle" icon={<Pencil size={15} />} onClick={() => setEditingPost(post.id)}>Edit</Button>
                      <Button size="sm" variant="subtle" icon={<Trash2 size={15} />} style={{ color:'#ff8a8a' }}
                        onClick={() => setAsk({ title:'Delete this post?', text:'The post and its files are removed. This cannot be undone.', yes:'Delete', run: () => void deletePost(post) })}>Delete</Button>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        )}

        {/* Feed */}
        {loading ? (
          <div className={css.feed} role="status" aria-label="Loading">
            {[0,1,2].map(i => (
              <div key={i} className={css.card} style={{ opacity: 1 - i * .25 }}>
                <div style={{ display:'flex', gap:12, marginBottom:16 }}>
                  <div className="skeleton" style={{ width:44, height:44, borderRadius:'50%' }} />
                  <div style={{ flex:1, paddingTop:4 }}>
                    <div className="skeleton" style={{ width:'40%', height:12, borderRadius:6, marginBottom:9 }} />
                    <div className="skeleton" style={{ width:'25%', height:10, borderRadius:6 }} />
                  </div>
                </div>
                <div className="skeleton" style={{ width:'92%', height:12, borderRadius:6, marginBottom:9 }} />
                <div className="skeleton" style={{ width:'68%', height:12, borderRadius:6 }} />
              </div>
            ))}
          </div>
        ) : loadError && posts.length === 0 ? (
          <EmptyState icon={<WifiOff size={28} />} title="Couldn’t load the feed" description="Check your connection."
            action={<Button size="sm" onClick={() => { setLoading(true); loadPosts() }}>Try again</Button>} />
        ) : posts.length === 0 ? (
          <EmptyState icon={<MessageCircle size={28} />} title="No posts yet"
            description={courseFilter ? `Ask the first question about ${courseFilter}.` : 'Be the first to share something.'} />
        ) : (
          <div className={css.feed}>
            {posts.map(post => (
              <PostItem key={post.id} post={post} me={user?.id} isStaff={isStaff} checked={!postsFreely(post.course_tag || '')}
                linked={linkedId === post.id} onImage={setLightbox} patch={change => patchPost(post.id, change)} reload={loadPosts} onDelete={deletePost} />
            ))}
            {hasMore && (
              <Button variant="subtle" className={css.older} loading={older} onClick={() => { setOlder(true); setLimit(l => l + PAGE) }}>Show older posts</Button>
            )}
          </div>
        )}
      </main>

      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
      {/* CommandPalette is rendered by SiteNav */}
    </>
  )
}
