// notify-email — called by the on_notification_email database trigger. Sends one notification by
// e-mail through Brevo and records what happened in notifications.email_status.
// Security: secrets come from env only; the call is protected by a shared secret; it accepts only a
// notification id and looks everything up itself, so it can only e-mail the rightful recipient, once.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void }

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const BREVO_API_KEY = Deno.env.get('BREVO_API_KEY') ?? ''
const SENDER_EMAIL = Deno.env.get('BREVO_SENDER_EMAIL') ?? ''
const SENDER_NAME = Deno.env.get('BREVO_SENDER_NAME') ?? 'AIU Vanguard'
const APP = 'https://aiu-hub.vercel.app'

// Same rule as the Settings page: what the mail service would refuse is not an address.
const isEmail = (s: string) => /^[\w.+%'-]+@[a-z\d-]+(\.[a-z\d-]+)+$/i.test(s) && !/\.\.|^\.|\.@/.test(s)
const esc = (s: string) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string))

interface Row {
  id: string; user_id: string; actor_id: string | null; type: string; meta: string | null
  email_sent_at: string | null; conversation_id: string | null; post_id: string | null
  post: { course_tag: string | null } | null; actor: { full_name: string | null } | null
}

// People choose their own name and it lands in the subject: no links, no line breaks, not a whole advert.
const plain = (s: string) => s.replace(/\S*(:\/\/|www\.)\S*/gi, '').replace(/\.(?=\S)/g, '. ').replace(/\s+/g, ' ').trim().slice(0, 40)

function content(n: Row) {
  const actor = plain(n.actor?.full_name ?? '') || 'AIU Vanguard'
  const course = String(n.meta ?? n.post?.course_tag ?? '')
  const base = `${APP}/courses/${encodeURIComponent(course.toLowerCase())}`
  switch (n.type) {
    case 'message':
      if (n.meta === 'ai_credit') return { subject: 'The paid AI credit has run out', line: 'The paid AI credit has run out. The site is answering with the free AI until you top it up.', cta: 'Top up', href: 'https://platform.claude.com/settings/billing' }
      return { subject: `${actor} sent you a message`, line: `${actor} sent you a new message on AIU Vanguard.`, cta: 'Open the chat', href: n.conversation_id ? `${APP}/messages?c=${n.conversation_id}` : `${APP}/messages` }
    case 'post': return { subject: course ? `New post in ${course}` : `${actor} shared a new post`, line: course ? `${actor} shared a new post in the ${course} community.` : `${actor} shared a new post in the AIU Vanguard community.`, cta: 'Read the post', href: `${APP}/community${course ? `/${encodeURIComponent(course)}` : ''}#post-${n.post_id}` }
    case 'post_pending': return { subject: 'A post is waiting for your approval', line: `${actor} wrote a post in the community${course ? ` (${course})` : ''}. Nobody can see it until you or another admin approves it.`, cta: 'Read and decide', href: `${APP}/community#review` }
    case 'material': return { subject: `New material in ${course}`, line: `${actor} added new course material in ${course}.`, cta: 'View course', href: `${base}/modules` }
    case 'assignment': return { subject: `New assignment in ${course}`, line: `${actor} posted a new assignment in ${course}.`, cta: 'View assignment', href: `${base}/assignments` }
    case 'grade_released': return { subject: `Your grade in ${course} is out`, line: `Your grade in ${course} has been released.`, cta: 'View grade', href: `${base}/assignments` }
    case 'new_course': return { subject: `New course: ${course}`, line: `${course} is now open for enrollment on AIU Vanguard.`, cta: 'Open the course', href: `${APP}/courses/${encodeURIComponent(course.split(':')[0].trim().toLowerCase())}` }
    case 'new_semester': return { subject: `New semester: ${course}`, line: `${course} was added to AIU Vanguard. Open it to see its courses.`, cta: 'See the courses', href: `${APP}/courses` }
    case 'promotion': return { subject: `You've been promoted \u{1F389}`, line: `Your role on AIU Vanguard is now ${course ? course[0].toUpperCase() + course.slice(1) : 'a new one'}.`, cta: 'Open dashboard', href: `${APP}/dashboard` }
    case 'teach_approved': return { subject: `Your request to teach ${course} was approved`, line: `Your request to teach ${course} was approved.`, cta: 'Open dashboard', href: `${APP}/dashboard` }
    case 'teach_rejected': return { subject: `Update on your request to teach ${course}`, line: `Your request to teach ${course} was declined.`, cta: 'Open dashboard', href: `${APP}/dashboard` }
    case 'course_assigned':
      // No actor = a course or semester was published for everyone, nobody was "assigned".
      if (!n.actor_id) return { subject: `New on AIU Vanguard: ${course}`, line: `${course} is now available on AIU Vanguard.`, cta: 'Open dashboard', href: `${APP}/dashboard` }
      return { subject: `You were assigned to ${course}`, line: `${actor} assigned you to ${course}.`, cta: 'Open dashboard', href: `${APP}/dashboard` }
    default: return null
  }
}

function html(name: string, line: string, cta: string, href: string) {
  return `<!doctype html><html><body style="margin:0;background:#0b0b0e;font-family:Arial,Helvetica,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0e;padding:32px 0"><tr><td align="center">
    <table width="460" cellpadding="0" cellspacing="0" style="background:#141418;border:1px solid #26262e;border-radius:16px;overflow:hidden">
      <tr><td style="padding:26px 30px 8px"><span style="font-size:19px;font-weight:800;color:#f4f3f6">AIU <span style="color:#e0264b">Vanguard</span></span></td></tr>
      <tr><td style="padding:6px 30px 4px;color:#c9c9d2;font-size:15px">Hi ${esc(name || 'there')},</td></tr>
      <tr><td style="padding:6px 30px 20px;color:#e8e8ee;font-size:16px;line-height:1.6">${esc(line)}</td></tr>
      <tr><td style="padding:0 30px 28px"><a href="${esc(href)}" style="display:inline-block;background:#e0264b;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px">${esc(cta)} →</a></td></tr>
      <tr><td style="padding:16px 30px;border-top:1px solid #26262e;color:#6b6b76;font-size:12px;line-height:1.6">You're getting this because email notifications are on for your AIU Vanguard account. Turn them off anytime in Settings.</td></tr>
    </table>
  </td></tr></table></body></html>`
}

