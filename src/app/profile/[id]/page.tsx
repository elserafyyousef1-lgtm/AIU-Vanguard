'use client'
// src/app/profile/[id]/page.tsx
// ───────────────────────────────────────────────────────────
// Public profile page. Shows avatar, name, role, bio.
// - Owner of the profile can edit their bio.
// - A student viewing a staff profile sees a "Message" button.
// ───────────────────────────────────────────────────────────
import { useEffect, useState, type CSSProperties } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { saveAvatar } from '@/lib/avatar'
import { readyImage } from '@/lib/image'
import { createClient } from '@/lib/supabase/client'
import { openConversation } from '@/lib/chat'
import { useAuth } from '@/hooks/useAuth'
import { SiteNavView } from '@/components/layout/SiteNavView'
import { Confirm, type Ask } from '@/components/ui/Confirm'
import { Lightbox } from '@/components/ui/Lightbox'
import toast from 'react-hot-toast'
import { Loader2, MessageSquare, Pencil, Check, Linkedin, Camera, ImagePlus, X, Github, Award, BadgeCheck } from 'lucide-react'
import css from './profile.module.css'

// Render-side safety net: only ever emit an href for an http(s) URL. Blocks javascript:/data:
// schemes from becoming a clickable link even if bad data slipped past the DB constraint.
const safeUrl = (u: string | null | undefined): string | undefined => {
  if (!u) return undefined
  try { const p = new URL(u); return (p.protocol === 'https:' || p.protocol === 'http:') ? u : undefined }
  catch { return undefined }
}

const MAX_GALLERY = 30, MAX_CERTS = 30
const SHOWN = 6                           // how many are on the page before "Show all"

const roleMeta = (r?: string) => {
  switch (r) {
    case 'owner':  return { label: 'Owner', color: '#f59e0b' }
    case 'admin':  return { label: 'Admin', color: '#6366f1' }
    case 'doctor': return { label: 'Doctor', color: '#10b981' }
    case 'master': return { label: 'Master', color: '#8b5cf6' }
    case 'guider': return { label: 'Guider', color: '#06b6d4' }
    default:       return { label: 'Student', color: 'var(--t3)' }
  }
}

