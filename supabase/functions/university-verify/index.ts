// university-verify — the last step of "connect your university account". The browser sends the ID token that
// Microsoft gave it; this checks the signature and links the account to whoever is signed in here.
// It never sees a password or an e-mail message, and it stores no token.
import { createClient } from '@supabase/supabase-js'
import { createRemoteJWKSet, errors, type JWTVerifyGetKey } from 'jose'
import { check, jwksUrl } from './check.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (result: string, status = 200) =>
  new Response(JSON.stringify({ result }), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

let keys: JWTVerifyGetKey | null = null   // Microsoft's public keys, kept while this instance lives

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: { user } } = await admin.auth.getUser(jwt)
    if (!user) return reply('signed_out', 401)

    const { id_token } = await req.json().catch(() => ({}))
    if (typeof id_token !== 'string' || id_token.length > 10000) return reply('invalid', 400)

    const [tenant, client] = await Promise.all(['ms_tenant_id', 'ms_client_id'].map(async (k) =>
      (await admin.rpc('internal_config', { p_key: k })).data as string | null))
    if (!tenant || !client) return reply('off')

    keys ??= createRemoteJWKSet(new URL(jwksUrl(tenant)))
    let who
    try { who = await check(id_token, keys, tenant, client) }
    catch (e) {
      console.error('[university-verify] token refused', (e as { code?: string })?.code ?? String(e).slice(0, 120))
      return e instanceof errors.JOSEError && e.code !== 'ERR_JWKS_TIMEOUT' ? reply('invalid') : reply('error', 502)
    }
    if (!who) return reply('not_university')

    const { data, error } = await admin.rpc('finish_university', { p_user: user.id, p_nonce: who.nonce, p_oid: who.oid, p_email: who.email })
    if (error) { console.error('[university-verify] save failed', error.message); return reply('error', 500) }
    return reply(data as string)
  } catch (e) {
    console.error('[university-verify] error', String(e).slice(0, 300))
    return reply('error', 500)
  }
})
