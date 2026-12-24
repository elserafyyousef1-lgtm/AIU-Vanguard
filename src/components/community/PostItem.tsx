'use client'
// src/components/community/PostItem.tsx — one post of the feed with its menu, likes and comments.
// Likes change on the screen first and are saved right after; if saving fails they go back.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Copy, Heart, Loader2, MessageCircle, MessageSquare, MoreHorizontal, Pencil, Send, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { createClient } from '@/lib/supabase/client'
import { openConversation } from '@/lib/chat'
import { COURSES } from '@/lib/data/courses'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { Confirm, type Ask } from '@/components/ui/Confirm'
import { Dropdown, type DropdownItem } from '@/components/ui/Dropdown'
import { PostMedia, RichLines, fullTime, roleBadge, timeAgo } from './parts'
import { ShareButton } from './ShareButton'
import css from './community.module.css'

/** A text box that is as tall as its text. */
const grow = (el: HTMLTextAreaElement | null, max: number) => {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight + 2, max) + 'px'
}

export function RoleTag({ role }: { role?: string | null }) {
  const b = role === 'student' ? null : roleBadge(role)            // most people here are students: only the others stand out
  return b && <span className={css.badge} style={{ '--c': b.color } as React.CSSProperties}>{b.label}</span>
}

/** Change the words of a post. A student's new text is read by an admin again. */
export function EditBox({ post, checked, onClose, onSaved }: { post: any; checked: boolean; onClose: () => void; onSaved: () => void }) {
  const before = (post.content || '').trim()
  const [text, setText] = useState<string>(post.content || '')
  const [saving, setSaving] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => grow(box.current, window.innerHeight * .6), [text])
  useEffect(() => { const b = box.current; b?.focus(); b?.setSelectionRange(b.value.length, b.value.length) }, [])
  const hasMedia = !!(post.image_url || post.video_url || post.file_url || post.file_urls?.length)

  const save = async () => {
    setSaving(true)
    const { data, error } = await createClient().from('posts').update({ content: text.trim() }).eq('id', post.id).select('status').single()
    setSaving(false)
    if (error) { toast.error(error.code === 'P0001' ? error.message : 'Could not save changes.'); return }
    if (data?.status === 'pending') toast.success('Saved. The admins will check it again.', { duration: 6000 })
    else toast.success('Post updated.')
    onClose(); onSaved()
  }
  return (
    <div className={css.edit}>
      <textarea ref={box} value={text} onChange={e => setText(e.target.value)} maxLength={5000} dir="auto" aria-label="Edit post" />
      {checked && <p>An admin checks the new text before others see the post again.</p>}
      <div className={css.row}>
        <Button size="sm" icon={<Check size={15} />} loading={saving} disabled={text.trim() === before || (!text.trim() && !hasMedia)} onClick={save}>
          {post.status && post.status !== 'published' ? 'Send again' : 'Save'}
        </Button>
        <Button size="sm" variant="subtle" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  )
}

function Words({ text, whole }: { text: string; whole: boolean }) {
  const [open, setOpen] = useState(whole)
  const [long, setLong] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (whole) setOpen(true) }, [whole])
  useLayoutEffect(() => {
    const el = ref.current
    if (el) setLong(el.scrollHeight > parseFloat(getComputedStyle(el).fontSize) * 17 + 60)   // not worth a button for two more lines
  }, [text])
  const cut = long && !open
  return (
    <>
      <div ref={ref} className={css.words} data-cut={cut || undefined}><RichLines text={text} /></div>
      {cut && <button type="button" className={`btn-link ${css.more}`} onClick={() => setOpen(true)}>Read more</button>}
    </>
  )
}

