// The two standards behind "a notification from the app", with the browser's own crypto and no library:
//   RFC 8291  the text is locked with the device's key, so the push service in between (Google, Apple, Microsoft)
//             carries it without being able to read it;
//   RFC 8292  (VAPID) every request is signed, so nobody else can send in our name.
const enc = new TextEncoder()
export const b64 = (a: Uint8Array) => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const EC = { name: 'ECDH', namedCurve: 'P-256' }
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' }

async function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey('raw', secret as BufferSource, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, length * 8))
}

/** `fixed` is for the test with the example printed in RFC 8291; real messages get a new key and salt every time. */
export async function lock(text: string, p256dh: string, auth: string, fixed?: { pair: CryptoKeyPair; salt: Uint8Array }) {
  const device = bytes(p256dh)
  const pair = fixed?.pair ?? await crypto.subtle.generateKey(EC, true, ['deriveBits']) as CryptoKeyPair
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const theirs = await crypto.subtle.importKey('raw', device as BufferSource, EC, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, pair.privateKey, 256))
  const ikm = await hkdf(bytes(auth), shared, join(enc.encode('WebPush: info\0'), device, ours), 32)
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16) as BufferSource, 'AES-GCM', false, ['encrypt'])
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, join(enc.encode(text), new Uint8Array([2])) as BufferSource))
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, body)   // 4096 = the record size
}

export async function newKeys() {
  const pair = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']) as CryptoKeyPair
  return {
    public: b64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    private: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
  }
}

/** Signs for one push service; the same signature is good for all its devices for half a day. */
export async function signer(keys: { public: string; private: string }, contact: string) {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(keys.private), SIGN, false, ['sign'])
  const made = new Map<string, Promise<string>>()
  const make = async (aud: string) => {
    const part = (o: unknown) => b64(enc.encode(JSON.stringify(o)))
    const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp: Math.floor(Date.now() / 1000) + 43_200, sub: contact })}`
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(claim) as BufferSource)
    return `vapid t=${claim}.${b64(new Uint8Array(sig))}, k=${keys.public}`
  }
  return (endpoint: string) => {
    const aud = new URL(endpoint).origin
    if (!made.has(aud)) made.set(aud, make(aud))
    return made.get(aud)!
  }
}