// A new course = an e-mail to everybody in the same second, and Brevo answers part of them with 429. Each of those
// waits (about 3, 10, then 20 seconds or as long as Brevo says, at its own random moment) and asks again. Only after
// 429: then nothing was sent, so nobody gets the same e-mail twice. All of it stays under a minute: notify_message()
// trusts a 'queued' row for one minute, and the server itself lives 150 seconds.
async function deliver(message: unknown): Promise<Response> {
  const send = () => fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
    body: JSON.stringify(message),
  })
  const end = Date.now() + 50_000
  let res = await send()
  for (const usual of [3, 10, 20]) {
    if (res.status !== 429) break
    const told = Number(res.headers.get('x-sib-ratelimit-reset') ?? res.headers.get('retry-after')) || 0
    const wait = told > usual ? told * (1 + Math.random() / 4) : usual * (0.5 + Math.random())
    if (Date.now() + wait * 1000 > end) break
    await res.body?.cancel()
    await new Promise((r) => setTimeout(r, wait * 1000))
    res = await send()
  }
  return res
}

Deno.serve(async (req: Request) => {
  try {
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE)

    // 1) verify the webhook secret (defense-in-depth on top of the id-only design)
    const provided = req.headers.get('x-webhook-secret') ?? ''
    const { data: expected } = await admin.rpc('internal_config', { p_key: 'email_webhook_secret' })
    if (!expected || provided !== expected) return new Response('forbidden', { status: 403 })

    const { id } = await req.json().catch(() => ({ id: null }))
    if (!id) return new Response('no id', { status: 400 })

    // The database hangs up after 5 seconds, so it gets its answer now and the work goes on behind it.
    EdgeRuntime.waitUntil(handle(admin, id))
    return new Response('accepted', { status: 202 })
  } catch (e) {
    console.error('[notify-email] error', String(e).slice(0, 300))
    return new Response('error', { status: 500 })
  }
})

async function handle(admin: SupabaseClient, id: string): Promise<void> {
  try {
    // 2) load the notification (+ actor name, course tag)
    const { data } = await admin.from('notifications')
      .select('id, user_id, actor_id, type, meta, email_sent_at, conversation_id, post_id, post:post_id(course_tag), actor:actor_id(full_name)')
      .eq('id', id).maybeSingle()
    const n = data as unknown as Row | null
    if (!n) return
    if (n.email_sent_at) return

    const done = (status: 'sent' | 'no_address' | 'off') =>
      admin.from('notifications').update({ email_sent_at: new Date().toISOString(), email_status: status }).eq('id', id)

    // A failure must be loud: mark the row and, unless only this one address is bad, tell the owner in
    // the bell (the database keeps it to once a day for each reason, also when many e-mails fail at the same moment).
    const failed = async (reason: string, everyone = true) => {
      await admin.from('notifications').update({ email_status: 'failed' }).eq('id', id)
      if (everyone) await admin.rpc('notify_email_down', { p_reason: reason })
    }

    // 3) recipient: settings toggle + deliverable email (contact_email > real Google email > skip)
    const { data: prof } = await admin.from('profiles').select('full_name, settings').eq('id', n.user_id).single()
    if (prof?.settings && prof.settings.emailNotifications === false) { await done('off'); return }
    const { data: priv } = await admin.from('user_private').select('contact_email').eq('user_id', n.user_id).maybeSingle()
    const { data: authUser } = await admin.auth.admin.getUserById(n.user_id)
    const authEmail = authUser?.user?.email ?? ''
    let to = ''
    if (priv?.contact_email && isEmail(priv.contact_email)) to = priv.contact_email
    else if (authEmail && isEmail(authEmail) && !authEmail.toLowerCase().endsWith('@aiu.edu.eg')) to = authEmail
    if (!to) { await done('no_address'); return }

    // 4) build + send
    const c = content(n)
    if (!c) return
    if (!BREVO_API_KEY || !SENDER_EMAIL) {
      console.error('[notify-email] MISSING CONFIG', { hasKey: !!BREVO_API_KEY, hasSender: !!SENDER_EMAIL })
      await failed('config')
      return
    }

    let res: Response
    try {
      res = await deliver({
        sender: { name: SENDER_NAME, email: SENDER_EMAIL },
        to: [{ email: to, name: prof?.full_name || undefined }],
        subject: c.subject,
        htmlContent: html(prof?.full_name || '', c.line, c.cta, c.href),
      })
    } catch (e) {
      console.error('[notify-email] no answer from brevo', String(e).slice(0, 200))
      await failed('network')
      return
    }
    if (!res.ok) {
      const bodyText = (await res.text()).slice(0, 300)
      console.error('[notify-email] brevo failed', res.status, bodyText)
      // 400 = this message was refused (a bad recipient); every other refusal, or one about our sender, stops them all.
      await failed(/unrecognised IP/i.test(bodyText) ? 'ip' : String(res.status), res.status !== 400 || /sender/i.test(bodyText))
      return
    }
    await done('sent')
    console.log('[notify-email] sent', n.type)
  } catch (e) {
    console.error('[notify-email] error', String(e).slice(0, 300))
  }
}
