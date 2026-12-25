// src/lib/push.ts — notifications of the installed app: they arrive in the phone's or the computer's own list, also
// while the site is closed, and take the place of the e-mails (supabase/migrations/20261225160000_app_notifications.sql).
// Offered only inside the installed app, and always with a tap: a browser refuses to be asked any other way.
import { createClient } from '@/lib/supabase/client'

export const PUSH_CLOSED = 'aiu-push-closed'   // the bar that offers them was closed, or they were switched off: do not ask again for a while
const ON = 'aiu-push'                 // who turned them on, on this device
const SAVED = 'aiu-push-saved'        // the sign-in and the day the database last heard from this device
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* private mode */ } }

/** Told to whoever shows a switch for it: the settings page and the bar above the menu. */
const changed = () => { window.dispatchEvent(new Event('aiu-push')) }

type Badged = Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
export type PushState = 'none' | 'blocked' | 'off' | 'on'

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export function pushState(uid: string): PushState {
  if (!pushSupported()) return 'none'
  if (Notification.permission === 'denied') return 'blocked'
  return Notification.permission === 'granted' && read(ON) === uid ? 'on' : 'off'
}

/** This device shows them by itself while the page is hidden, so the page stays quiet then. */
export const pushCovers = (uid: string | null) => !!uid && document.hidden && pushState(uid) === 'on'

const registration = async () => {
  const r = await navigator.serviceWorker.getRegistration()
  return r?.active ? r : navigator.serviceWorker.ready
}

async function subscribe(): Promise<PushSubscription> {
  const supabase = createClient()
  const reg = await registration()
  const { data: key } = await supabase.rpc('push_key')
  if (!key) throw new Error('no key')
  const raw = Uint8Array.from(atob((key as string).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
  const old = await reg.pushManager.getSubscription()
  const now = old?.options.applicationServerKey
  if (old && now && String(new Uint8Array(now)) !== String(raw)) await old.unsubscribe()   // made with another key: useless
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw })
}

async function save(sub: PushSubscription) {
  const { keys } = sub.toJSON()
  const { error } = await createClient().rpc('save_push_device', { p_endpoint: sub.endpoint, p_p256dh: keys?.p256dh, p_auth: keys?.auth })
  if (error) throw error
}

/** Call it from the tap itself: the permission window opens only then. */
export async function turnOnPush(uid: string): Promise<PushState> {
  if (!pushSupported()) return 'none'
  const answer = await Notification.requestPermission()
  if (answer !== 'granted') { changed(); return answer === 'denied' ? 'blocked' : 'off' }
  await save(await subscribe())
  write(ON, uid); changed()
  // Seeing the first one is the proof that it works.
  const reg = await registration()
  await reg.showNotification('الإشعارات شغالة ✨', { body: 'أي حاجة جديدة هتوصلك هنا على طول.', icon: '/icon-192.png', badge: '/badge-96.png', tag: 'aiu-on', dir: 'rtl' }).catch(() => {})
  return 'on'
}

/** Also on signing out: the next person on this device must not get the last one's messages. */
export async function turnOffPush() {
  write(ON, null); write(SAVED, null); changed()
  if (!pushSupported()) return
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    for (const n of await reg?.getNotifications() ?? []) n.close()       // what already arrived leaves the list too
    ;(navigator as Badged).clearAppBadge?.()?.catch(() => {})
    if (!sub) return
    await createClient().rpc('remove_push_device', { p_endpoint: sub.endpoint })
    await sub.unsubscribe()
  } catch (e) { console.warn('[push]', e) }
}

/** Once a day, and after every new sign-in: this device is still in use, and still belongs to this person. */
export async function refreshPush(uid: string) {
  const who = read(ON)
  if (!who || !pushSupported()) return
  if (who !== uid) { await turnOffPush(); return }          // somebody else signed in here
  if (Notification.permission !== 'granted') return
  try {
    const { data: { session } } = await createClient().auth.getSession()
    if (session?.user.id !== uid) return
    const claims = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    const stamp = `${claims.session_id}|${new Date().toDateString()}`
    if (read(SAVED) === stamp) return
    await save(await subscribe())
    write(SAVED, stamp)
  } catch (e) { console.warn('[push]', e) }                 // tried again the next time the app opens
}

/** What was read inside the site also leaves the phone's list, and the number on the app's icon follows. */
export async function tidyTray(unread: { id: string }[], badge: number) {
  if (!pushSupported() || Notification.permission !== 'granted') return
  try {
    const nav = navigator as Badged
    if (badge) nav.setAppBadge?.(badge)?.catch(() => {})
    else nav.clearAppBadge?.()?.catch(() => {})
    const ids = new Set(unread.map(n => n.id))
    const reg = await navigator.serviceWorker.getRegistration()
    for (const n of await reg?.getNotifications() ?? []) if (n.data?.id && !ids.has(n.data.id)) n.close()
  } catch { /* the list on the phone is a convenience */ }
}
