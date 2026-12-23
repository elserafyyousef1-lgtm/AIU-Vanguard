// src/lib/presence.ts
// ───────────────────────────────────────────────────────────
// Who has the site open right now (the green dot in Messages).
// One private Realtime channel per tab, joined by every signed-in page through SiteNavView. Nothing is
// stored: closing the site ends the connection and the dot disappears for the others. A tab left in the
// background for a minute counts as away.
// (OnlineCounter is separate on purpose: it also counts visitors and carries no names.)
// ───────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

const AWAY_AFTER_MS = 60_000

let channel: any = null
let me: string | null = null
let joined = false
let online: ReadonlySet<string> = new Set()
let awayTimer: ReturnType<typeof setTimeout> | undefined
let watching = false
const listeners = new Set<(ids: ReadonlySet<string>) => void>()

const publish = (ids: ReadonlySet<string>) => { online = ids; listeners.forEach(fn => fn(ids)) }

function track() { if (channel && joined) void channel.track({ at: Date.now() }) }

function watchTab() {
  if (watching) return
  watching = true
  document.addEventListener('visibilitychange', () => {
    clearTimeout(awayTimer)
    if (document.visibilityState === 'visible') track()
    else awayTimer = setTimeout(() => { if (channel && joined) void channel.untrack() }, AWAY_AFTER_MS)
  })
  createClient().auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') leave() })
}

let closed: Promise<unknown> = Promise.resolve()   // the previous channel must be fully closed before the name is used again
function leave() {
  clearTimeout(awayTimer)
  if (channel) closed = createClient().removeChannel(channel)
  channel = null; me = null; joined = false
  publish(new Set())
}

/** Idempotent: call it from any signed-in page. */
export async function goOnline(userId: string) {
  if (me === userId) return
  if (channel) leave()
  me = userId
  watchTab()
  await closed
  if (me !== userId || channel) return
  const ch = createClient().channel('online-users', { config: { private: true, presence: { key: userId } } })
  channel = ch
  ch.on('presence', { event: 'sync' }, () => publish(new Set(Object.keys(ch.presenceState()))))
    .subscribe((status: string) => {
      if (channel !== ch) return
      joined = status === 'SUBSCRIBED'
      if (joined && document.visibilityState === 'visible') track()
      else if (!joined) publish(new Set())   // connection lost: unknown is shown as "no dot"
    })
}

export function useOnlineUsers(): ReadonlySet<string> {
  const [ids, setIds] = useState(online)
  useEffect(() => {
    setIds(online)
    listeners.add(setIds)
    return () => { listeners.delete(setIds) }
  }, [])
  return ids
}
