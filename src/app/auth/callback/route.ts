// src/app/auth/callback/route.ts — OAuth landing (Google → Supabase → here).
// Exchanges the one-time code for a session cookie, then sends the user on.
// Google accounts start without a student ID, so they pass through /onboarding first.
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeRedirect } from '@/lib/safeRedirect'

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const next = safeRedirect(searchParams.get('next'), origin)

  if (code) {
    const supabase = createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      // Ask for the ID now, then onboarding goes on to `next`. If this check itself fails, let the
      // person in: a hiccup here must never lock anyone out.
      const { data: contact, error: contactErr } = await supabase.rpc('my_contact')
      const sid = (Array.isArray(contact) ? contact[0] : contact)?.student_id
      const { data: { user } } = await supabase.auth.getUser()
      const { data: me } = user ? await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle() : { data: null }
      const student = ['student', 'rep'].includes((me as any)?.role)      // staff have no student ID to give
      if (!contactErr && !sid && student && !next.startsWith('/onboarding')) {
        return NextResponse.redirect(`${origin}/onboarding?next=${encodeURIComponent(next)}`)
      }
      return NextResponse.redirect(`${origin}${next}`)
    }
  }
  // "Connect Google" in Settings was refused: the person is still signed in, so say it there.
  if (next.startsWith('/settings')) {
    const why = searchParams.get('error_code') === 'identity_already_exists' ? 'taken' : 'failed'
    return NextResponse.redirect(`${origin}/settings?google=${why}`)
  }
  return NextResponse.redirect(`${origin}/login?error=oauth`)
}