export default function ProfilePage() {
  const params = useParams()
  const router = useRouter()
  const profileId = params?.id as string
  const { userId, profile: myProfile, isAdmin, role: myRole, loading: authLoading } = useAuth()
  const supabase = createClient()

  const handleLogout = async () => { await supabase.auth.signOut(); toast.success('Logged out'); router.push('/'); router.refresh() }
  const navUser = (!authLoading && userId)
    ? { id: userId, name: (myProfile as any)?.full_name || 'User', role: roleMeta(myRole ?? undefined).label, avatarUrl: (myProfile as any)?.avatar_url ?? null, semester: (myProfile as any)?.semester ?? null }
    : null
  const navProps = { user: navUser, isAdmin, loading: authLoading, onLogout: handleLogout }

  const [profile, setProfile] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [bioText, setBioText] = useState('')
  const [linkedinText, setLinkedinText] = useState('')
  const [githubText, setGithubText] = useState('')
  const [certName, setCertName] = useState('')
  const [certUrl, setCertUrl] = useState('')
  const [savingCert, setSavingCert] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [uploadingGallery, setUploadingGallery] = useState('')   // "2/5" while photos go up
  const [lightbox, setLightbox] = useState<number | null>(null)
  const [allPhotos, setAllPhotos] = useState(false)
  const [allCerts, setAllCerts] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [verified, setVerified] = useState(false)   // connected a real university account

  useEffect(() => {
    if (!profileId) return
    const load = async () => {
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name, nickname, role, avatar_url, bio, linkedin, github, certificates, bio_images')
        .eq('id', profileId)
        .single()
      setProfile(data)
      setBioText(data?.bio || '')
      setLinkedinText(data?.linkedin || '')
      setGithubText(data?.github || '')
      setLoading(false)
    }
    load()
    setVerified(false)
    supabase.from('university_accounts').select('user_id').eq('user_id', profileId).eq('matches', true).maybeSingle().then(({ data }) => setVerified(!!data))
  }, [profileId])

  const isSelf = userId === profileId

  const saveBio = async () => {
    // Light validation: LinkedIn must be empty or a linkedin.com URL
    let link = linkedinText.trim()
    if (link && !link.startsWith('http')) link = 'https://' + link
    if (link && !/^https:\/\/(www\.)?linkedin\.com\//i.test(link)) {
      toast.error('Please enter a valid LinkedIn URL.')
      return
    }
    let gh = githubText.trim()
    if (gh && !gh.startsWith('http')) gh = 'https://' + gh
    if (gh && !/^https:\/\/(www\.)?github\.com\//i.test(gh)) {
      toast.error('Please enter a valid GitHub URL.')
      return
    }
    setSaving(true)
    const { error } = await supabase
      .from('profiles')
      .update({ bio: bioText.trim(), linkedin: link || null, github: gh || null })
      .eq('id', userId)
    setSaving(false)
    if (error) { toast.error('Could not save. Please try again.'); return }
    setProfile((p: any) => ({ ...p, bio: bioText.trim(), linkedin: link || null, github: gh || null }))
    setGithubText(gh)
    setLinkedinText(link)
    setEditing(false)
    toast.success('Profile updated.')
  }

  // Change profile photo (only on your own profile)
  const uploadAvatar = async (file: File | null) => {
    if (!file || !userId) return
    if (!file.type.startsWith('image/')) { toast.error('Please choose an image file.'); return }
    if (file.size > 5 * 1024 * 1024) { toast.error('Image must be under 5 MB.'); return }
    setUploadingAvatar(true)
    try {
      const url = await saveAvatar(userId, file, (profile as any)?.avatar_url)
      setProfile((p: any) => ({ ...p, avatar_url: url }))
      toast.success('Photo updated.')
    } catch {
      toast.error('Could not upload the photo. Please try again.')
    } finally {
      setUploadingAvatar(false)
    }
  }

  // The list as it is saved right now: it may have changed since this page (or a question on it) was opened.
  const savedList = async <T,>(column: 'bio_images' | 'certificates'): Promise<T[] | null> => {
    const { data, error } = await supabase.from('profiles').select(column).eq('id', userId!).single()
    return error ? null : (((data as any)[column] as T[] | null) || [])
  }

  // ── Photo gallery ──
  const addGalleryPhotos = async (picked: File[]) => {
    if (!picked.length || !userId) return
    const current: string[] = profile?.bio_images || []
    const files = picked.slice(0, MAX_GALLERY - current.length)
    setUploadingGallery(`1/${files.length}`)
    const photos = supabase.storage.from('avatars')
    const paths: string[] = []
    let failed = 0, why = ''
    for (const [i, f] of files.entries()) {
      setUploadingGallery(`${i + 1}/${files.length}`)
      try {
        const pic = await readyImage(f)          // a big photo is made light first
        if (typeof pic === 'string') { why = pic; throw new Error(pic) }
        const path = `${userId}/gallery-${crypto.randomUUID()}.${(pic.type.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '')}`
        const { error } = await photos.upload(path, pic)
        if (error) throw error
        paths.push(path)
      } catch { failed++ }                       // the others still go up
    }
    if (paths.length) {
      const now = await savedList<string>('bio_images')
      const next = [...(now || []), ...paths.map(p => photos.getPublicUrl(p).data.publicUrl)]
      const { error } = now ? await supabase.from('profiles').update({ bio_images: next }).eq('id', userId) : { error: true }
      if (error) { void photos.remove(paths); failed = files.length }
      else { setProfile((p: any) => ({ ...p, bio_images: next })); setAllPhotos(true) }
    }
    setUploadingGallery('')
    if (failed) toast.error((failed === files.length ? 'Could not add the photos. ' : `${failed} of ${files.length} photos could not be added. `) + (why || 'Please try again.'))
    else toast.success(files.length < picked.length ? `Added ${files.length}. The limit is ${MAX_GALLERY} photos.` : files.length === 1 ? 'Photo added.' : 'Photos added.')
  }

  const removeGalleryPhoto = async (url: string) => {
    if (!userId) return
    const now = await savedList<string>('bio_images')
    const next = (now || []).filter(u => u !== url)
    const { error } = now ? await supabase.from('profiles').update({ bio_images: next }).eq('id', userId) : { error: true }
    if (error) { toast.error('Could not remove the photo.'); return }
    setProfile((p: any) => ({ ...p, bio_images: next }))
    const file = url.split('/avatars/')[1]?.split('?')[0]
    if (file?.startsWith(`${userId}/gallery-`)) void supabase.storage.from('avatars').remove([file])   // the file goes too
  }

  // ── Certificates (name + verify link, e.g. Coursera) ──
  const addCertificate = async () => {
    if (!userId) return
    const name = certName.trim()
    let url = certUrl.trim()
    if (!name || !url) { toast.error('Please fill the certificate name and link.'); return }
    if (!url.startsWith('http')) url = 'https://' + url
    const current: { name: string; url: string }[] = profile?.certificates || []
    if (current.length >= MAX_CERTS) { toast.error(`Maximum ${MAX_CERTS} certificates.`); return }
    setSavingCert(true)
    const now = await savedList<{ name: string; url: string }>('certificates')
    const next = [...(now || []), { name, url }]
    const { error } = now ? await supabase.from('profiles').update({ certificates: next }).eq('id', userId) : { error: true }
    setSavingCert(false)
    if (error) { toast.error('Could not save. Please try again.'); return }
    setProfile((p: any) => ({ ...p, certificates: next }))
    setCertName(''); setCertUrl(''); setAllCerts(true)
    toast.success('Certificate added.')
  }

  const removeCertificate = async (url: string) => {
    if (!userId) return
    const now = await savedList<{ name: string; url: string }>('certificates')
    const next = (now || []).filter(c => c.url !== url)
    const { error } = now ? await supabase.from('profiles').update({ certificates: next }).eq('id', userId) : { error: true }
    if (error) { toast.error('Could not remove.'); return }
    setProfile((p: any) => ({ ...p, certificates: next }))
  }

  // Open (or create) our conversation
  const messageThem = async () => {
    if (!userId) { router.push('/login?redirect=/profile/' + profileId); return }
    const { id, error } = await openConversation(supabase, userId, profileId)
    if (!id) { toast.error(error || 'Could not start the conversation.'); return }
    router.push(`/messages?c=${id}`)
  }

  if (loading) {
    return (
      <div style={{ minHeight:'100dvh', background:'var(--bg)' }}>
        <SiteNavView {...navProps} />
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'60vh', color:'var(--t3)' }}>
          <Loader2 size={20} className="animate-spin" />
        </div>
      </div>
    )
  }

  if (!profile) {
    return (
      <div style={{ minHeight:'100dvh', background:'var(--bg)' }}>
        <SiteNavView {...navProps} />
        <div style={{ textAlign:'center', padding:'80px 20px', color:'var(--t3)' }}>
          This profile doesn’t exist.
        </div>
      </div>
    )
  }

  const meta = roleMeta(profile.role)

  const words = (profile.full_name || '').trim().split(/\s+/)   // the tick stays on the line of the last name
  const photos: string[] = profile.bio_images || []
  const certs: { name: string; url: string }[] = profile.certificates || []

  return (
    <div style={{ minHeight:'100dvh', background:'var(--bg)' }}>
      <SiteNavView {...navProps} />
      <main style={{ maxWidth:720, margin:'0 auto', padding:'32px 16px 48px' }}>
        <div className={css.card} style={{ '--role': meta.color, '--tint': meta.label === 'Student' ? 'var(--accent)' : meta.color } as CSSProperties}>
          <div className={css.cover} />
          <div className={css.body}>
          <div className={css.top}>
            <div className={css.photo}>
              <div className={css.face}>
                {profile.avatar_url
                  ? <img src={profile.avatar_url} alt="" />
                  : (profile.full_name || 'U')[0].toUpperCase()}
              </div>
              {isSelf && (
                <label title="Change photo" className={css.camera}>
                  <span aria-hidden />
                  {uploadingAvatar ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                  <input type="file" accept="image/*" aria-label="Change photo" onChange={e => uploadAvatar(e.target.files?.[0] || null)} className="sr-only" />
                </label>
              )}
            </div>
            {isSelf
              ? !editing && <button onClick={() => setEditing(true)} className="btn-subtle btn-sm"><Pencil size={15} /> Edit bio</button>
              : <button onClick={messageThem} className="btn-primary btn-sm"><MessageSquare size={15} /> Message</button>}
          </div>

          <h1 className={css.name}>
            {verified ? words.slice(0, -1).join(' ') + ' ' : profile.full_name}
            {verified && <span style={{ whiteSpace:'nowrap' }}>{words[words.length - 1]}{'\u00a0'}<button type="button" className={css.tick} title="Confirmed AIU account" aria-label="Confirmed AIU account"
              onClick={() => toast.success('Confirmed with a real AIU e-mail.', { id:'aiu-tick' })}><BadgeCheck size={21} fill="currentColor" stroke="var(--s2)" /></button></span>}
          </h1>
          <div className={css.who}>
            <span className={css.role}>{meta.label}</span>
            {profile.nickname && <span className={css.nick}>{profile.nickname}</span>}
          </div>

          {/* Bio */}
          <div className={css.about}>
            {editing ? (
              <div>
                <textarea
                  value={bioText}
                  onChange={e => setBioText(e.target.value)}
                  rows={4}
                  aria-label="Bio"
                  placeholder="Write a short bio..."
                  maxLength={300}
                  style={{
                    width:'100%', background:'var(--s3)', border:'1px solid var(--accent)',
                    borderRadius:12, padding:'12px 14px', color:'var(--t)',
                    fontSize:14, fontFamily:'var(--font)', resize:'none', outline:'none', boxSizing:'border-box',
                  }}
                />
                <input
                  value={linkedinText}
                  onChange={e => setLinkedinText(e.target.value)}
                  aria-label="LinkedIn URL"
                  placeholder="LinkedIn URL (optional) — e.g. linkedin.com/in/your-name"
                  style={{
                    width:'100%', marginTop:8, background:'var(--s3)', border:'1px solid var(--br)',
                    borderRadius:12, padding:'10px 14px', color:'var(--t)',
                    fontSize:13.5, fontFamily:'var(--font)', outline:'none', boxSizing:'border-box',
                  }}
                />
                <input
                  value={githubText}
                  onChange={e => setGithubText(e.target.value)}
                  aria-label="GitHub URL"
                  placeholder="GitHub URL (optional) — e.g. github.com/your-username"
                  style={{
                    width:'100%', marginTop:8, background:'var(--s3)', border:'1px solid var(--br)',
                    borderRadius:12, padding:'10px 14px', color:'var(--t)',
                    fontSize:13.5, fontFamily:'var(--font)', outline:'none', boxSizing:'border-box',
                  }}
                />
                <div style={{ display:'flex', gap:8, marginTop:8 }}>
                  <button
                    onClick={saveBio}
                    disabled={saving}
                    className="btn-primary btn-sm"
                  >{saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button>
                  <button
                    onClick={() => { setEditing(false); setBioText(profile.bio || ''); setLinkedinText(profile.linkedin || ''); setGithubText(profile.github || '') }}
                    className="btn-subtle btn-sm"
                  >Cancel</button>
                </div>
              </div>
            ) : (
              <div>
                <p dir="auto" className={css.bio} style={profile.bio ? undefined : { color:'var(--t3)' }}>
                  {profile.bio || (isSelf ? 'No bio yet. Add one so people know who you are.' : 'No bio yet.')}
                </p>
                <div className={css.links}>
                  {safeUrl(profile.linkedin) && (
                    <a
                      href={safeUrl(profile.linkedin)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap btn-sm"
                      style={{
                        display:'inline-flex', alignItems:'center', gap:9, borderRadius:'var(--r-sm)', textDecoration:'none',
                        background:'rgba(10,102,194,0.12)', border:'1px solid rgba(10,102,194,0.4)',
                        color:'#6cb2f7', fontWeight:600, fontFamily:'var(--font-display)',
                      }}
                    >
                      <Linkedin size={14} /> LinkedIn
                    </a>
                  )}
                  {safeUrl(profile.github) && (
                    <a
                      href={safeUrl(profile.github)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-subtle btn-sm"
                    >
                      <Github size={14} /> GitHub
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ── Photo gallery ── */}
          {(photos.length > 0 || isSelf) && (
            <section className={css.part}>
              <div className={css.head}>
                <h2>Photos{photos.length > 0 && <span>{photos.length}</span>}</h2>
                {isSelf && photos.length < MAX_GALLERY && (
                  <label className="btn-subtle btn-sm" aria-disabled={!!uploadingGallery}>
                    {uploadingGallery ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                    {uploadingGallery ? `Adding ${uploadingGallery}` : 'Add photos'}
                    <input type="file" accept="image/*" multiple disabled={!!uploadingGallery} className="sr-only"
                      onChange={e => { const picked = Array.from(e.target.files || []); e.target.value = ''; void addGalleryPhotos(picked) }} />
                  </label>
                )}
              </div>
              {photos.length === 0 ? (
                <p className={css.hint}>Add up to {MAX_GALLERY} photos: certificates, projects, moments you're proud of.</p>
              ) : (
                <div className={css.grid}>
                  {(allPhotos ? photos : photos.slice(0, SHOWN)).map((url, i) => (
                    <div key={url} className={css.cell}>
                      <button type="button" className={css.open} aria-label={`Open photo ${i + 1}`} onClick={() => setLightbox(i)}><img src={url} alt="" loading="lazy" /></button>
                      {isSelf && (
                        <button type="button" className={css.remove} title="Remove photo" aria-label="Remove photo"
                          onClick={() => setAsk({ title:'Remove this photo?', text:'It will be taken off your profile.', yes:'Remove', run:() => removeGalleryPhoto(url) })}
                        ><span><X size={15} /></span></button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {photos.length > SHOWN && <button type="button" className={`btn-subtle btn-sm ${css.more}`} onClick={() => setAllPhotos(v => !v)}>{allPhotos ? 'Show less' : `Show all ${photos.length} photos`}</button>}
            </section>
          )}

          {/* ── Certificates ── */}
          {(certs.length > 0 || isSelf) && (
            <section className={css.part}>
              <div className={css.head}><h2>Certificates{certs.length > 0 && <span>{certs.length}</span>}</h2></div>
              {certs.length === 0 ? (
                <p className={css.hint}>Add certificates with their verify links (Coursera, Udemy, edX...).</p>
              ) : (
                <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                  {(allCerts ? certs : certs.slice(0, SHOWN)).map(c => (
                    <div key={c.url} style={{
                      display:'flex', alignItems:'center', gap:10,
                      padding:'10px 14px', borderRadius:12,
                      background:'var(--s3)', border:'1px solid var(--br)',
                    }}>
                      <Award size={16} style={{ color:'var(--accent-text)', flexShrink:0 }} />
                      <a href={safeUrl(c.url)} target="_blank" rel="noopener noreferrer" style={{
                        flex:1, minWidth:0, display:'flex', alignItems:'center', gap:10, padding:'10px 0', margin:'-10px 0', color:'var(--t)', textDecoration:'none',
                      }}>
                        <span style={{ flex:1, minWidth:0, fontSize:13.5, fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{c.name}</span>
                        <span style={{ fontSize:11, color:'var(--t3)', flexShrink:0 }}>Verify ↗</span>
                      </a>
                      {isSelf && (
                        <button type="button" title="Remove certificate" aria-label="Remove certificate"
                          onClick={() => setAsk({ title:'Remove this certificate?', text:`“${c.name}” will be taken off your profile.`, yes:'Remove', run:() => removeCertificate(c.url) })}
                          style={{ background:'none', border:'none', color:'var(--t3)', cursor:'pointer', padding:12, margin:-10, display:'flex', flexShrink:0, borderRadius:10 }}
                        ><X size={15} /></button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {certs.length > SHOWN && <button type="button" className={`btn-subtle btn-sm ${css.more}`} onClick={() => setAllCerts(v => !v)}>{allCerts ? 'Show less' : `Show all ${certs.length} certificates`}</button>}
              {isSelf && certs.length < MAX_CERTS && (
                <div style={{ display:'flex', gap:8, marginTop:10, flexWrap:'wrap' }}>
                  <input
                    value={certName}
                    onChange={e => setCertName(e.target.value)}
                    aria-label="Certificate name"
                    placeholder="Certificate name (e.g. Machine Learning — Coursera)"
                    style={{
                      flex:'2 1 200px', background:'var(--s3)', border:'1px solid var(--br)',
                      borderRadius:10, padding:'9px 12px', color:'var(--t)',
                      fontSize:13, fontFamily:'var(--font)', outline:'none',
                    }}
                  />
                  <input
                    value={certUrl}
                    onChange={e => setCertUrl(e.target.value)}
                    aria-label="Verify link"
                    placeholder="Verify link"
                    style={{
                      flex:'2 1 160px', background:'var(--s3)', border:'1px solid var(--br)',
                      borderRadius:10, padding:'9px 12px', color:'var(--t)',
                      fontSize:13, fontFamily:'var(--font)', outline:'none',
                    }}
                  />
                  <button
                    onClick={addCertificate}
                    disabled={savingCert}
                    className="btn-primary btn-sm"
                    style={{ flexShrink:0 }}
                  >{savingCert ? '...' : 'Add'}</button>
                </div>
              )}
            </section>
          )}
          </div>
        </div>
      </main>
      {lightbox !== null && photos[lightbox] && <Lightbox src={photos[lightbox]} at={lightbox} of={photos.length} onGo={setLightbox} onClose={() => setLightbox(null)} />}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}
