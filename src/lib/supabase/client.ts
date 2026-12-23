// src/lib/supabase/client.ts
import { createBrowserClient } from '@supabase/ssr'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )
}

let topics = 0
/**
 * A fresh name for a database-changes channel. channel(name) hands back an existing channel of the same
 * name, even one that is still closing, and subscribing to that one silently does nothing. So a screen
 * that closes a channel and opens it again right away must not reuse the name.
 */
export const liveTopic = (name: string) => `${name}-${++topics}`
