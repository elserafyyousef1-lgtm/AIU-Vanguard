'use client'
// src/app/settings/page.tsx — Account settings (name, nickname, contact info)
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { UserIdentity } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { SiteNavView } from '@/components/layout/SiteNavView'
import toast from 'react-hot-toast'
import { Loader2, User, Phone, Mail, AtSign, Save, Bell, BellRing, Volume2, Lock, Eye, EyeOff } from 'lucide-react'
import { useUserStore } from '@/lib/store'
import { InstallSetting } from '@/components/ui/InstallSetting'
import { UniversitySetting } from '@/components/ui/UniversitySetting'
import { isStandalone } from '@/lib/install'
import { PUSH_CLOSED, pushState, turnOffPush, turnOnPush, type PushState } from '@/lib/push'

export default function SettingsPage() {
  const router = useRouter()
  const supabase = createClient()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  const [fullName, setFullName] = useState('')
  const [nickname, setNickname] = useState('')
  const [phone, setPhone] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [role, setRole] = useState<string | null>(null)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [semester, setSemester] = useState<number | null>(null)
  const [authEmail, setAuthEmail] = useState('')
  // The ways to sign in to THIS account, as the sign-in service lists them.
  const [identities, setIdentities] = useState<UserIdentity[]>([])
  const google = identities.filter(i => i.provider === 'google')
  const googleLinked = google.length > 0
  const hasPassword = identities.some(i => i.provider === 'email')
  const [dropping, setDropping] = useState<string | null>(null)   // the Google account being disconnected
  const [dropPw, setDropPw] = useState('')
  const [dropBusy, setDropBusy] = useState(false)
  const [linking, setLinking] = useState(false)
  const [googleNote, setGoogleNote] = useState('')
  const [contactFailed, setContactFailed] = useState(false)   // phone and email could not be read: do not save blanks over them
  // Change password (only for accounts that sign in with a password)
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [newPw2, setNewPw2] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [changingPw, setChangingPw] = useState(false)
  const { settings, updateSettings, hydrateSettings } = useUserStore()
  // Notifications of the installed app. Offered only there: everybody else gets the e-mail. (Once on, the switch is
  // also here in an ordinary tab of the same browser: they belong to both.)
  const [push, setPush] = useState<PushState>('none')
  useEffect(() => {
    if (!userId) return
    const look = () => { const now = pushState(userId); setPush(was => isStandalone() || now === 'on' || was !== 'none' ? now : 'none') }
    look()
    window.addEventListener('aiu-push', look)              // turned on from the bar above the menu
    return () => window.removeEventListener('aiu-push', look)
  }, [userId])
  const togglePush = async () => {
    if (!userId) return
    if (push === 'on') {
      try { localStorage.setItem(PUSH_CLOSED, String(Date.now())) } catch { /* private mode */ }   // a no: the bar does not ask again
      await turnOffPush(); return
    }
    try { setPush(await turnOnPush(userId)) } catch (e) { console.warn('[push]', e); toast.error('Could not turn them on. Please try again.') }
  }

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login?redirect=/settings'); return }
      setUserId(user.id)
      setAuthEmail(user.email || '')
      setIdentities(user.identities || [])
      const { data } = await supabase
        .from('profiles')
        .select('full_name, nickname, role, avatar_url, semester, settings')
        .eq('id', user.id)
        .single()
      setFullName(data?.full_name || '')
      setNickname(data?.nickname || '')
      setRole((data as any)?.role || null)
      setAvatarUrl((data as any)?.avatar_url || null)
      setSemester((data as any)?.semester ?? null)
      // This page does not use useAuth, so load the person's own switches here; otherwise the
      // toggles below could show what the last person on this computer had chosen.
      if (data) hydrateSettings((data as any).settings || {})
      // Contact info lives in the locked user_private table — read via secure RPC.
      const { data: contact, error: contactErr } = await supabase.rpc('my_contact')
      setContactFailed(!!contactErr)
      const c = Array.isArray(contact) ? contact[0] : contact
      setPhone(c?.phone || '')
      setContactEmail(c?.contact_email || '')
      setLoading(false)
    }
    load()
    // Back from Google without a connection (auth/callback).
    const g = new URLSearchParams(window.location.search).get('google')
    if (g) {
      setGoogleNote(g === 'taken'
        ? 'This Google account already belongs to another AIU Vanguard account. Choose a different one, or ask an admin to help.'
        : 'Google was not connected. Please try again.')
      window.history.replaceState(null, '', '/settings')
    }
  }, [])

  const save = async () => {
    if (!userId) return
    const name = fullName.trim()
    if (name.length < 3) { toast.error('Please enter your full name.'); return }
    const nick = nickname.trim()
    if (nick && (nick.length > 20 || !/^[a-zA-Z0-9_ .\u0600-\u06FF-]+$/.test(nick))) {
      toast.error('Nickname: up to 20 letters, numbers or _ . -'); return
    }
    const ph = phone.trim()
    if (ph && !/^\+?[0-9\s-]{7,15}$/.test(ph)) { toast.error('Please enter a valid phone number.'); return }
    const em = contactEmail.trim()
    if (em && (!/^[\w.+%'-]+@[a-z\d-]+(\.[a-z\d-]+)+$/i.test(em) || /\.\.|^\.|\.@/.test(em))) { toast.error('Please enter a valid email.'); return }

    setSaving(true)
    const { error } = await supabase.from('profiles').update({
      full_name: name,
      nickname: nick || null,
    }).eq('id', userId)
    // Contact info is written to the locked user_private table via secure RPC.
    const { error: contactErr } = contactFailed ? { error: null } : await supabase.rpc('update_my_contact', { p_phone: ph, p_contact_email: em })
    setSaving(false)
    if (error || contactErr) { toast.error(contactErr?.code === '42501' ? 'You were signed out. Sign in again to save.' : 'Could not save. Please try again.'); return }
    toast.success('Settings saved.')
  }

  // Link the SAME account to Google (OAuth proves the user owns the Google account, so this is
  // secure — no auto-merge by a typed email). After linking, "Sign in with Google" resolves to
  // this exact account instead of creating a new one. Requires Manual Linking enabled in Supabase.
  const connectGoogle = async () => {
    setLinking(true)
    const { error } = await supabase.auth.linkIdentity({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback?next=/settings` },
    })
    if (error) {
      setLinking(false)
      toast.error(/manual|linking|not enabled|disabled|403/i.test(error.message || '')
        ? 'Google linking isn’t switched on yet — the owner needs to enable Manual Linking in Supabase.'
        : 'Could not start Google connection. Please try again.')
    }
    // On success the browser redirects to Google, then back to /settings with Google linked.
  }

  // Proves the person at the keyboard knows the password: an open session on a shared computer must
  // not be enough to take the account. Says what is wrong and returns false when it does not match.
  const passwordIsRight = async (password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password })
    if (!error) return true
    toast.error(error.status === 429 ? 'Too many tries. Wait a few minutes, then try again.'
      : /invalid|credentials/i.test(error.message || '') ? 'The current password is wrong.'
      : 'Could not check your current password. Please try again.')
    return false
  }

  const disconnectGoogle = async (e: React.FormEvent, identity: UserIdentity) => {
    e.preventDefault()
    setDropBusy(true)
    try {
      // Asked first, so nobody who has forgotten the password removes their only other way in.
      if (hasPassword && !await passwordIsRight(dropPw)) return
      const { error } = await supabase.auth.unlinkIdentity(identity)
      if (error) { toast.error('Google was not disconnected. Please try again.'); return }
      setIdentities(list => list.filter(i => i.identity_id !== identity.identity_id))
      setDropping(null)
      toast.success('Google disconnected.')
    } catch {
      toast.error('Something went wrong. Please try again.')
    } finally {
      setDropPw(''); setDropBusy(false)
    }
  }

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newPw.length < 8) { toast.error('The new password must be at least 8 characters.'); return }
    if (newPw.length > 72) { toast.error('The new password can be at most 72 characters.'); return }
    if (newPw !== newPw2) { toast.error('The two new passwords do not match.'); return }
    if (newPw === curPw) { toast.error('The new password must be different from the current one.'); return }

    setChangingPw(true)
    try {
      if (!await passwordIsRight(curPw)) return
      // Sent along too: the server checks it itself once "Require current password" is on in Supabase.
      const { error } = await supabase.auth.updateUser({ password: newPw, current_password: curPw })
      if (error) {
        toast.error(error.code === 'weak_password'
          ? 'That password is too easy to guess. Choose a stronger one.'
          : 'Your password was not changed. Please try again.')
        return
      }
      setCurPw(''); setNewPw(''); setNewPw2(''); setShowPw(false)
      toast.success('Password changed. Use the new one next time you sign in.')
    } catch {
      toast.error('Something went wrong. Please try again.')
    } finally {
      setChangingPw(false)
    }
  }

  const pwField = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string, hint?: string) => (
    <div style={{ marginBottom: 18 }}>
      <label htmlFor={id} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 8 }}>
        <Lock size={13} /> {label}
      </label>
      <input
        id={id}
        type={showPw ? 'text' : 'password'}
        value={value}
        onChange={e => set(e.target.value)}
        autoComplete={autoComplete}
        required
        style={{
          width: '100%', boxSizing: 'border-box',
          background: 'var(--s3)', border: '1px solid var(--br)',
          borderRadius: 12, padding: '11px 14px', color: 'var(--t)',
          fontSize: 14, fontFamily: 'var(--font)', outline: 'none',
        }}
      />
      {hint && <p style={{ fontSize: 12, color: 'var(--t3)', marginTop: 6 }}>{hint}</p>}
    </div>
  )

  const field = (id: string, label: string, icon: any, value: string, set: (v: string) => void, placeholder: string, hint?: string) => (
    <div style={{ marginBottom: 18 }}>
      <label htmlFor={id} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 8 }}>
        {icon} {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={e => set(e.target.value)}
        placeholder={placeholder}
        style={{
          width: '100%', boxSizing: 'border-box',
          background: 'var(--s3)', border: '1px solid var(--br)',
          borderRadius: 12, padding: '11px 14px', color: 'var(--t)',
          fontSize: 14, fontFamily: 'var(--font)', outline: 'none',
        }}
      />
      {hint && <p style={{ fontSize: 12, color: 'var(--t3)', marginTop: 6 }}>{hint}</p>}
    </div>
  )

  // Toggle row — settings persist instantly (updateSettings writes to profiles.settings).
  // A label, so a press anywhere on the row turns the switch.
  const toggleRow = (label: string, desc: string, icon: any, on: boolean, onToggle: () => void) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 0', cursor: 'pointer' }}>
      <span style={{ width: 34, height: 34, borderRadius: 10, background: 'var(--s3)', border: '1px solid var(--br)', color: on ? 'var(--accent-text)' : 'var(--t3)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{icon}</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: 'var(--t)' }}>{label}</span>
        <span style={{ display: 'block', fontSize: 12, color: 'var(--t3)', lineHeight: 1.4 }}>{desc}</span>
      </span>
      <button type="button" role="switch" onClick={onToggle} aria-checked={on} aria-label={label} style={{ width: 44, height: 26, borderRadius: 999, border: 'none', cursor: 'pointer', flexShrink: 0, background: on ? 'var(--accent)' : 'rgba(244,243,246,.22)', position: 'relative', transition: 'background-color .2s, scale .16s, filter .16s' }}>
        <span style={{ position: 'absolute', top: 3, left: on ? 21 : 3, width: 20, height: 20, borderRadius: '50%', background: on ? '#fff' : '#d8d7de', transition: 'left .2s, background-color .2s' }} />
      </button>
    </label>
  )

  const handleLogout = async () => { await supabase.auth.signOut(); toast.success('Logged out'); router.push('/'); router.refresh() }
  const navUser = (!loading && userId)
    ? { id: userId, name: fullName || 'User', role: role ? role[0].toUpperCase() + role.slice(1) : undefined, avatarUrl, semester }
    : null
  const navProps = { active: '/settings', user: navUser, isAdmin: role === 'owner' || role === 'admin', loading, onLogout: handleLogout }

  if (loading) {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
        <SiteNavView {...navProps} />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh', color: 'var(--t3)' }}>
          <Loader2 size={20} className="animate-spin" />
        </div>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <SiteNavView {...navProps} />
      <main style={{ maxWidth: 560, margin: '0 auto', padding: '28px 16px 48px' }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--t)', marginBottom: 4 }}>Settings</h1>
        <p style={{ color: 'var(--t3)', fontSize: 13.5, marginBottom: 26 }}>Manage your account information.</p>

        <section style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22, marginBottom: 18 }}>
          <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', marginBottom: 18 }}>Profile</h2>
          {field('full-name', 'Full name', <User size={13} />, fullName, setFullName, 'Your full name')}
          {field('nickname', 'Nickname', <AtSign size={13} />, nickname, setNickname, 'e.g. The Survivor', 'Shown subtly under your name on your profile. Optional.')}
        </section>

        <section style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22, marginBottom: 22 }}>
          <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', marginBottom: 6 }}>Contact</h2>
          <p style={{ fontSize: 12.5, color: 'var(--t3)', marginBottom: 18 }}>Private — visible only to you.</p>
          {contactFailed ? (
            <p style={{ fontSize: 13.5, color: 'var(--t2)', lineHeight: 1.6 }}>Your phone and email could not be loaded. Reload the page to see or change them.</p>
          ) : (<>
          {field('phone', 'Phone', <Phone size={13} />, phone, setPhone, '+20 1X XXX XXXX')}
          {field('contact-email', 'Email', <Mail size={13} />, contactEmail, setContactEmail, 'you@gmail.com', 'Signed up with a student ID? Add your email here so you can receive notifications.')}
          </>)}
        </section>

        <section style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22, marginBottom: 22 }}>
          <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', marginBottom: 6 }}>Sign-in methods</h2>
          <p style={{ fontSize: 12.5, color: 'var(--t3)', marginBottom: 16 }}>Connect Google to sign in with one tap — it stays the same account, with all your data.</p>

          {/* One row for every connected Google, with its address: an address you do not know is somebody else's. */}
          {(googleLinked ? google : [null]).map(g => (
          <div key={g?.identity_id ?? 'none'} style={{ padding: '12px 14px', borderRadius: 12, background: 'var(--s3)', border: '1px solid var(--br)', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ width: 34, height: 34, borderRadius: 10, background: 'var(--s2)', border: '1px solid var(--br)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 15, fontWeight: 800, color: 'var(--t)' }}>G</span>
            <div style={{ flex: 1, minWidth: 130 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--t)' }}>Google</div>
              <div style={{ fontSize: 12, color: 'var(--t3)', overflowWrap: 'anywhere' }}>{g ? g.identity_data?.email || 'Connected' : 'Not connected yet.'}</div>
            </div>
            {g ? (<>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--accent-green)', flexShrink: 0 }}>✓ Connected</span>
              {identities.length > 1 && dropping !== g.identity_id && (
                <button onClick={() => { setDropPw(''); setDropping(g.identity_id) }} disabled={dropBusy} className="btn-ghost btn-sm" style={{ flexShrink: 0 }}>Disconnect</button>
              )}
            </>) : (
              <button onClick={connectGoogle} disabled={linking} className="btn-primary btn-sm" style={{ flexShrink: 0, cursor: linking ? 'wait' : undefined }}>
                {linking ? <Loader2 size={14} className="animate-spin" /> : null} Connect
              </button>
            )}
          </div>
          {g && dropping === g.identity_id && (
            <form onSubmit={e => disconnectGoogle(e, g)} style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--br)' }}>
              <p style={{ fontSize: 13, color: 'var(--t2)', lineHeight: 1.5, marginBottom: 10 }}>
                This Google will not open your account any more.{hasPassword && ' Type your password first, so you are sure you can still sign in.'}
              </p>
              {hasPassword && <>
                <input type="text" autoComplete="username" value={authEmail.replace(/@aiu\.edu\.eg$/i, '')} readOnly hidden />
                <input type="password" autoComplete="current-password" aria-label="Your password" placeholder="Your password" required autoFocus value={dropPw} onChange={e => setDropPw(e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 10, padding: '10px 12px', color: 'var(--t)', fontSize: 14, fontFamily: 'var(--font)', outline: 'none', marginBottom: 10 }} />
              </>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="submit" disabled={dropBusy} className="btn-primary btn-sm" style={{ cursor: dropBusy ? 'wait' : undefined }}>
                  {dropBusy && <Loader2 size={14} className="animate-spin" />} Disconnect
                </button>
                <button type="button" disabled={dropBusy} onClick={() => { setDropPw(''); setDropping(null) }} className="btn-ghost btn-sm">Cancel</button>
              </div>
            </form>
          )}
          </div>
          ))}

          {googleNote && <p role="alert" style={{ fontSize: 13, color: '#f59e0b', marginTop: 12, lineHeight: 1.6 }}>{googleNote}</p>}
          {!googleLinked && authEmail.toLowerCase().endsWith('@aiu.edu.eg') && /@(gmail|googlemail)\.com$/i.test(contactEmail.trim()) && (
            <p style={{ fontSize: 12.5, color: '#38bdf8', marginTop: 12, lineHeight: 1.5 }}>
              You saved a Google email. Tap <b>Connect</b> once (while signed in with your student ID) so that logging in with Google opens <b>this</b> account — never a new one.
            </p>
          )}
        </section>

        <section style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: '14px 22px', marginBottom: 22 }}>
          <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', margin: '8px 0 2px' }}>Notifications</h2>
          <p style={{ fontSize: 12.5, color: 'var(--t3)', marginBottom: 6 }}>Saved instantly.</p>
          {push !== 'none' && toggleRow('On this device', push === 'blocked'
            ? 'Blocked. Allow notifications for AIU Vanguard in the settings of your device, then open the app again'
            : 'They arrive like any app, also when it is closed, instead of by e-mail', <BellRing size={15} />, push === 'on', togglePush)}
          {toggleRow('In-app alerts', "Bell & sound while you're on the site", <Bell size={15} />,
            settings.notifications !== false, () => updateSettings({ notifications: !(settings.notifications !== false) }))}
          {toggleRow('Sound', 'Play a sound for new activity', <Volume2 size={15} />,
            settings.sound !== false, () => updateSettings({ sound: !(settings.sound !== false) }))}
          {toggleRow('Email notifications', push === 'on' ? 'Only when this app cannot be reached' : 'For messages, posts, grades and new course material, unless the app on your phone or computer shows them', <Mail size={15} />,
            settings.emailNotifications !== false, () => updateSettings({ emailNotifications: !(settings.emailNotifications !== false) }))}
        </section>

        <button
          onClick={save}
          disabled={saving}
          className="btn-primary"
          style={{ display: 'flex' }}
        >{saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save changes</button>

        {/* Below "Save changes" on purpose: the password has its own button and is not part of that save. */}
        {hasPassword && (
          <section style={{ background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 16, padding: 22, marginTop: 28 }}>
            <h2 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t)', marginBottom: 6 }}>Change password</h2>
            <p style={{ fontSize: 12.5, color: 'var(--t3)', marginBottom: 18, lineHeight: 1.5 }}>
              {googleLinked
                ? 'For signing in with your student ID.'
                : 'For signing in with your student ID. Connect Google above as a backup, in case you ever forget it.'}
            </p>
            <form onSubmit={changePassword}>
              {/* Tells password managers which saved login to update; it matches what is typed on the login page. */}
              <input type="text" autoComplete="username" value={authEmail.replace(/@aiu\.edu\.eg$/i, '')} readOnly hidden />
              {pwField('current-password', 'Current password', curPw, setCurPw, 'current-password')}
              {pwField('new-password', 'New password', newPw, setNewPw, 'new-password', 'At least 8 characters.')}
              {pwField('new-password-repeat', 'New password again', newPw2, setNewPw2, 'new-password')}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <button type="submit" disabled={changingPw} className="btn-primary" style={{ cursor: changingPw ? 'wait' : undefined }}>
                  {changingPw ? <Loader2 size={15} className="animate-spin" /> : <Lock size={15} />} Change password
                </button>
                <button type="button" onClick={() => setShowPw(v => !v)} aria-pressed={showPw} className="btn-ghost">
                  {showPw ? <EyeOff size={15} /> : <Eye size={15} />} {showPw ? 'Hide passwords' : 'Show passwords'}
                </button>
              </div>
            </form>
          </section>
        )}

        <div style={{ marginTop: 22 }}><UniversitySetting /></div>
        <InstallSetting />
      </main>
    </div>
  )
}
