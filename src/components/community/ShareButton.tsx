'use client'
// src/components/community/ShareButton.tsx
// Sends a post to somebody outside the site: the phone's own share sheet when there is one, otherwise
// WhatsApp, Telegram or a copied link. The link opens /p/<id>, which can be read without an account.
import { useEffect, useRef, useState } from 'react'
import { Share2, Link2, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import css from './community.module.css'

export function ShareButton({ id, author, text }: { id: string; author?: string | null; text?: string | null }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc) }
  }, [open])

  const link = () => `${window.location.origin}/p/${id}`
  const words = () => {
    const t = (text || '').replace(/\s+/g, ' ').trim()
    return t ? (t.length > 120 ? t.slice(0, 120).trimEnd() + '…' : t) : `A post by ${author || 'a student'} on AIU Vanguard`
  }

  const press = async () => {
    // Phones and tablets have a share sheet with every app on it. On a computer a small menu is quicker.
    if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'AIU Vanguard', text: words(), url: link() }); return }
      catch (e: any) { if (e?.name === 'AbortError') return }   // closed the sheet; anything else falls back to the menu
    }
    setOpen(o => !o)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link())
      setCopied(true); setTimeout(() => { setCopied(false); setOpen(false) }, 1200)
    } catch {
      setOpen(false)
      toast(link(), { duration: 12_000 })   // copying is blocked: show the link so it can be copied by hand
    }
  }

  const dot = (color: string) => <span aria-hidden style={{ width:9, height:9, borderRadius:'50%', background:color, margin:'0 3px', flexShrink:0 }} />

  return (
    <div ref={wrap} style={{ position:'relative', marginLeft:'auto' }}>
      <button
        type="button"
        onClick={press}
        aria-label="Share this post outside the site"
        aria-expanded={open}
        title="Share"
        className={css.act}
      >
        <Share2 size={18} /> Share
      </button>
      {open && (
        <div style={{
          position:'absolute', right:0, bottom:'calc(100% + 6px)', zIndex:10, minWidth:184, padding:6, animation:'menuIn .14s var(--ease-premium)',
          background:'var(--s2)', border:'1px solid var(--br2)', borderRadius:'var(--r-md)', boxShadow:'var(--shadow-md)',
        }}>
          <a className="menu-item" target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}
            href={`https://wa.me/?text=${encodeURIComponent(`${words()}\n${link()}`)}`}>{dot('#25d366')} WhatsApp</a>
          <a className="menu-item" target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}
            href={`https://t.me/share/url?url=${encodeURIComponent(link())}&text=${encodeURIComponent(words())}`}>{dot('#29a9eb')} Telegram</a>
          <button type="button" className="menu-item" onClick={copy}>
            {copied ? <Check size={15} style={{ color:'var(--accent-green)' }} /> : <Link2 size={15} />} {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      )}
    </div>
  )
}