export function PostItem({ post, me, isStaff, checked, linked, onImage, patch, reload, onDelete }: {
  post: any
  me?: string
  isStaff: boolean
  checked: boolean                            // an edit of this post goes to an admin first
  linked: boolean                             // somebody came here for this very post
  onImage: (url: string) => void
  patch: (change: (post: any) => any) => void // change this post on the screen
  reload: () => void
  onDelete: (post: any) => void
}) {
  const router = useRouter()
  const supabase = createClient()
  const [editing, setEditing] = useState(false)
  const [showComments, setShowComments] = useState(false)
  const [openReplies, setOpenReplies] = useState<Record<string, boolean>>({})
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const saving = useRef(new Set<string>())     // hearts being saved: a second tap waits for the first
  useLayoutEffect(() => grow(field.current, 130), [draft, showComments])

  const comments: any[] = [...(post.comments || [])].sort((a, b) => a.created_at < b.created_at ? -1 : 1)
  const byId: Record<string, any> = Object.fromEntries(comments.map(c => [c.id, c]))
  // An answer to an answer belongs to the same conversation, so every one goes under the comment it started from.
  const rootOf = (c: any) => { let x = c; for (let i = 0; i < 50 && x.reply_to && byId[x.reply_to]; i++) x = byId[x.reply_to]; return x }
  const threads = comments.filter(c => rootOf(c) === c).map(top => ({ top, replies: comments.filter(c => c !== top && rootOf(c) === top) }))

  // A notification or a shared link leads to the conversation, not to a closed post.
  useEffect(() => {
    if (!linked || !comments.length) return
    setShowComments(true)
    if (comments.length <= 12) setOpenReplies(Object.fromEntries(threads.map(t => [t.top.id, true])))
  }, [linked])   // eslint-disable-line react-hooks/exhaustive-deps

  const liked = !!post.post_likes?.some((l: any) => l.user_id === me)
  const likes = post.post_likes?.length || 0

  const heart = async (key: string, table: 'post_likes' | 'comment_likes', row: Record<string, string>, on: boolean, show: (on: boolean) => void) => {
    if (!me) { toast.error('Please login'); return }
    if (saving.current.has(key)) return
    saving.current.add(key)
    show(!on)
    const { error } = on ? await supabase.from(table).delete().match(row) : await supabase.from(table).insert(row)
    saving.current.delete(key)
    if (error && error.code !== '23505') { show(on); toast.error('Could not save your like. Please try again.') }   // 23505 = it is saved already
  }
  const flip = (list: any[] | undefined, on: boolean) => {
    const rest = (list || []).filter((l: any) => l.user_id !== me)
    return on ? [...rest, { user_id: me }] : rest
  }
  const likePost = () => heart(post.id, 'post_likes', { post_id: post.id, user_id: me! }, liked,
    on => patch(p => ({ ...p, post_likes: flip(p.post_likes, on) })))
  const likeComment = (c: any, on: boolean) => heart(c.id, 'comment_likes', { comment_id: c.id, user_id: me! }, on,
    now => patch(p => ({ ...p, comments: p.comments.map((x: any) => x.id === c.id ? { ...x, comment_likes: flip(x.comment_likes, now) } : x) })))

  const sendComment = async () => {
    const text = draft.trim()
    if (!text || sending) return
    if (!me) { toast.error('Please login to comment'); return }
    setSending(true)
    const { error } = await supabase.from('comments').insert({ post_id: post.id, user_id: me, content: text, reply_to: replyTo?.id || null })
    setSending(false)
    if (error) { toast.error('Could not post comment.'); return }
    const parent = replyTo && byId[replyTo.id]
    if (parent) setOpenReplies(o => ({ ...o, [rootOf(parent).id]: true }))
    setDraft(now => now.trim() === text ? '' : now)
    setReplyTo(null)
    reload()
  }
  const deleteComment = async (id: string) => {
    const { error } = await supabase.from('comments').delete().eq('id', id)
    if (error) { toast.error('Could not delete the comment.'); return }
    reload()
  }
  const answer = (c: any) => {
    setReplyTo({ id: c.id, name: c.profiles?.full_name || 'User' })
    // Inside the tap itself, or an iPhone does not open its keyboard.
    field.current?.focus({ preventScroll: true })
    field.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  const author = post.profiles?.full_name || 'User'
  const first = author.trim().split(/\s+/)[0]
  const own = post.user_id === me
  const menu: DropdownItem[] = [
    ...(own ? [{ label: 'Edit', icon: <Pencil size={16} />, onClick: () => setEditing(true) }] : []),
    ...(!own && me ? [{ label: `Message ${first}`, icon: <MessageSquare size={16} />, onClick: async () => {
      const { id, error } = await openConversation(supabase, me, post.user_id)
      if (id) router.push(`/messages?c=${id}`); else toast.error(error || 'Could not start the conversation.')
    } }] : []),
    ...(post.content ? [{ label: 'Copy text', icon: <Copy size={16} />, onClick: async () => {
      try { await navigator.clipboard.writeText(post.content); toast.success('Copied.') } catch { toast.error('Your browser did not allow copying.') }
    } }] : []),
    ...(own || isStaff ? [{ label: 'Delete', icon: <Trash2 size={16} />, danger: true, onClick: () => setAsk({
      title: 'Delete this post?', text: 'The post, its files and its comments are removed for everyone. This cannot be undone.', yes: 'Delete', run: () => onDelete(post) }) }] : []),
  ]
  const course = post.course_tag ? COURSES[post.course_tag] : null
  const posted = post.published_at || post.created_at

  const one = (c: any, reply: boolean) => {
    const on = !!c.comment_likes?.some((l: any) => l.user_id === me), n = c.comment_likes?.length || 0
    const to = c.reply_to && byId[c.reply_to] !== rootOf(c) ? (byId[c.reply_to]?.profiles?.full_name || 'a comment') : null
    return (
      <div key={c.id} className={css.comment} data-reply={reply || undefined}>
        <Link href={`/profile/${c.user_id}`} aria-label={c.profiles?.full_name || 'User'} style={{ flexShrink: 0, height: 'fit-content', textDecoration: 'none' }}>
          <Avatar name={c.profiles?.full_name} url={c.profiles?.avatar_url} size={reply ? 28 : 34} />
        </Link>
        <div>
          <div className={css.said}>
            <div className={css.nameLine}>
              <Link href={`/profile/${c.user_id}`} className={css.name}><bdi>{c.profiles?.full_name || 'User'}</bdi></Link>
              <RoleTag role={c.profiles?.role} />
            </div>
            {to && <div className={css.to}>Replying to <bdi>{to}</bdi></div>}
            <p><RichLines text={c.content} /></p>
          </div>
          <div className={css.under}>
            <time dateTime={c.created_at} title={fullTime(c.created_at)}>{timeAgo(c.created_at)}</time>
            <button type="button" onClick={() => likeComment(c, on)} aria-pressed={on} aria-label={n ? `Like, ${n}` : 'Like'}><Heart size={15} fill={on ? 'currentColor' : 'none'} />{n > 0 && n}</button>
            {me && <button type="button" onClick={() => answer(c)}>Reply</button>}
            {(c.user_id === me || isStaff) && (
              <button type="button" aria-label="Delete comment" title="Delete" style={{ color: 'var(--t3)' }}
                onClick={() => setAsk({ title: 'Delete this comment?', text: 'It is removed for everyone. This cannot be undone.', yes: 'Delete', run: () => void deleteComment(c.id) })}><Trash2 size={15} /></button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <article id={`post-${post.id}`} className={`${css.card} ${css.post}`} data-linked={linked || undefined}>
      <div className={css.author}>
        <Link href={`/profile/${post.user_id}`} aria-label={author} style={{ flexShrink: 0, textDecoration: 'none' }}><Avatar name={author} url={post.profiles?.avatar_url} /></Link>
        <div>
          <div className={css.nameLine}>
            <Link href={`/profile/${post.user_id}`} className={css.name}><bdi>{author}</bdi></Link>
            <RoleTag role={post.profiles?.role} />
          </div>
          <div className={css.when}>
            {post.profiles?.role === 'student' && 'Student · '}
            <time dateTime={posted} title={fullTime(posted)}>{timeAgo(posted)}</time>
            {course && <span style={{ color: course.color }}> · {course.code}</span>}
          </div>
        </div>
        {menu.length > 0 && <Dropdown trigger={<MoreHorizontal size={19} />} triggerClassName="icon-btn" ariaLabel="Post options" items={menu} />}
      </div>

      {editing ? <EditBox post={post} checked={checked} onClose={() => setEditing(false)} onSaved={reload} />
        : post.content && <Words text={post.content} whole={linked} />}
      <PostMedia post={post} onImage={onImage} />

      <div className={css.actions}>
        <button type="button" className={css.act} onClick={likePost} aria-pressed={liked} aria-label={`Like, ${likes}`}>
          <Heart size={19} fill={liked ? 'currentColor' : 'none'} /> {likes || 'Like'}
        </button>
        <button type="button" className={css.act} onClick={() => setShowComments(o => !o)} aria-expanded={showComments} aria-label={`Comments, ${comments.length}`}>
          <MessageCircle size={19} /> {comments.length || 'Comment'}
        </button>
        <ShareButton id={post.id} author={post.profiles?.role === 'student' ? first : author} text={post.content} />
      </div>

      {showComments && (
        <div className={css.comments}>
          {threads.map(({ top, replies }) => (
            <div key={top.id}>
              {one(top, false)}
              {replies.length > 0 && (
                <button type="button" className={`btn-link ${css.replies}`} aria-expanded={!!openReplies[top.id]} onClick={() => setOpenReplies(o => ({ ...o, [top.id]: !o[top.id] }))}>
                  {openReplies[top.id] ? 'Hide replies' : `View ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
                </button>
              )}
              {openReplies[top.id] && replies.map(r => one(r, true))}
            </div>
          ))}
          {me && (
            <div className={css.answer}>
              {replyTo && (
                <div className={css.answerTo}>
                  Replying to&nbsp;<bdi>{replyTo.name}</bdi>
                  <button type="button" className="icon-btn" aria-label="Cancel reply" onClick={() => setReplyTo(null)}><X size={16} /></button>
                </div>
              )}
              <div className={css.answerRow}>
                <textarea ref={field} value={draft} onChange={e => setDraft(e.target.value)} rows={1} maxLength={2000} dir="auto"
                  placeholder={comments.length ? 'Write a comment' : 'Write the first comment'} aria-label="Write a comment"
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(hover: hover)').matches) { e.preventDefault(); void sendComment() }
                  }} />
                <button type="button" className={css.send} aria-label="Send comment" disabled={!draft.trim() || sending} onMouseDown={e => e.preventDefault()} onClick={sendComment}>
                  {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </article>
  )
}
