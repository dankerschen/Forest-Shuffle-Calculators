// Sign-in: verify a Google ID token, then hand out our own short signed session token.
// Only Google's opaque user id (`sub`) is kept. No e-mail, name or picture is stored.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
};
export const SESSION_DAYS = 30;

// ---- our session token: v1.<payload>.<hmac> ---------------------------------------------------------------------
async function hmacKey(secret, usage) {
  if (!secret || secret.length < 16) throw new Error('SESSION_SECRET is missing or too short');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}
export async function signSession(env, sub, now = Date.now()) {
  const payload = b64u.enc(enc.encode(JSON.stringify({ sub, exp: now + SESSION_DAYS * 864e5 })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env.SESSION_SECRET, 'sign'), enc.encode('v1.' + payload));
  return `v1.${payload}.${b64u.enc(sig)}`;
}
export async function verifySession(env, token, now = Date.now()) {
  try {
    const [v, payload, sig] = String(token).split('.');
    if (v !== 'v1' || !payload || !sig) return null;
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env.SESSION_SECRET, 'verify'), b64u.dec(sig), enc.encode(`v1.${payload}`));
    if (!ok) return null;
    const p = JSON.parse(dec.decode(b64u.dec(payload)));
    return p && typeof p.sub === 'string' && p.exp > now ? p.sub : null;
  } catch { return null; }
}
export async function userFromRequest(env, request) {
  const m = /^Bearer (.+)$/.exec(request.headers.get('Authorization') || '');
  return m ? verifySession(env, m[1]) : null;
}

// ---- Google ID token ---------------------------------------------------------------------------------------------
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
let jwksCache = { at: 0, url: '', keys: [] };
async function jwks(env, force) {
  const url = env.GOOGLE_JWKS_URL || JWKS_URL;
  if (!force && jwksCache.url === url && Date.now() - jwksCache.at < 36e5 && jwksCache.keys.length) return jwksCache.keys;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not load Google signing keys');
  jwksCache = { at: Date.now(), url, keys: (await r.json()).keys || [] };
  return jwksCache.keys;
}
// Returns the Google user id (sub) or throws an Error with a short reason.
export async function verifyGoogleIdToken(env, idToken, now = Date.now()) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  let header, claims;
  try { header = JSON.parse(dec.decode(b64u.dec(parts[0]))); claims = JSON.parse(dec.decode(b64u.dec(parts[1]))); }
  catch { throw new Error('Malformed token'); }
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported token');
  let jwk = (await jwks(env, false)).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await jwks(env, true)).find((k) => k.kid === header.kid); // keys rotate: refresh once
  if (!jwk) throw new Error('Unknown signing key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u.dec(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('Bad signature');
  if (!env.GOOGLE_CLIENT_ID || claims.aud !== env.GOOGLE_CLIENT_ID) throw new Error('Wrong audience');
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') throw new Error('Wrong issuer');
  if (!(claims.exp * 1000 > now - 60000)) throw new Error('Token expired');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 64) throw new Error('No user id');
  return claims.sub;
}
