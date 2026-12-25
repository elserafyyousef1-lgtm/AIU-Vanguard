// src/lib/notificationStore.ts
// ───────────────────────────────────────────────────────────
// SINGLETON notification store — one per browser tab (Twitter/Canvas-style).
//
// Why: the bell used to refetch + resubscribe + reset its "what have I seen" memory on
// EVERY page navigation (it remounts with each page's SiteNav). Consequences: the fetch
// raced an empty first render, so old unread notifications were re-detected as "new" on
// every navigation → the sound played just from moving around the site; plus duplicate
// realtime channels during route transitions and a wasted fetch per page.
//
// Now: ONE fetch + ONE realtime subscription + ONE memory of the newest one for the whole tab.
// Sound fires ONLY when a genuinely new notification row arrives (never on mount/reload
// of the list itself). Components subscribe for re-renders; mutations (mark read/delete)
// call the exported reload.
// ───────────────────────────────────────────────────────────
import { createClient, liveTopic } from '@/lib/supabase/client'
import { heard, playSound, playOpeningVoice, sinceVoice } from '@/lib/sound'
import { pushCovers, pushState, tidyTray } from '@/lib/push'
import { UPDATE } from '@/lib/data/updates'
import { useUserStore } from '@/lib/store'

export interface Notif {
  id: string
  actor_id: string | null
  type: string
  post_id: string | null
  comment_id: string | null
  conversation_id: string | null
  read_at: string | null
  created_at: string
  meta?: string | null
  actor?: { full_name: string; avatar_url?: string } | null
  post?: { course_tag: string | null } | null
}

// Important events get the "Attention survivor…" voice; everything else gets the soft ding.
// (An update has its own rule: once, see voiceKey.)
const IMPORTANT_TYPES = ['promotion', 'material', 'assignment', 'grade_released']
const VOICE_GAP_MS = 120_000   // several important things at once = one voice, not a chorus
/** localStorage key that says "this device already heard this". The update has one name, not one per notice. */
export const voiceKey = (n: { id: string; type: string }) => n.type === 'welcome' ? `aiu-welcome-${n.id}` : `aiu-update-${UPDATE.voice}`
// Until 24 Dec 2026 the key was the notice's own id, so a notice that was sent again was also announced again.
if (typeof window !== 'undefined') {
  try {
    const old = Object.keys(localStorage).filter(k => /^aiu-update-[\da-f]{8}-/.test(k))
    if (old.length) localStorage.setItem('aiu-update-2026-12', '1')
    old.forEach(k => localStorage.removeItem(k))
  } catch { /* private mode */ }
}

/** The welcome of somebody who registered within the last hour: they hear the welcome, never the update voice. */
export const freshWelcome = (list: Notif[]) =>
  list.find(n => n.type === 'welcome' && Date.now() - new Date(n.created_at).getTime() < 3_600_000)

type Listener = (event: 'update' | 'fresh') => void

let items: Notif[] = []
let badgeSeen = false
let userId: string | null = null
let channel: any = null
let starting = false
let loaded = false               // the first real list has arrived
let newestAt = ''                // created_at of the newest row seen so far
let retry: ReturnType<typeof setTimeout> | undefined
let retryIn = 3000
let limit = 30
let hasMore = false
const listeners = new Set<Listener>()

const emit = (event: 'update' | 'fresh') => listeners.forEach(fn => fn(event))

export function getNotifications(): Notif[] { return items }
export function isBadgeSeen(): boolean { return badgeSeen }
// True once the FIRST real fetch has resolved — lets the bell show a skeleton instead of
// flashing "No notifications yet" before data arrives.
export function notificationsLoaded(): boolean { return loaded }
export function markBadgeSeen() { badgeSeen = true; tidy(); emit('update') }
export function hasOlderNotifications(): boolean { return hasMore }
export async function loadOlderNotifications() { limit += 30; await reloadNotifications() }

// The chat somebody is reading right now. Its messages appear on the screen by themselves, so they need no ding.
let openChat: string | null = null
export const setOpenChat = (id: string | null) => { openChat = id }
/** Is this notice about the chat on screen? The page marks it as read a moment later. */
export const onScreen = (n: Notif) =>
  n.type === 'message' && !!openChat && n.conversation_id === openChat && document.visibilityState === 'visible'

const alertsOn = () => useUserStore.getState().settings.notifications !== false

