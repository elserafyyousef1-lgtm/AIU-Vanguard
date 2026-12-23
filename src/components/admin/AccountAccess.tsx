'use client'
// src/components/admin/AccountAccess.tsx
// Owner only (the database checks it too): how a person signs in, a one-time link for somebody who
// forgot the password, and a correction for a wrong student ID.
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { KeyRound, Loader2, Copy, Check, IdCard } from 'lucide-react'
import toast from 'react-hot-toast'

interface Google { id: string; email: string | null; since: string }
interface Access { id_login: boolean; has_password: boolean; created_at: string; last_sign_in_at: string | null; university: string | null; google: Google[] }

const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('en-EG', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never'
// The database explains a refusal in plain words (code P0001); anything else is a connection problem.
const why = (e: { code?: string; message?: string }, fallback: string) =>
  e.code === '42501' ? 'You are not signed in as the owner any more. Reload this page.' : (e.code === 'P0001' && e.message) || fallback

const btn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 14px', borderRadius: 9, background: 'var(--s3)',
  border: '1px solid var(--br)', color: 'var(--t)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font)',
}
const main: React.CSSProperties = { ...btn, background: 'var(--accent)', border: 'none', color: 'white', fontWeight: 700 }
const text: React.CSSProperties = { fontSize: 13, color: 'var(--t2)', lineHeight: 1.6, margin: '0 0 10px' }

