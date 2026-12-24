'use client'
// src/components/layout/SiteNavView.tsx — the UNIFIED site nav (presentational).
// One nav for the whole site (guest + signed-in, all roles). Desktop ≥1024: brand + main
// links inline + util cluster + avatar menu. Tablet/mobile <1024: brand + bell +
// hamburger → MobileDrawer with every link + the util cluster + account actions.
//
// Link definitions come from the single source of truth in '@/lib/navigation'. The util
// cluster (Search/CommandPalette, OnlineCounter, NotificationBell) lives HERE so
// nothing is lost vs the old Navbar / AppShell header.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useEffect } from 'react'
import { Menu, Command, ChevronDown, UserCircle, Settings, LogOut } from 'lucide-react'
import { useUIStore } from '@/lib/store'
import { OnlineCounter } from '@/components/ui/OnlineCounter'
import { NotificationBell } from '@/components/ui/NotificationBell'
import { InstallBar } from '@/components/ui/InstallBar'
import { CommandPalette } from '@/components/ui/CommandPalette'
import { VanguardAI } from '@/components/ai/VanguardAI'
import { Dropdown } from '@/components/ui/Dropdown'
import { Button } from '@/components/ui/Button'
import { MobileDrawer } from './MobileDrawer'
import { goOnline } from '@/lib/presence'
import { getNotifications, onScreen, subscribeNotifications } from '@/lib/notificationStore'
import {
  mainNavLinks, accountLinks,
  setNavAuthSnapshot, getNavAuthSnapshot, clearNavAuthSnapshot, type NavUser,
} from '@/lib/navigation'

/** How many chats have something new, beside the word Messages. It comes from the bell's list: no request of its own. */
function ChatCount() {
  const count = () => getNotifications().filter(n => n.type === 'message' && n.conversation_id && !n.read_at && !onScreen(n)).length
  const [n, setN] = useState(0)
  useEffect(() => { setN(count()); return subscribeNotifications(() => setN(count())) }, [])
  return n > 0 ? <span className="nav-count" aria-label={`${n} unread ${n === 1 ? 'chat' : 'chats'}`}>{n > 9 ? '9+' : n}</span> : null
}

export interface SiteNavUser { id?: string; name: string; role?: string; avatarUrl?: string | null; semester?: number | null }