export function subscribeNotifications(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** Optimistic local removal (the DB delete happens in the component). */
export function removeNotificationLocal(id: string) {
  items = items.filter(n => n.id !== id)
  emit('update')
}

/** Re-fetch the list. Sound/badge/shake fire only for notifications never seen this tab. */
export async function reloadNotifications() {
  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()
  const uid = session?.user?.id ?? null
  if (!uid) return
  const { data } = await supabase
    .from('notifications')
    .select(`*, actor:actor_id (full_name, avatar_url), post:post_id (course_tag)`)
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .limit(limit + 1)
  if (!data) {          // a failed request must not wipe the list
    if (!loaded) { clearTimeout(retry); retry = setTimeout(() => { void reloadNotifications() }, retryIn); retryIn = Math.min(retryIn * 2, 60_000) }
    return
  }
  hasMore = data.length > limit
  const next: Notif[] = (data as any[]).slice(0, limit)

  if (!loaded) {
    // First REAL load for this tab — remember what exists, never sound for it.
    loaded = true; retryIn = 3000
    newestAt = next[0]?.created_at ?? ''
    items = next
    emit('update')
    return
  }

  // "Fresh" = arrived after everything we had. (Older rows show up too, when the list is extended or
  // when a deletion makes room; those are not news. A second chat message renews its entry: same id, new time.)
  const fresh = next.filter(n => !n.read_at && n.type !== 'welcome' && n.created_at > newestAt && !onScreen(n))
  if (next[0] && next[0].created_at > newestAt) newestAt = next[0].created_at
  items = next
  if (fresh.length > 0 && alertsOn()) {
    // Somebody who just registered hears the welcome and soft dings, never the other voice.
    const newcomer = !!freshWelcome(next)
    const update = newcomer ? undefined : fresh.find(n => n.type === 'system_update' && !heard(voiceKey(n)))
    const voice = !newcomer && fresh.some(n => IMPORTANT_TYPES.includes(n.type)) && sinceVoice() > VOICE_GAP_MS
    if (update) playOpeningVoice('notify', voiceKey(update))   // waits for a tap if sound is not allowed yet
    // While the page is hidden, a device with the app shows and sounds it by itself: not twice, and not again on
    // coming back to the page.
    else if (!pushCovers(uid) && !(pushState(uid) === 'on' && fresh.every(n => Date.parse(n.created_at) <= backAt))) playSound(voice ? 'notify' : 'ding')
    badgeSeen = false
    emit('fresh') // bell shakes on this
  } else {
    emit('update')
  }
  tidy()
}

function tidy() {
  if (!loaded) return                     // nothing is known yet: leave the phone's list alone
  const unread = items.filter(n => !n.read_at && !onScreen(n))
  void tidyTray(unread, badgeSeen ? 0 : unread.length)
}

let watching = false
let backAt = 0                            // when the page last came back to the screen
// A phone that slept or lost its connection misses the live events, so catch up when it is back.
function watchReturn() {
  if (watching) return
  watching = true
  const back = () => { if (userId && document.visibilityState === 'visible') void reloadNotifications() }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) backAt = Date.now(); back() })
  window.addEventListener('online', back)
  // Something arrived for this device while a page is on the screen: the bell here takes it (public/sw.js asks).
  navigator.serviceWorker?.addEventListener('message', e => {
    if (e.data?.type !== 'aiu-bell' || !userId || !loaded || document.hidden) return
    e.ports[0]?.postMessage(true)
    back()                                // also when the live connection is asleep
  })
}

/**
 * Idempotent start (call from any bell mount). Handles account switches: if the session
 * user changed (logout → login as someone else), the store resets and restarts cleanly.
 * Intentionally NOT torn down on unmount — it lives for the tab (Twitter-style), which
 * also removes the duplicate-channel risk during route transitions.
 */
export async function ensureNotifications() {
  if (starting) return
  starting = true
  try {
    const supabase = createClient()
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session?.user?.id ?? null
    if (!uid) return

    if (userId && userId !== uid) {
      // account switch — drop the old user's state + channel
      if (channel) { supabase.removeChannel(channel); channel = null }
      clearTimeout(retry); items = []; loaded = false; badgeSeen = false; newestAt = ''; limit = 30; hasMore = false
    }
    userId = uid
    watchReturn()

    if (!channel) {
      channel = supabase
        .channel(liveTopic('notif-rt'))
        .on('postgres_changes',
          // '*' (not just INSERT) so read/delete done in another tab or device sync here too.
          // reloadNotifications() only sounds for genuinely-new unseen ids, so UPDATE/DELETE
          // can never re-trigger the ding.
          { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
          () => { void reloadNotifications() })
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED' && loaded) void reloadNotifications()   // reconnected
        })
      await reloadNotifications()
    }
  } finally {
    starting = false
  }
}
