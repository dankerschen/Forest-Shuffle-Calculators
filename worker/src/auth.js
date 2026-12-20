// Sign-in with a recovery key. The person's device creates a long random key once; the server only ever stores a hash
// of it (the user id), never the key. No e-mail, no name, no third-party login.
// Our own short signed session token is handed out after the key is checked.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
};
export const SESSION_DAYS = 30;

// ---- recovery key: 32 characters of Crockford base32 = 160 bits, shown as XXXX-XXXX-... ---------------------------
export const KEY_RE = /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{32}$/;
// Forgiving about typing: case, spaces, dashes, and the look-alikes O/0 and I,L/1.
export function normalizeKey(k) {
  return String(k || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
export async function userIdFromKey(normalizedKey) {
  const h = await crypto.subtle.digest('SHA-256', enc.encode('forest-shuffle-key-v1:' + normalizedKey));
  return 'k_' + [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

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

// The signing secret normally comes from the SESSION_SECRET secret. If it was never set (or is too short), the Worker makes
// a random one once and keeps it in its own database, so sign-in works without any extra setup step.
let cachedSecret = null;
export async function withSecret(env) {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 16) return env;
  if (!cachedSecret) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)').run();
    let row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'session_secret'").first();
    if (!row) {
      const v = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
      await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('session_secret', ?1)").bind(v).run();
      row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'session_secret'").first();
    }
    cachedSecret = row.v;
  }
  return { ...env, SESSION_SECRET: cachedSecret };
}