export function SiteNavView({ active, user, isAdmin = false, loading, onLogout }: {
  active?: string
  user?: SiteNavUser | null
  isAdmin?: boolean
  loading?: boolean   // pass the page's auth-loading flag so the snapshot can be invalidated
  onLogout?: () => void
}) {
  const router = useRouter()
  const [drawer, setDrawer] = useState(false)
  const { setCmdOpen } = useUIStore()

  // Remember the signed-in identity for the tab so the role-aware nav doesn't flicker to the
  // guest links while a freshly-mounted page revalidates its session (display only — see
  // navigation.ts). When a real user is passed, the page is the source of truth; while a page
  // is still loading (user null), fall back to the last known identity. When a page resolves
  // with NO user (loading === false && !user — expiry / logout-elsewhere), DROP the snapshot
  // so it can never outlive the session (matters once SiteNav reaches a public page).
  useEffect(() => {
    if (user) setNavAuthSnapshot(user, isAdmin)
    else if (loading === false) clearNavAuthSnapshot()
  }, [user, isAdmin, loading])
  useEffect(() => { if (user?.id) void goOnline(user.id) }, [user?.id])
  const snap = getNavAuthSnapshot()
  const resolvedNoUser = !user && loading === false
  const effUser: NavUser | null = user ?? (resolvedNoUser ? null : snap?.user ?? null)
  const effAdmin = user ? isAdmin : (resolvedNoUser ? false : (snap?.isAdmin ?? false))
  const authed = !!effUser
  const links = mainNavLinks(authed, effAdmin, effUser?.semester)
  const account = accountLinks(effUser?.id)
  const initial = (effUser?.name || 'U').trim()[0]?.toUpperCase() || 'U'
  const handleLogout = () => { clearNavAuthSnapshot(); onLogout?.() }
  // "Courses" highlights on ANY /semesters/* page (your semester or another one).
  const isOn = (href: string) =>
    active === href || (href.startsWith('/semesters/') && !!active?.startsWith('/semesters/'))

  // Ctrl/Cmd+K opens the command palette.
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setCmdOpen(true) } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [setCmdOpen])

  const Avatar = ({ size = 28 }: { size?: number }) => (
    <span className="sitenav-avatar" style={{ width: size, height: size, fontSize: size * 0.43 }}>
      {effUser?.avatarUrl ? <img src={effUser.avatarUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initial}
    </span>
  )

  return (
    <>
      <InstallBar />
      <nav className="sitenav" aria-label="Primary">
        {/* Brand */}
        <Link href={authed ? '/dashboard' : '/'} className="sitenav-brand">
          <span style={{ width: 38, height: 38, borderRadius: 'var(--r-sm)', background: 'var(--void, var(--accent))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: 13, boxShadow: '0 0 0 1px var(--crimson-line), var(--shadow-crimson)' }}>AIU</span>
          <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.05 }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, letterSpacing: '-0.01em', color: 'var(--t)' }}>AIU <span style={{ color: 'var(--accent-2)' }}>Vanguard</span></strong>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, letterSpacing: '0.18em', color: 'var(--t3)', textTransform: 'uppercase', marginTop: 2 }}>CS Department</span>
          </span>
        </Link>

        {/* Main links (desktop inline) */}
        <div className="sitenav-links">
          {links.map(l => (
            <Link key={l.href} href={l.href} prefetch={false} className={`topnav-link ${isOn(l.href) ? 'on' : ''}`} aria-current={isOn(l.href) ? 'page' : undefined}>
              {l.label}{l.href === '/messages' && <ChatCount />}
            </Link>
          ))}
        </div>

        {/* Right utils */}
        <div className="sitenav-utils">
          {authed && (
            <button className="sitenav-search" onClick={() => setCmdOpen(true)} aria-label="Search">
              <Command size={13} /><span>Search</span><kbd>K</kbd>
            </button>
          )}
          <div className="sitenav-online"><span className="dot" /><OnlineCounter /></div>
          {authed && <VanguardAI />}
          {authed && <NotificationBell />}
          {/* Theme toggle removed pending real light-mode support — the app is dark-only
              (see <html className="dark"> in app/layout.tsx). Re-add here when a light
              theme actually applies to the DOM. */}

          {authed ? (
            <Dropdown
              align="right"
              ariaLabel="Account menu"
              triggerClassName="sitenav-avatar-btn"
              trigger={<><Avatar /><span className="sitenav-avatar-name">{(effUser!.name || 'Account').split(/\s+/)[0]}</span><ChevronDown size={14} style={{ color: 'var(--t3)' }} /></>}
              items={[
                { label: 'Profile', icon: <UserCircle size={15} />, onClick: () => router.push(account[0].href) },
                { label: 'Settings', icon: <Settings size={15} />, onClick: () => router.push(account[1].href) },
                { label: 'Log out', icon: <LogOut size={15} />, onClick: handleLogout, danger: true },
              ]}
            />
          ) : (
            <span className="sitenav-auth">
              <Button href="/login" variant="ghost" size="sm">Sign in</Button>
              <Button href="/login" size="sm">Get started</Button>
            </span>
          )}

          {/* Hamburger (tablet + mobile) */}
          <button className="sitenav-ham" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer}>
            <Menu size={18} />
          </button>
        </div>
      </nav>

      {/* Tablet + mobile drawer */}
      <MobileDrawer open={drawer} onClose={() => setDrawer(false)} ariaLabel="Navigation">
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '16px 12px' }}>
          <div style={{ padding: '0 10px 14px' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--t)' }}>AIU <span style={{ color: 'var(--accent-2)' }}>Vanguard</span></strong>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {links.map(l => (
              <Link key={l.href} href={l.href} prefetch={false} onClick={() => setDrawer(false)} className={`side-link ${isOn(l.href) ? 'on' : ''}`}>
                {l.label}{l.href === '/messages' && <ChatCount />}
              </Link>
            ))}
          </div>

          {/* OnlineCounter is singleton-safe, so a second instance here is fine. */}
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {authed && (
              <button onClick={() => { setCmdOpen(true); setDrawer(false) }} className="side-link" style={{ background: 'var(--s3)' }}>
                <Command size={16} /> Search
              </button>
            )}
            <div className="sitenav-online" style={{ alignSelf: 'flex-start' }}><span className="dot" /><OnlineCounter /></div>
          </div>

          <div style={{ flex: 1 }} />

          {authed ? (
            <div style={{ borderTop: '1px solid var(--br)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 10px 10px' }}>
                <Avatar size={34} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--t)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{effUser!.name}</span>
                  {effUser!.role && <span style={{ display: 'block', fontSize: 12, color: 'var(--t3)' }}>{effUser!.role}</span>}
                </span>
              </div>
              <Link href={account[0].href} prefetch={false} onClick={() => setDrawer(false)} className="side-link"><UserCircle size={16} /> Profile</Link>
              <Link href={account[1].href} prefetch={false} onClick={() => setDrawer(false)} className="side-link"><Settings size={16} /> Settings</Link>
              <button onClick={() => { setDrawer(false); handleLogout() }} className="side-link" style={{ color: '#ff7b7b' }}><LogOut size={16} /> Log out</button>
            </div>
          ) : (
            <div style={{ borderTop: '1px solid var(--br)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Button href="/login" variant="ghost" onClick={() => setDrawer(false)} style={{ justifyContent: 'center' }}>Sign in</Button>
              <Button href="/login" onClick={() => setDrawer(false)} style={{ justifyContent: 'center' }}>Get started</Button>
            </div>
          )}
        </div>
      </MobileDrawer>

      <CommandPalette />
    </>
  )
}
