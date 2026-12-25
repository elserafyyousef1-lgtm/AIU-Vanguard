// push — called by the on_notification_push database trigger. Shows notifications on the devices of people who
// installed the app, through the push service of their own browser. What reaches no device goes out by e-mail instead.
// Security: protected by a shared secret; it takes notification ids only and looks everything up itself; it posts only
// to the browsers' own push services; the text is encrypted for the one device it goes to and is never logged.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { lock, newKeys, signer } from './webpush.ts'
import { words, type Row } from './words.ts'

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void }

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const APP = 'https://aiu-hub.vercel.app'
const FILES = `${SUPABASE_URL}/storage/v1/object/public/`
// The same list as save_push_device() in the database.
const SERVICE = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|([a-z0-9-]+\.)?push\.apple\.com)$/

Deno.serve(async (req: Request) => {
  try {
    const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: expected } = await admin.rpc('internal_config', { p_key: 'email_webhook_secret' })
    if (!expected || req.headers.get('x-webhook-secret') !== expected) return new Response('forbidden', { status: 403 })

    const { ids } = await req.json().catch(() => ({ ids: null }))
    if (!Array.isArray(ids) || ids.length > 50 || !ids.every((i) => typeof i === 'string')) return new Response('no ids', { status: 400 })

    // The database hangs up after 5 seconds, so it gets its answer now and the work goes on behind it.
    EdgeRuntime.waitUntil(handle(admin, ids))
    return new Response('accepted', { status: 202 })
  } catch (e) {
    console.error('[push] error', String(e).slice(0, 300))
    return new Response('error', { status: 500 })
  }
})

async function handle(admin: SupabaseClient, ids: string[]): Promise<void> {
  const reached = new Set<string>(), gone: string[] = []
  try {
    let { data: keys } = await admin.rpc('push_keys')
    if (!keys?.private) {                        // the very first call: make our key pair and keep it in the database
      const made = await newKeys()
      keys = (await admin.rpc('push_keys', { p_public: made.public, p_private: made.private })).data
    }
    if (!ids.length) return
    const sign = await signer(keys, APP)
    const { data, error } = await admin.rpc('push_batch', { p_ids: ids })
    if (error) throw new Error(error.message)

    const count: Record<string, number> = {}
    await Promise.all((data as Row[]).flatMap((n) => {
      const say = words(n, APP, FILES), text = JSON.stringify(say)
      // What is one line in the list also arrives once, the newest, when the phone was off meanwhile.
      const topic = say.tag === n.id ? '' : say.tag.replace(/^chat-/, '').replace(/[^A-Za-z0-9]/g, '').slice(-32)
      return (n.devices ?? []).map(async (d) => {
        const status = await send(d, text, topic, sign).catch((e) => String(e?.name ?? 'error'))
        count[status] = (count[status] ?? 0) + 1
        if (typeof status === 'number' && status < 300) reached.add(n.id)
        if (status === 404 || status === 410) gone.push(d.endpoint)      // uninstalled, or notifications turned off there
      })
    }))
    console.log('[push]', ids.length, 'notifications, answers', JSON.stringify(count))
  } catch (e) {
    console.error('[push] error', String(e).slice(0, 300))
  } finally {
    const left = ids.filter((i) => !reached.has(i))
    if (left.length || gone.length) {
      const { error } = await admin.rpc('push_done', { p_gone: gone, p_undelivered: left })
      if (error) console.error('[push] could not hand over to e-mail', error.message)
    }
  }
}

async function send(d: { endpoint: string; p256dh: string; auth: string }, text: string, topic: string, sign: (e: string) => Promise<string>): Promise<number> {
  if (!SERVICE.test(new URL(d.endpoint).hostname)) return 404
  const post = async () => {
    const res = await fetch(d.endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: await sign(d.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
        TTL: '2419200',                          // a phone that is off gets it when it is back, up to four weeks later
        Urgency: 'high',                         // wake a sleeping phone, like any chat app
        ...(topic ? { Topic: topic } : {}),
      },
      body: await lock(text, d.p256dh, d.auth),
    })
    await res.body?.cancel()
    return res.status
  }
  const status = await post()
  if (status !== 429 && status < 500) return status
  await new Promise((r) => setTimeout(r, 2000 + Math.random() * 3000))
  return await post()
}
