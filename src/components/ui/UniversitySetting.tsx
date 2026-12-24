'use client'
// src/components/ui/UniversitySetting.tsx — "University account" in Settings.
// Invisible to students until the owner opens one of the two ways. The owner also gets their switches here.
import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, Copy, Loader2, Mail } from 'lucide-react'
import toast from 'react-hot-toast'
import { createClient } from '@/lib/supabase/client'
import { copyText } from '@/lib/ai/markdown'
import { confirmCode, connectUniversity, finishUniversity, OUTLOOK, RETURN_PATH, sendCode, waitingFor, type MyUniversity, type SwitchState } from '@/lib/university'

const box: React.CSSProperties = { background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22, marginBottom: 22, scrollMarginTop: 90 }
const main: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 18px', borderRadius: 11, background: 'var(--accent)', color: 'white', border: 'none', fontSize: 13.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font)', textDecoration: 'none' }
const quiet: React.CSSProperties = { ...main, background: 'var(--s3)', color: 'var(--t)', border: '1px solid var(--br2)' }
const field: React.CSSProperties = { flex: '1 1 260px', minWidth: 0, background: 'var(--s3)', border: '1px solid var(--br)', borderRadius: 11, padding: '10px 13px', color: 'var(--t)', fontSize: 14, fontFamily: 'var(--font)' }
const say: React.CSSProperties = { fontSize: 13.5, lineHeight: 1.6, color: 'var(--t2)', marginBottom: 10 }

