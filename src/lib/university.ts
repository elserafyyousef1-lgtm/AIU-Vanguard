// src/lib/university.ts — connect the student's university (Microsoft) account.
// Our page → Microsoft's sign-in → public/auth/university.html → Settings → the university-verify function.
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

export interface MyUniversity {
  open: boolean                      // may this person connect an account now?
  state: 'off' | 'test' | 'on'       // test = the owner and admins only
  email: string | null               // connected account
  owner?: boolean
  client_id?: string | null          // owner only
}

/** Has the owner opened this for the person here? Until then nothing on the site mentions it. */
export function useUniversityOpen(ask = true): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!ask) return
    const supabase = createClient()
    void supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session) setOpen(!!(await supabase.rpc('my_university')).data?.open)
    })
  }, [ask])
  return open
}

export const RETURN_PATH = '/auth/university.html'
export const OUTLOOK = 'https://outlook.office.com/mail/'

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...Array.from(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)))

/** Leaves the site for Microsoft's own sign-in page. Returns a message only when that could not start. */
export async function connectUniversity(): Promise<string> {
  const { data, error } = await createClient().rpc('start_university')
  if (error || !data) return error?.code === 'P0001' ? error.message : 'Could not start. Please try again.'
  const verifier = random(), state = random()
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  try { localStorage.setItem('aiu-ms', JSON.stringify({ state, verifier, client: data.client, tenant: data.tenant, at: Date.now() })) }
  catch { return 'Your browser blocks storage on this site, so this cannot work. Try another browser.' }
  window.location.assign(`https://login.microsoftonline.com/${data.tenant}/oauth2/v2.0/authorize?` + new URLSearchParams({
    client_id: data.client, response_type: 'code', response_mode: 'query', redirect_uri: window.location.origin + RETURN_PATH,
    scope: 'openid profile email', state, nonce: data.nonce, code_challenge: challenge, code_challenge_method: 'S256',
    prompt: 'select_account',
  }))
  return ''
}

const SAY: Record<string, string> = {
  linked: 'Your university account is connected.',
  linked_other_id: 'Connected. The number in your university e-mail is not the student ID on your profile, so an admin will check it.',
  taken: 'This university account is already connected to another AIU Vanguard account. Ask an admin to help.',
  not_university: 'That is not an AIU account. Choose your university e-mail on the Microsoft page.',
  expired: 'That took too long or was opened twice. Please try again.',
  cancelled: 'You cancelled on the Microsoft page. Nothing was connected.',
  refused: 'Microsoft or the university did not allow it.',
  off: 'This is not open yet.',
}

/** Back from Microsoft: finishes the connection, once. null = this visit has nothing to do with it. */
export async function finishUniversity(): Promise<{ ok: boolean; text: string } | null> {
  const q = new URLSearchParams(window.location.search)
  let result = q.get('university')
  if (!result) return null
  if (!['finish', 'expired', 'cancelled', 'refused'].includes(result)) result = 'error'   // a link cannot claim "connected"
  window.history.replaceState(null, '', window.location.pathname)
  if (result === 'finish') {
    let id_token: string | null = null
    try { id_token = localStorage.getItem('aiu-ms-id'); localStorage.removeItem('aiu-ms-id') } catch {}
    if (!id_token) return { ok: false, text: SAY.expired }
    const { data } = await createClient().functions.invoke('university-verify', { body: { id_token } })
    result = String(data?.result || 'error')
  }
  const code = /^AADSTS\d{1,10}$/.test(q.get('code') || '') ? ` (${q.get('code')})` : ''
  return { ok: result.startsWith('linked'), text: (SAY[result] || 'Could not connect. Please try again.') + code }
}
