// src/components/ui/Avatar.tsx — a person's picture, or their first letter on our crimson.
// One component, so a person looks the same in the chat, the community and the shared page.
// Not marked 'use client' on purpose: the shared page (/p/<id>) renders it on the server.

export function Avatar({ name, url, size = 44, online }: { name?: string | null; url?: string | null; size?: number; online?: boolean }) {
  const label = (name || 'User').trim() || 'User'
  const dot = Math.max(10, Math.round(size * 0.27))
  return (
    <span style={{ position: 'relative', display: 'block', width: size, height: size, flexShrink: 0 }}>
      <span aria-hidden style={{
        width: '100%', height: '100%', borderRadius: '50%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'linear-gradient(145deg, var(--crimson), var(--crimson-deep))', color: '#fff',
        fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: Math.round(size * 0.38), lineHeight: 1,
      }}>
        {url
          ? <img src={url} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          : [...label][0].toUpperCase()}
      </span>
      {/* Green = this person has the site open right now. Offline = no dot. */}
      {online && <span role="img" aria-label="Online" title="Online" style={{
        position: 'absolute', right: -1, bottom: -1, width: dot, height: dot, borderRadius: '50%',
        background: 'var(--accent-green)', border: '2px solid var(--dot-ring, var(--s2))',
      }} />}
    </span>
  )
}
