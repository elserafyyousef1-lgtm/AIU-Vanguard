// src/lib/safeRedirect.ts — where to send someone after sign-in.
// `raw` comes from the address bar, so anyone can craft it. Let the URL parser decide where it
// really leads (it handles tabs, backslashes and javascript:), and keep only paths on our origin.
export function safeRedirect(raw: string | null, origin: string, fallback = '/dashboard'): string {
  if (!raw) return fallback
  try {
    const u = new URL(raw, origin)
    // A path that starts with '//' would be read as another site once it is used on its own.
    if (u.origin !== origin || !/^\/(?!\/)/.test(u.pathname)) return fallback
    return u.pathname + u.search + u.hash
  } catch {
    return fallback
  }
}
