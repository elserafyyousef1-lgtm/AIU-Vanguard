// Is this ID token really Microsoft's word that somebody signed in to our app with an AIU account?
import { jwtVerify, type JWTVerifyGetKey } from 'jose'

export const jwksUrl = (tenant: string) => `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`

export async function check(idToken: string, keys: JWTVerifyGetKey, tenant: string, client: string) {
  const issuer = `https://login.microsoftonline.com/${tenant}/v2.0`
  const { payload: p } = await jwtVerify(idToken, keys, {
    issuer, audience: client, algorithms: ['RS256'], clockTolerance: 60,
    requiredClaims: ['exp', 'oid', 'tid', 'nonce', 'preferred_username'],
  })
  const email = String(p.preferred_username).trim().toLowerCase()
  // Guests of the university's directory can sign in there too; they are not its students or staff.
  const guest = (p.acct !== undefined && Number(p.acct) !== 0) || (p.idp !== undefined && p.idp !== issuer)
  if (p.tid !== tenant || guest || !/^[^@\s]+@([a-z\d-]+\.)*aiu\.edu\.eg$/.test(email)) return null
  return { oid: String(p.oid), nonce: String(p.nonce), email }
}
