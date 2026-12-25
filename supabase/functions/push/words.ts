// What each notification says on the phone. Same facts as the bell in the site (NotificationBell.tsx), but written for
// somebody who is not in the site: who it is from on the first line, the thing itself under it.
export interface Row {
  id: string; type: string; meta: string | null; at: string
  conversation: string | null; post: string | null; course: string | null
  actor: string | null; avatar: string | null; text: string | null; image: string | null; quiet: boolean | null
  devices: { endpoint: string; p256dh: string; auth: string }[] | null
}

const short = (s: string | null | undefined, max: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  const chars = [...t]
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : t
}
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

// What belongs together is one line in the list, the newest. A chat rings for every message; twenty files uploaded to
// a course, or ten likes on one post, ring once and the line just stays up to date.
function group(n: Row): { tag: string; again: boolean } {
  if (n.type === 'message' && n.conversation) return { tag: `chat-${n.conversation}`, again: true }
  if (n.type === 'material' || n.type === 'post_pending') return { tag: `${n.type}-${n.meta ?? ''}`, again: false }
  if (n.type === 'like' && n.post) return { tag: `like-${n.post}`, again: false }
  return { tag: n.id, again: true }
}

export function words(n: Row, app: string, files: string) {
  const who = short(n.actor, 40) || 'AIU Vanguard'
  const what = short(n.meta, 80)
  const text = short(n.text, 160)
  const course = (page = '') => what ? `/courses/${encodeURIComponent(what.split(':')[0].trim().toLowerCase())}${page}` : '/dashboard'
  const feed = `/community${n.course ? `/${encodeURIComponent(n.course)}` : ''}${n.post ? `#post-${n.post}` : ''}`

  const say = (): [title: string, body: string, url: string, button: string] => {
    switch (n.type) {
      case 'message': return n.meta === 'ai_credit'
        ? ['رصيد الـ AI المدفوع خلص', 'الموقع شغال على المجاني لحد ما تشحن.', '/dashboard', 'Open']
        : [who, text || 'Sent you a message', n.conversation ? `/messages?c=${n.conversation}` : '/messages', 'Reply']
      case 'post': case 'student_post': return [n.course ? `${who} · ${n.course}` : who, text || 'Shared a new post', feed, 'Read the post']
      case 'like': return [`${who} liked your post`, text, feed, 'See it']
      case 'comment': return [`${who} commented on your post`, text, feed, 'Reply']
      case 'reply': return [`${who} replied to you`, text, feed, 'Reply']
      case 'post_pending': return ['A post is waiting for you', `${who}: ${text}`, '/community#review', 'Read and decide']
      case 'post_approved': return ['Your post is live 🎉', text || 'Everyone can see it now.', feed, 'See it']
      case 'post_rejected': return ['Your post was not approved', what || text, '/community', 'Open']
      case 'material': return [`New material in ${what || 'your course'}`, `${who} added it. Open the course to see it.`, course('/modules'), 'Open']
      case 'assignment': return [`New assignment in ${what || 'your course'}`, `${who} posted it. Open it to see when it is due.`, course('/assignments'), 'Open']
      case 'grade_released': return [`Your grade in ${what || 'a course'} is out`, 'Open it to see how you did.', course('/assignments'), 'See my grade']
      case 'new_course': return ['New course', what, course(), 'Open']
      case 'new_semester': return ['New semester', what, '/courses', 'Open']
      case 'course_assigned': return n.actor ? [`You were assigned to ${what}`, `By ${who}.`, '/dashboard', 'Open'] : ['New on AIU Vanguard', what, '/dashboard', 'Open']
      case 'promotion': return ['Congratulations 🎉', `You are now ${cap(what) || 'in a new role'}.`, '/dashboard', 'Open']
      case 'role_changed': return ['Your role changed', `You are now ${cap(what) || 'Student'}.`, '/dashboard', 'Open']
      case 'teach_request': return [who, `Asked to teach ${what || 'a course'}.`, '/admin', 'Open']
      case 'teach_approved': return ['Request approved', `You can now teach ${what || 'the course'}.`, '/dashboard', 'Open']
      case 'teach_rejected': return ['Request declined', `Your request to teach ${what || 'the course'} was declined.`, '/dashboard', 'Open']
      case 'enroll_removed': return ['Your courses changed', `You were removed from ${what || 'a course'}.`, '/dashboard', 'Open']
      case 'enroll_moved': return ['Your courses changed', `You were moved to ${what || 'another course'}.`, '/dashboard', 'Open']
      case 'enroll_updated': return ['Your courses changed', `Your enrollment in ${what || 'a course'} was updated.`, '/dashboard', 'Open']
      case 'profile_updated': return ['Your account details were updated', `By ${who}.`, '/dashboard', 'Open']
      case 'security': return n.meta === 'ai_cap'
        ? ['The AI is busier than usual', 'The free AI answers until tomorrow.', '/dashboard', 'Open']
        : n.meta?.startsWith('google:')
        ? ['A Google account was connected', `${short(n.meta.slice(7), 60)} can now sign in to your account. Not yours? Disconnect it in Settings.`, '/settings', 'Check']
        : ['Your password was changed', 'If that was not you, tell the site owner now.', '/settings', 'Check']
      case 'spider_reply': return [who, `Answered the spider: ${what}`, '/dashboard#spider', 'Open']
      case 'university_mismatch': return ['A university account needs a look', `${who} connected ${what}, and it matches no student ID.`, '/admin/people', 'Open']
      case 'email_down': return ['إيميلات الموقع فيها مشكلة', 'افتح الإشعارات جوه الموقع وشوف السبب.', '/dashboard', 'Open']
      case 'system_update': return ['السيستم اتحدّث ✨', 'فيه حاجات جديدة في الموقع. دوس وشوفها.', '/updates', 'شوف الجديد']
      default: return ['AIU Vanguard', 'You have a new notification.', '/dashboard', 'Open']
    }
  }
  const [title, body, url, button] = say()
  const ours = (u: string | null) => (u?.startsWith(files) ? u : undefined)   // pictures from our own storage only
  const personal = ['message', 'post', 'student_post', 'like', 'comment', 'reply', 'spider_reply', 'teach_request'].includes(n.type) && n.meta !== 'ai_credit'
  return {
    id: n.id, title: short(title, 80), body, url, button, silent: !!n.quiet, at: Date.parse(n.at),
    // The person's photo for something a person did, our own icon for everything else.
    icon: (personal && ours(n.avatar)) || `${app}/icon-192.png`,
    image: ours(n.image),
    ...group(n),
  }
}
