'use client'
// src/app/reset/page.tsx — choose a new password from the one-time link the owner created
// (People → Forgot password). The key is after the #, so it never reaches a server log or another site.
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { KeyRound, Loader2, Eye, EyeOff } from 'lucide-react'

type State = 'loading' | 'form' | 'expired' | 'unsure' | { login: string; contactCleared: boolean; otherAccount: boolean }

const input: React.CSSProperties = {
  width: '100%', padding: '11px 14px', borderRadius: 10, background: 'var(--s3)', border: '1px solid var(--br)',
  color: 'var(--t)', fontSize: 16, fontFamily: 'var(--font)', outline: 'none', boxSizing: 'border-box',
}
const main: React.CSSProperties = {
  width: '100%', padding: 13, borderRadius: 12, background: 'linear-gradient(135deg, var(--accent), var(--accent-2))', color: 'white',
  border: 'none', fontSize: 15, fontWeight: 700, fontFamily: 'var(--font)', cursor: 'pointer', textDecoration: 'none', boxSizing: 'border-box',
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
}

export default function ResetPage() {
  const supabase = createClient()
  const [state, setState] = useState<State>('loading')
  const [token, setToken] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lost = useRef(false)   // an answer never arrived, so the password may already be changed

  useEffect(() => {
    const read = () => {
      const t = window.location.hash.slice(1)
      setToken(t); setError(''); lost.current = false
      setState(/^[0-9a-f]{64}$/.test(t) ? 'form' : 'expired')
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pw.length < 8) { setError('Use at least 8 characters.'); return }
    if (new TextEncoder().encode(pw).length > 72) { setError('That password is too long.'); return }
    if (pw !== pw2) { setError('The two passwords do not match.'); return }
    setBusy(true); setError('')
    const { data, error: err } = await supabase.rpc('finish_password_reset', { p_token: token, p_password: pw })
    if (err || !data) { lost.current = true; setBusy(false); setError('We could not confirm it. Check your internet and press the button again.'); return }
    window.history.replaceState(null, '', '/reset')   // used: take it out of the address bar and the history
    // The owner may have opened the link on their own computer: signing in there would replace their session.
    const { data: { session } } = await supabase.auth.getSession()
    setBusy(false)
    setState(data.result === 'done'
      ? { login: data.login, contactCleared: data.contact_cleared, otherAccount: !!session && session.user.id !== data.user }
      : lost.current ? 'unsure' : 'expired')
  }

  const done = typeof state === 'object' ? state : null
  const title = done ? 'Your new password is ready' : state === 'expired' ? 'This link does not work any more' : state === 'unsure' ? 'Try your new password' : 'Choose a new password'

  return (
    <main style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'var(--bg)' }}>
      <div style={{ width: 'min(420px,100%)', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 24, padding: '36px 32px' }}>
        {state === 'loading' ? (
          <div style={{ display: 'flex', justifyContent: 'center', color: 'var(--t3)' }}><Loader2 size={20} className="animate-spin" /></div>
        ) : (<>
          <div style={{ textAlign: 'center', marginBottom: 24 }}>
            <div style={{ width: 52, height: 52, borderRadius: 14, background: 'linear-gradient(135deg, var(--accent), var(--accent-2))', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px', color: 'white' }}><KeyRound size={22} /></div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--t)', letterSpacing: '-0.02em' }}>{title}</h1>
          </div>

          {state === 'expired' && (<>
            <p style={{ fontSize: 14, color: 'var(--t2)', lineHeight: 1.6, textAlign: 'center', marginBottom: 20 }}>
              A link works once, for 30 minutes. Ask Yousef Elserafy, the site owner, for a new one.
            </p>
            <Link href="/login" style={main}>Go to sign in</Link>
          </>)}

          {state === 'unsure' && (<>
            <p style={{ fontSize: 14, color: 'var(--t2)', lineHeight: 1.6, textAlign: 'center', marginBottom: 20 }}>
              It was probably saved the first time. If it does not work, ask Yousef Elserafy, the site owner, for a new link.
            </p>
            <Link href="/login" style={main}>Go to sign in</Link>
          </>)}

          {done && (<>
            <p style={{ fontSize: 14, color: 'var(--t2)', lineHeight: 1.6, textAlign: 'center', marginBottom: 20, overflowWrap: 'anywhere' }}>
              Sign in with <b style={{ color: 'var(--t)' }}>{done.login}</b> and the new password.
              {done.contactCleared && ' For your safety the e-mail for notifications was removed. Add yours again in Settings.'}
            </p>
            {done.otherAccount
              ? <p role="status" style={{ fontSize: 14, color: 'var(--t)', lineHeight: 1.6, textAlign: 'center' }}>Somebody else is signed in on this browser. Close this page and sign in on your own phone.</p>
              : <Link href="/login" style={main}>Sign in</Link>}
          </>)}

          {state === 'form' && (
            <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label htmlFor="new-password" style={{ fontSize: 12, fontWeight: 600, color: 'var(--t2)', display: 'block', marginBottom: 6 }}>New password (at least 8 characters)</label>
                <div style={{ position: 'relative' }}>
                  <input id="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" required autoFocus value={pw} onChange={e => setPw(e.target.value)} style={{ ...input, paddingRight: 42 }} />
                  <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--t3)', cursor: 'pointer', padding: 6, display: 'flex' }}>
                    {show ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="new-password-2" style={{ fontSize: 12, fontWeight: 600, color: 'var(--t2)', display: 'block', marginBottom: 6 }}>The same password again</label>
                <input id="new-password-2" type={show ? 'text' : 'password'} autoComplete="new-password" required value={pw2} onChange={e => setPw2(e.target.value)} style={input} />
              </div>
              {error && <p role="alert" style={{ fontSize: 13, color: '#f59e0b', lineHeight: 1.5 }}>{error}</p>}
              <button type="submit" disabled={busy} style={{ ...main, opacity: busy ? 0.7 : 1 }}>{busy && <Loader2 size={16} className="animate-spin" />} Save the new password</button>
              <p style={{ fontSize: 12, color: 'var(--t3)', lineHeight: 1.5, textAlign: 'center' }}>Every device that is signed in now is out within an hour.</p>
            </form>
          )}
        </>)}
      </div>
    </main>
  )
}
