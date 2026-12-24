// src/lib/university.ts — connect the student's university e-mail. Two ways, each with its own switch in Settings:
// 1) a code: the university-code function mails it, the person types it back. Needs nobody's permission.
// 2) Microsoft: our page → Microsoft's sign-in → public/auth/university.html → Settings → the university-verify
//    function. Works only after the university's IT registers the app and the owner pastes its ID.
import { useEffect, useState } from 'react'
import { FunctionRegion } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'

export type SwitchState = 'off' | 'test' | 'on'       // test = the owner and admins only
export interface MyUniversity {
  open: boolean                      // may this person connect now, by either way?
  code: boolean                      // …by a code
  microsoft: boolean                 // …by Microsoft's page
  state: SwitchState                 // Microsoft's switch
  email: string | null               // connected address
  waiting: string | null             // a code went to this address and can still be typed
  owner?: boolean                    // the rest: owner only
  client_id?: string | null
  code_state?: SwitchState
  announced?: boolean                // everybody has already been told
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
  linked: 'Your university e-mail is connected.',
  linked_other_id: 'Connected. The number in your university e-mail is not the student ID on your profile, so an admin will check it.',
  taken: 'This university account is already connected to another AIU Vanguard account. Ask an admin to help.',
  not_university: 'That is not an AIU account. Choose your university e-mail on the Microsoft page.',
  expired: 'That took too long or was opened twice. Please try again.',
  cancelled: 'You cancelled on the Microsoft page. Nothing was connected.',
  refused: 'Microsoft or the university did not allow it.',
  off: 'This is not open yet.',
  signed_out: 'You were signed out. Sign in again, then come back here.',
}

const SAY_CODE: Record<string, string> = {
  ...SAY,
  not_university: 'That is not an AIU e-mail. It ends with @aiu.edu.eg, like first.last.2025@aiu.edu.eg.',
  number: 'That is your student ID. Write the e-mail you open Outlook with, like first.last.2025@aiu.edu.eg.',
  wait: 'You asked for a code less than a minute ago. Wait a minute, then press the button again.',
  too_many: 'That was a lot of codes for one day. Please try again tomorrow.',
  busy: 'Too many people are doing this today. Please try again tomorrow.',
  not_sent: 'The e-mail could not be sent. Please try again in a few minutes.',
  code_wrong: 'That is not the code. Look at the newest e-mail and try again.',
  code_expired: 'This code does not work any more. Ask for a new one.',
}
/** The address a code went to that can still be typed; null = none. */
export const waitingFor = async (): Promise<string | null> => (await createClient().rpc('my_university')).data?.waiting ?? null
const say = (r: string) => ({ result: r, text: SAY_CODE[r] || 'That did not work. Please try again.' })

/**
 * Mails a code to the university address. result 'sent' = it is on its way.
 * Always from Frankfurt: Brevo accepts our key only from addresses the owner approved, and those are Frankfurt's.
 * Without a region the function runs near the visitor (Zurich for Egypt) and Brevo refuses.
 */
export async function sendCode(email: string) {
  const { data, error } = await createClient().functions.invoke('university-code', { body: { email }, region: FunctionRegion.EuCentral1 })
  const status = (error as { context?: { status?: number } } | null)?.context?.status
  return say(String(data?.result || (status === 401 ? 'signed_out' : 'error')))
}

/** The code from the e-mail. result 'linked' = done. */
export async function confirmCode(code: string) {
  const { data, error } = await createClient().rpc('finish_university_code', { p_code: code })
  return say(error?.code === '42501' ? 'signed_out' : String(data || 'error'))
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