/** Write the university address → a code arrives there → type it here. */
function CodeForm({ waiting, onLinked }: { waiting: string | null; onLinked: (text: string) => void }) {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState(waiting)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [until, setUntil] = useState(0)        // when a new code may be asked for
  const [wait, setWait] = useState(0)          // …in seconds from now

  // By the clock, not by counting: a phone stops the page's timers while the person is in the mail app.
  useEffect(() => {
    if (!until) return
    const t = setInterval(() => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setWait(left)
      if (!left) clearInterval(t)
    }, 1000)
    return () => clearInterval(t)
  }, [until])

  const send = async (to: string) => {
    const address = to.trim().toLowerCase()
    setBusy(true); setProblem('')
    const r = await sendCode(address)
    // Asked twice, or the answer got lost on the way: a code may be out already, so its box must show.
    const out = r.result !== 'sent' && r.result !== 'linked' && !sentTo && await waitingFor() === address
    setBusy(false)
    if (r.result === 'linked') { onLinked(r.text); return }
    if (r.result === 'sent') { setSentTo(address); setCode(''); setWait(60); setUntil(Date.now() + 60_000); return }
    if (out) { setSentTo(address); setCode('') }
    if (!out || r.result === 'too_many') setProblem(r.text)
  }
  const confirm = async () => {
    setBusy(true); setProblem('')
    const r = await confirmCode(code)
    setBusy(false)
    if (r.result === 'linked') { onLinked(r.text); return }
    setProblem(r.text)
    if (r.result !== 'error') setCode('')      // the connection dropped: the code may still be right
  }

  return (
    <div>
      {!sentTo ? (
        <form onSubmit={e => { e.preventDefault(); void send(email) }}>
          <label htmlFor="uni-email" style={{ ...say, display: 'block' }}>Your university e-mail, the one you open Outlook with:</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input id="uni-email" type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} placeholder="first.last.2025@aiu.edu.eg" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={100} style={field} />
            <button type="submit" disabled={busy || !email.trim()} style={main}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} Send me a code</button>
          </div>
        </form>
      ) : (
        <form onSubmit={e => { e.preventDefault(); void confirm() }}>
          <label htmlFor="uni-code" style={{ ...say, display: 'block', overflowWrap: 'anywhere' }}>We sent a code to <b style={{ color: 'var(--t)' }}>{sentTo}</b>. It can take a minute. If you do not see it, look in Junk. It works for 15 minutes.</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input id="uni-code" dir="ltr" value={code} onChange={e => setCode(e.target.value)} placeholder="123456" inputMode="numeric" autoComplete="one-time-code" maxLength={12} style={{ ...field, flex: '0 1 170px', letterSpacing: 3, fontFamily: 'var(--font-mono)' }} />
            <button type="submit" disabled={busy || !code.trim()} style={main}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Confirm</button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button type="button" onClick={() => void send(sentTo)} disabled={busy || wait > 0} style={{ ...quiet, color: 'var(--t2)' }}>{wait > 0 ? `New code in ${wait}s` : 'Send a new code'}</button>
            <button type="button" onClick={() => { setEmail(sentTo); setSentTo(null); setProblem('') }} disabled={busy} style={{ ...quiet, color: 'var(--t2)' }}>Change the e-mail</button>
          </div>
        </form>
      )}
      {problem && <p role="alert" style={{ ...say, color: '#f59e0b', margin: '12px 0 0' }}>{problem}</p>}
    </div>
  )
}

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
    setMe(m => m && { ...m, email: null, waiting: null })
  }
  const setup = async (way: 'code' | 'microsoft', state: SwitchState) => {
    setBusy(true)
    const { data, error } = way === 'code'
      ? await supabase.rpc('setup_university_code', { p_state: state })
      : await supabase.rpc('setup_university', { p_client_id: appId, p_state: state })
    setBusy(false)
    if (error) { toast.error(error.code === 'P0001' ? error.message : 'Could not save. Please try again.'); return }
    setMe(data); setNote(null)
    if (way === 'microsoft') setAppId('')
    toast.success(state === 'on' ? 'Open for all students.' : state === 'test' ? 'Saved. Now try it yourself.' : 'Closed.')
  }
  // Test → open → back, the same for both ways.
  const switches = (way: 'code' | 'microsoft', state: SwitchState) => (<>
    <p style={{ margin: '6px 0 12px' }}>{state === 'test'
      ? `ظاهر ليك وللأدمنز بس. جرّبه على إيميلك من فوق، ولو اشتغل افتحه لكل الطلبة.${way === 'microsoft' && me?.email ? ' لو إيميلك مربوط بالفعل بالكود، دوس Disconnect فوق الأول عشان الزرار يظهر.' : ''}${me?.announced ? '' : ' أول مرة تفتحه هيوصل للناس إشعار التحديث، وربط الإيميل أول حاجة فيه.'}`
      : 'مفتوح لكل الطلبة.'}</p>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {state === 'test' && <button onClick={() => setup(way, 'on')} disabled={busy} style={main}>افتحه لكل الطلبة</button>}
      {state === 'on' && <button onClick={() => setup(way, 'test')} disabled={busy} style={quiet}>رجّعه ليّا وللأدمنز بس</button>}
      <button onClick={() => setup(way, 'off')} disabled={busy} style={{ ...quiet, color: 'var(--t2)' }}>اقفله</button>
    </div>
  </>)

  return (
    <section id="university" style={box}>
      <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', marginBottom: 6 }}>University account</h2>
      <p style={{ fontSize: 12.5, color: 'var(--t3)', marginBottom: 14, lineHeight: 1.6 }}>
        {me && !me.microsoft
          ? 'Confirm your university e-mail with a code, so everyone knows you are really from AIU. Other students never see the address. We never ask for your university password.'
          : 'Sign in with your university e-mail on Microsoft’s own page, so everyone knows you are really from AIU. We keep only the e-mail address and Microsoft’s ID for the account. We never see your password or your messages.'}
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
      ) : me?.open ? (<>
        {me.microsoft && (
          <button onClick={connect} disabled={busy} style={{ ...main, cursor: busy ? 'wait' : 'pointer' }}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} Connect my university account
          </button>
        )}
        {me.microsoft && me.code && <p style={{ ...say, margin: '16px 0 10px', color: 'var(--t3)' }}>Or confirm it with a code:</p>}
        {me.code && <CodeForm waiting={me.waiting} onLinked={text => { setNote({ ok: true, text }); void refresh() }} />}
      </>) : null}

      {me?.owner && (
        <div dir="rtl" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--br)', fontSize: 13.5, color: 'var(--t2)', lineHeight: 1.9 }}>
          <b style={{ color: 'var(--t)' }}>الإعداد (ظاهر ليك إنت بس)</b>
          <p style={{ margin: '6px 0 0', fontWeight: 700, color: 'var(--t)' }}>١. كود على إيميل الجامعة</p>
          {me.code_state === 'off' ? (<>
            <p style={{ margin: '6px 0 12px' }}>مش محتاج الـ IT. الطالب يكتب إيميل الجامعة، يوصله كود، ويكتبه هنا.</p>
            <button onClick={() => setup('code', 'test')} disabled={busy} style={main}>شغّله ليّا وللأدمنز</button>
          </>) : switches('code', me.code_state!)}

          <p style={{ margin: '18px 0 0', fontWeight: 700, color: 'var(--t)' }}>٢. زرار مايكروسوفت</p>
          {me.state === 'off' ? (<>
            <p style={{ margin: '6px 0 0' }}>محتاج الـ IT بتاع الجامعة. لو بعتولك <bdi>Application ID</bdi> الصقه هنا:</p>
            <details style={{ margin: '4px 0 12px' }}><summary style={{ cursor: 'pointer', color: 'var(--t3)' }}>لو ادّوني صلاحية أسجّله بنفسي</summary>
            <ol style={{ margin: '6px 0 0', paddingInlineStart: 22, listStyle: 'decimal' }}>
              <li>افتح <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)' }}>صفحة التطبيقات عند مايكروسوفت</a> بإيميل الجامعة، ودوس <bdi>New registration</bdi>.</li>
              <li>الاسم: <bdi>AIU Vanguard</bdi>. واختار <bdi>Single tenant only</bdi>، وبعدها <bdi>Register</bdi>.</li>
              <li>من <bdi>Authentication</bdi> دوس <bdi>Add Redirect URI</bdi>، اختار <bdi>Single-page application</bdi>، والصق اللينك ده:
                <button onClick={async () => { if (await copyText(window.location.origin + RETURN_PATH)) toast.success('Copied.') }} dir="ltr" style={{ ...quiet, display: 'flex', margin: '6px 0', padding: '8px 12px', fontSize: 12.5, fontFamily: 'var(--font-mono)', maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'left' }}><Copy size={13} style={{ flexShrink: 0 }} /> {window.location.origin + RETURN_PATH}</button>
              </li>
              <li>من <bdi>Overview</bdi> انسخ <bdi>Application (client) ID</bdi> والصقه في الخانة اللي تحت.</li>
            </ol></details>
            <form onSubmit={e => { e.preventDefault(); void setup('microsoft', 'test') }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input dir="ltr" value={appId} onChange={e => setAppId(e.target.value)} placeholder={me.client_id || 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'} aria-label="Application (client) ID" autoComplete="off" spellCheck={false}
                style={{ flex: '1 1 260px', minWidth: 0, background: 'var(--s3)', border: '1px solid var(--br)', borderRadius: 11, padding: '10px 13px', color: 'var(--t)', fontSize: 13, fontFamily: 'var(--font-mono)' }} />
              <button type="submit" disabled={busy || (!appId.trim() && !me.client_id)} style={main}>احفظ وجرّب</button>
            </form>
          </>) : switches('microsoft', me.state)}
        </div>
      )}
    </section>
  )
}
