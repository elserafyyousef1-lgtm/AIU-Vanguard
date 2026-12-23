'use client'
// src/app/community/[course]/page.tsx
// Per-course community. Reuses the exact same CommunityView
// component as the general feed, just filtered to this course.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { SiteNav } from '@/components/layout/SiteNav'
import { SiteNavView } from '@/components/layout/SiteNavView'
import { CommunityView } from '@/components/community/CommunityView'

export default function CourseCommunityPage() {
  const params = useParams()
  const course = (params?.course as string || '').toUpperCase()
  const [status, setStatus] = useState<'loading' | 'found' | 'missing' | 'failed'>('loading')

  // The courses table decides which communities exist (RLS hides unpublished ones from students).
  useEffect(() => {
    let active = true
    setStatus('loading')
    createClient().from('courses').select('code').eq('code', course).maybeSingle()
      .then(({ data, error }) => { if (active) setStatus(error ? 'failed' : data ? 'found' : 'missing') })
    return () => { active = false }
  }, [course])

  if (status === 'found') return <CommunityView courseFilter={course} />

  return (
    <div style={{ minHeight:'100dvh', background:'var(--bg)' }}>
      {status === 'loading' ? <SiteNavView active="/community" loading /> : <SiteNav active="/community" />}
      <main style={{ maxWidth:680, margin:'0 auto', padding:'80px 20px', textAlign:'center', color:'var(--t3)' }}>
        {status === 'loading' ? (
          <Loader2 size={20} className="animate-spin" style={{ margin:'0 auto' }} />
        ) : (
          <>
            <p style={{ marginBottom:16 }}>
              {status === 'missing' ? 'This course community doesn’t exist.' : 'Couldn’t load this course community. Check your connection, then reload the page.'}
            </p>
            <Link href="/community" style={{ padding:'8px 16px', borderRadius:10, background:'var(--accent)', color:'white', textDecoration:'none', fontSize:13, fontWeight:700 }}>Back to Community</Link>
          </>
        )}
      </main>
    </div>
  )
}