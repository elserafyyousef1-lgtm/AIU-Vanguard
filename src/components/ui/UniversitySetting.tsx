'use client'
// src/components/ui/UniversitySetting.tsx — "University account" in Settings.
// Invisible to students until the owner opens it. The owner also gets the one-time setup here.
import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, Copy, Loader2, Mail } from 'lucide-react'
import toast from 'react-hot-toast'
import { createClient } from '@/lib/supabase/client'
import { copyText } from '@/lib/ai/markdown'
import { connectUniversity, finishUniversity, OUTLOOK, RETURN_PATH, type MyUniversity } from '@/lib/university'

const box: React.CSSProperties = { background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22, marginBottom: 22, scrollMarginTop: 90 }
const main: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 18px', borderRadius: 11, background: 'var(--accent)', color: 'white', border: 'none', fontSize: 13.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)', textDecoration: 'none' }
const quiet: React.CSSProperties = { ...main, background: 'var(--s3)', color: 'var(--t)', border: '1px solid var(--br2)' }

export function UniversitySetting() {
  const supabase = createClient()
  const [me, setMe] = useState<MyUniversity | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [appId, setAppId] = useState('')
  const [finishing, setFinishing] = useState(false)     // just back from Microsoft
  const [failed, setFailed] = useState(false)

  const refresh = async () => {
    const { data, error } = await supabase.rpc('my_university')
    setFailed(!!error)
    if (data) setMe(data)
  }

  useEffect(() => {
    // This section appears after the page has loaded, so the browser cannot jump to #university by itself.
    const jump = () => setTimeout(() => document.getElementById('university')?.scrollIntoView({ block: 'center' }), 50)
    const load = async () => {
      const asked = window.location.hash === '#university'
      const returning = new URLSearchParams(window.location.search).has('university')
      if (returning) { setFinishing(true); jump() }
      const back = await finishUniversity()
      if (back) setNote(back)
      await refresh()
      if (returning) setFinishing(false)
      if (back || asked) jump()
    }
    void load()
    // Coming back from Microsoft's page with the Back button: the button must work again.
    const again = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false) }
    window.addEventListener('pageshow', again)
    return () => window.removeEventListener('pageshow', again)
  }, [])

  if (!finishing && !note && !me?.open && !me?.owner && !me?.email) return null

  const connect = async () => {
    setBusy(true); setNote(null)
    const problem = await connectUniversity()
    if (problem) { setBusy(false); setNote({ ok: false, text: problem }) }
  }
  const disconnect = async () => {
    if (!window.confirm('Disconnect your university account from AIU Vanguard?')) return
    setBusy(true)
    const { error } = await supabase.rpc('disconnect_university')
    setBusy(false); setNote(null)
    if (error) { toast.error('Could not disconnect. Please try again.'); return }
    setMe(m => m && { ...m, email: null })
  }
  const setup = async (state: MyUniversity['state']) => {
    setBusy(true)
    const { data, error } = await supabase.rpc('setup_university', { p_client_id: appId, p_state: state })
    setBusy(false)
    if (error) { toast.error(error.code === 'P0001' ? error.message : 'Could not save. Please try again.'); return }
    setMe(data); setAppId(''); setNote(null)
    toast.success(state === 'on' ? 'Open for all students.' : state === 'test' ? 'Saved. Now try it yourself.' : 'Closed.')
  }

  return (
    <section id="university" style={box}>
      <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', marginBottom: 6 }}>University account</h2>
      <p style={{ fontSize: 12.5, color: 'var(--t3)', marginBottom: 14, lineHeight: 1.6 }}>
        Sign in with your university e-mail on Microsoft’s own page, so everyone knows you are really from AIU. We keep only the e-mail address and Microsoft’s ID for the account. We never see your password or your messages.
      </p>

      {finishing && !note && <p role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: 'var(--t2)' }}><Loader2 size={15} className="animate-spin" /> Connecting your university account…</p>}
      {note && <p role="status" style={{ fontSize: 13.5, lineHeight: 1.6, marginBottom: 14, color: note.ok ? 'var(--accent-green)' : '#f59e0b' }}>{note.text}</p>}

      {failed && note && <button onClick={() => void refresh()} style={quiet}>Try again</button>}

      {me?.email ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, color: 'var(--accent-green)', flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}><Check size={15} style={{ flexShrink: 0 }} /> {me.email}</span>
          <a href={OUTLOOK} target="_blank" rel="noopener noreferrer" style={quiet}><Mail size={15} /> Open Outlook <ArrowUpRight size={14} /></a>
          <button onClick={disconnect} disabled={busy} style={{ ...quiet, color: 'var(--t2)' }}>Disconnect</button>
        </div>
      ) : me?.open ? (
        <button onClick={connect} disabled={busy} style={{ ...main, cursor: busy ? 'wait' : 'pointer' }}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} Connect my university account
        </button>
      ) : null}

      {me?.owner && (
        <div dir="rtl" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--br)', fontSize: 13.5, color: 'var(--t2)', lineHeight: 1.9 }}>
          <b style={{ color: 'var(--t)' }}>الإعداد (ظاهر ليك إنت بس)</b>
          {me.state === 'off' ? (<>
            <ol style={{ margin: '6px 0 12px', paddingInlineStart: 22, listStyle: 'decimal' }}>
              <li>افتح <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)' }}>صفحة التطبيقات عند مايكروسوفت</a> بإيميل الجامعة، ودوس <bdi>New registration</bdi>.</li>
              <li>الاسم: <bdi>AIU Vanguard</bdi>. واختار <bdi>Single tenant only</bdi>، وبعدها <bdi>Register</bdi>.</li>
              <li>من <bdi>Authentication</bdi> دوس <bdi>Add Redirect URI</bdi>، اختار <bdi>Single-page application</bdi>، والصق اللينك ده:
                <button onClick={async () => { if (await copyText(window.location.origin + RETURN_PATH)) toast.success('Copied.') }} dir="ltr" style={{ ...quiet, display: 'flex', margin: '6px 0', padding: '8px 12px', fontSize: 12.5, fontFamily: 'var(--font-mono)', maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'left' }}><Copy size={13} style={{ flexShrink: 0 }} /> {window.location.origin + RETURN_PATH}</button>
              </li>
              <li>من <bdi>Overview</bdi> انسخ <bdi>Application (client) ID</bdi> والصقه هنا:</li>
            </ol>
            <form onSubmit={e => { e.preventDefault(); void setup('test') }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input dir="ltr" value={appId} onChange={e => setAppId(e.target.value)} placeholder={me.client_id || 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'} aria-label="Application (client) ID" autoComplete="off" spellCheck={false}
                style={{ flex: '1 1 260px', minWidth: 0, background: 'var(--s3)', border: '1px solid var(--br)', borderRadius: 11, padding: '10px 13px', color: 'var(--t)', fontSize: 13, fontFamily: 'var(--font-mono)' }} />
              <button type="submit" disabled={busy || (!appId.trim() && !me.client_id)} style={main}>احفظ وجرّب</button>
            </form>
          </>) : (<>
            <p style={{ margin: '6px 0 12px' }}>{me.state === 'test'
              ? 'ظاهر ليك وللأدمنز بس. جرّب تربط إيميلك من الزرار اللي فوق، ولو اشتغل افتحه لكل الطلبة. أول مرة تفتحه هيوصل لكل الناس إشعار التحديث، وربط الإيميل أول حاجة فيه.'
              : 'مفتوح لكل الطلبة.'}</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {me.state === 'test' && <button onClick={() => setup('on')} disabled={busy} style={main}>افتحه لكل الطلبة</button>}
              {me.state === 'on' && <button onClick={() => setup('test')} disabled={busy} style={quiet}>رجّعه ليّا وللأدمنز بس</button>}
              <button onClick={() => setup('off')} disabled={busy} style={{ ...quiet, color: 'var(--t2)' }}>اقفله</button>
            </div>
          </>)}
        </div>
      )}
    </section>
  )
}
