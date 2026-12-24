// university-code — mails a six-digit code to the university address that a signed-in person typed. Typing the code
// back (finish_university_code) proves the mailbox is theirs. The limits, the code and its hash live in the database;
// this only sends. The mail has no link on purpose: the university tells students not to press links from outside.
import { createClient } from 'jsr:@supabase/supabase-js@2'

const BREVO_API_KEY = Deno.env.get('BREVO_API_KEY') ?? ''
const SENDER_EMAIL = Deno.env.get('BREVO_SENDER_EMAIL') ?? ''
const SENDER_NAME = Deno.env.get('BREVO_SENDER_NAME') ?? 'AIU Vanguard'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region' }
const reply = (result: string, status = 200) =>
  new Response(JSON.stringify({ result }), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const SAY = 'Somebody asked to add this e-mail to an account on AIU Vanguard, the study website for AIU students. If it was you, type the code there. It works for 15 minutes.'
const WARN = 'If it was not you, ignore this message and give the code to nobody. We never ask for your password.'
const WARN_AR = 'لو مش إنت اللي طلبته، سيب الرسالة ومتديش الكود لحد. إحنا عمرنا ما هنطلب منك الباسورد.'

const html = (code: string) => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#f4f4f6;font-family:Arial,Helvetica,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 12px"><tr><td align="center">
    <table width="440" cellpadding="0" cellspacing="0" style="max-width:100%;background:#ffffff;border:1px solid #e2e2e8;border-radius:14px">
      <tr><td style="padding:24px 28px 6px;font-size:18px;font-weight:bold;color:#17171c">AIU <span style="color:#c81e42">Vanguard</span></td></tr>
      <tr><td style="padding:6px 28px;color:#33333d;font-size:15px;line-height:1.6">${SAY}</td></tr>
      <tr><td align="center" style="padding:14px 28px;font-size:32px;font-weight:bold;letter-spacing:7px;color:#17171c">${code}</td></tr>
      <tr><td style="padding:6px 28px 4px;color:#5c5c68;font-size:13px;line-height:1.6">${WARN}</td></tr>
      <tr><td dir="rtl" style="padding:4px 28px 24px;color:#5c5c68;font-size:13px;line-height:1.8">${WARN_AR}</td></tr>
    </table>
  </td></tr></table></body></html>`

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: { user } } = await admin.auth.getUser(jwt)
    if (!user) return reply('signed_out', 401)

    const { email } = await req.json().catch(() => ({}))
    if (typeof email !== 'string' || email.length > 200) return reply('not_university')

    const { data, error } = await admin.rpc('start_university_code', { p_user: user.id, p_email: email })
    if (error) { console.error('[university-code] could not start', error.message); return reply('error', 500) }
    if (data.result !== 'sent') return reply(data.result)

    // A code that did not go out must not make the person wait, and the owner hears about it once a day.
    const failed = async (reason: string, everyone = true) => {
      console.error('[university-code] not sent', reason)
      await admin.rpc('cancel_university_code', { p_user: user.id })
      if (everyone) await admin.rpc('notify_email_down', { p_reason: reason })
      return reply('not_sent')
    }
    if (!BREVO_API_KEY || !SENDER_EMAIL) return await failed('config')

    const send = () => fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        sender: { name: SENDER_NAME, email: SENDER_EMAIL },
        to: [{ email: data.email }],
        subject: `${data.code} is your AIU Vanguard code`,
        htmlContent: html(data.code),
        textContent: `${SAY}\n\n${data.code}\n\n${WARN}\n${WARN_AR}`,
      }),
    })
    let res: Response
    try {
      res = await send()
      // 429 = many mails left in the same moment. Two short tries more; the person is looking at the button.
      for (const wait of [1500, 4000]) {
        if (res.status !== 429) break
        await res.body?.cancel()
        await new Promise((r) => setTimeout(r, wait))
        res = await send()
      }
    } catch (e) { return await failed(String(e).slice(0, 40), false) }
    if (!res.ok) {
      const why = (await res.text()).slice(0, 300)
      // 400 = this one address was refused; every other refusal, or one about our sender, stops them all.
      return await failed(/unrecognised IP/i.test(why) ? 'ip' : String(res.status), res.status !== 400 || /sender/i.test(why))
    }
    return reply('sent')
  } catch (e) {
    console.error('[university-code] error', String(e).slice(0, 300))
    return reply('error', 500)
  }
})