export function AccountAccess({ id, name, studentId, onStudentId }: {
  id: string; name: string; studentId: string | null; onStudentId: (v: string | null) => void
}) {
  const supabase = createClient()
  const [data, setData] = useState<Access | null>(null)
  const [failed, setFailed] = useState(false)
  const [step, setStep] = useState<'none' | 'reset' | 'id'>('none')
  const [keep, setKeep] = useState<string[]>([])
  const [link, setLink] = useState('')
  const [copied, setCopied] = useState(false)
  const [newId, setNewId] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let on = true
    supabase.rpc('account_access', { p_user: id }).then(({ data, error }) => {
      if (!on) return
      if (error || !data) { setFailed(true); return }
      setData(data as Access)
      setKeep((data as Access).google.map(g => g.id))
    })
    return () => { on = false }
  }, [id])

  const createLink = async () => {
    setBusy(true)
    const { data: token, error } = await supabase.rpc('start_password_reset', { p_user: id, p_keep_google: keep })
    setBusy(false)
    if (error || !token) { toast.error(why(error || {}, 'The link was not created. Please try again.')); return }
    // After the # so it never reaches a server log.
    setLink(`${window.location.origin}/reset#${token}`)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true); setTimeout(() => setCopied(false), 1500)
    } catch { toast.error('Copying is blocked here. Select the link and copy it by hand.') }
  }

  const saveId = async (value: string) => {
    setBusy(true)
    const { error } = await supabase.rpc('change_student_id', { p_user: id, p_id: value || null })
    setBusy(false)
    if (error) { toast.error(why(error, 'The student ID was not changed. Please try again.')); return }
    onStudentId(value || null)
    setNewId(''); setStep('none')
    toast.success(value ? `Student ID changed to ${value}.` : 'The ID is free now. They will be asked for theirs.')
  }

  if (failed) return <p style={{ ...text, color: 'var(--t3)' }}>Could not load how they sign in. Close and open this again.</p>
  if (!data) return <Loader2 size={15} className="animate-spin" style={{ color: 'var(--t3)' }} />

  const ways = [
    data.has_password && (data.id_login ? 'Student ID and password' : 'Password'),
    ...data.google.map(g => `Google (${g.email || 'no address'})`),
  ].filter(Boolean).join(' · ')

  return (
    <div>
      <p style={{ ...text, overflowWrap: 'anywhere' }}>
        {ways || 'No way to sign in'}<br />
        {data.university && <>University e-mail: {data.university}<br /></>}
        <span style={{ fontSize: 12, color: 'var(--t3)' }}>Joined {day(data.created_at)} · last sign-in {day(data.last_sign_in_at)}</span>
      </p>

      {step === 'none' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button style={btn} onClick={() => setStep('reset')}><KeyRound size={14} /> Forgot password</button>
          <button style={btn} onClick={() => setStep('id')}><IdCard size={14} /> {studentId ? 'Wrong student ID' : 'Add student ID'}</button>
        </div>
      )}

      {step === 'reset' && !link && !studentId && (
        <div>
          <p style={text}>They will sign in with their student ID, and this account has none yet. Add it first, then create the link.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button style={main} onClick={() => setStep('id')}><IdCard size={14} /> Add student ID</button>
            <button style={btn} onClick={() => setStep('none')}>Cancel</button>
          </div>
        </div>
      )}

      {step === 'reset' && !link && studentId && (
        <div>
          <p style={text}>
            Look at their university card first: the name and the number <b style={{ color: 'var(--t)' }}>{studentId}</b> must match.
            The link lets whoever opens it choose the password. Every device that is signed in now is out within an hour.
          </p>
          {data.google.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <p style={{ ...text, marginBottom: 6 }}>Is this Google theirs? Untick any address they do not know, and it is removed.</p>
              {data.google.map(g => (
                <label key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--t)', cursor: 'pointer', padding: '4px 0', overflowWrap: 'anywhere' }}>
                  <input type="checkbox" checked={keep.includes(g.id)} style={{ accentColor: 'var(--accent)' }}
                    onChange={e => setKeep(k => e.target.checked ? [...k, g.id] : k.filter(x => x !== g.id))} />
                  {g.email || 'no address'} <span style={{ color: 'var(--t3)', fontSize: 12 }}>since {day(g.since)}</span>
                </label>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button style={main} disabled={busy} onClick={createLink}>{busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />} I saw the card, create the link</button>
            <button style={btn} disabled={busy} onClick={() => setStep('none')}>Cancel</button>
          </div>
        </div>
      )}

      {step === 'reset' && link && (
        <div>
          <p style={text}>Send this to {name} only. It works once, for 30 minutes.</p>
          <input readOnly value={link} aria-label="Reset link" onFocus={e => e.target.select()}
            style={{ width: '100%', boxSizing: 'border-box', padding: '9px 11px', borderRadius: 9, background: 'var(--s3)', border: '1px solid var(--br)', color: 'var(--t2)', fontSize: 12, fontFamily: 'var(--font-mono)', marginBottom: 10 }} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button style={main} onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy link'}</button>
            <a style={{ ...btn, textDecoration: 'none' }} href={link} target="_blank" rel="noopener noreferrer">Open it here</a>
            <button style={btn} onClick={() => { setLink(''); setStep('none') }}>Done</button>
          </div>
        </div>
      )}

      {step === 'id' && (
        <form onSubmit={e => { e.preventDefault(); saveId(newId) }}>
          <p style={text}>
            Look at their university card first.{data.id_login ? ' They will sign in with the new number and the same password.' : ''}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input value={newId} onChange={e => setNewId(e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={8} autoFocus
              aria-label="Correct student ID" placeholder="Correct ID (8 digits)"
              style={{ padding: '9px 11px', borderRadius: 9, background: 'var(--s3)', border: '1px solid var(--br)', color: 'var(--t)', fontSize: 14, fontFamily: 'var(--font-mono)', width: 190, outline: 'none' }} />
            <button type="submit" style={{ ...main, opacity: newId.length === 8 ? 1 : 0.5 }} disabled={busy || newId.length !== 8}>{busy && <Loader2 size={14} className="animate-spin" />} Save</button>
            {!data.id_login && studentId && (
              <button type="button" style={btn} disabled={busy} onClick={() => saveId('')}>{studentId} is not theirs, free it</button>
            )}
            <button type="button" style={btn} disabled={busy} onClick={() => { setNewId(''); setStep('none') }}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  )
}
