// Forest Shuffle scorer: optional sync backend. The scorer works fully without it.
import { withSecret, signSession, userFromRequest, normalizeKey, userIdFromKey, KEY_RE, SESSION_DAYS } from './auth.js';
import { Room } from './room.js';
import { sync, deleteAccount, purgeOldTombstones } from './games.js';
import { clientId, joinBlocked, noteMiss, createAllowed, purgeRate } from './limits.js';

const MAX_BODY = 512 * 1024;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no O/0/I/1/L
export { Room };

function allowedOrigins(env) { return String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean); }
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const h = { 'Vary': 'Origin' };
  if (origin && allowedOrigins(env).includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}
const json = (data, status, extra) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) return { error: 'Request too large', status: 413 };
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: 'Request too large', status: 413 };
  try { return { value: JSON.parse(text || '{}') }; } catch { return { error: 'Invalid JSON', status: 400 }; }
}

export default {
  async fetch(request, rawEnv) {
    let env = rawEnv;
    const cors = corsHeaders(request, env);
    const origin = request.headers.get('Origin');
    if (origin && !cors['Access-Control-Allow-Origin']) return json({ error: 'Origin not allowed' }, 403, cors);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url), path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (path !== '/' && !path.startsWith('/live')) env = await withSecret(rawEnv);
      if (path === '/' && request.method === 'GET') return json({ ok: true, service: 'forest-shuffle-sync', v: 1 }, 200, cors);

      // Sign in with a recovery key. Without `create`, an unknown key is refused (so a typo cannot silently start an empty account).
      if (path === '/auth/key' && request.method === 'POST') {
        const b = await readJson(request); if (b.error) return json({ error: b.error }, b.status, cors);
        const key = normalizeKey(b.value.key);
        if (!KEY_RE.test(key)) return json({ error: 'Invalid key' }, 400, cors);
        const id = await userIdFromKey(key);
        const known = await env.DB.prepare('SELECT 1 AS x FROM users WHERE id = ?1').bind(id).first();
        if (!known) {
          if (!b.value.create) return json({ error: 'Key not found' }, 404, cors);
          const max = Number(env.MAX_USERS) || 1000; // keeps strangers from filling the database
          const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
          if (n >= max) return json({ error: 'New accounts are closed' }, 503, cors);
          await env.DB.prepare('INSERT OR IGNORE INTO users (id, created_at) VALUES (?1, ?2)').bind(id, Date.now()).run();
        }
        return json({ token: await signSession(env, id), expiresInDays: SESSION_DAYS }, 200, cors);
      }

      // Live sessions: no account needed to create or join. The code is the only thing a guest needs.
      if (path === '/live' && request.method === 'POST') {
        if (!(await createAllowed(env, clientId(request)))) return json({ error: 'Too many sessions from this address, try again later' }, 429, cors);
        const b = await readJson(request); if (b.error) return json({ error: b.error }, b.status, cors);
        for (let n = 0; n < 8; n++) {
          const code = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
          const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/init', { method: 'POST', body: JSON.stringify({ game: b.value.game, session: b.value.session }) });
          if (r.status === 409) continue;
          if (!r.ok) return json({ error: 'Invalid session' }, 400, cors);
          return json({ code, ...(await r.json()) }, 200, cors);
        }
        return json({ error: 'Try again' }, 503, cors);
      }
      const lm = /^\/live\/([A-Za-z0-9]{4})$/.exec(path); if (lm) lm[1] = lm[1].toUpperCase();
      if (lm && request.method === 'GET') {
        if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket' }, 426, cors);
        const who = clientId(request);
        if (await joinBlocked(env, who)) return json({ error: 'Too many wrong codes, try again later' }, 429, cors);
        const res = await env.ROOMS.get(env.ROOMS.idFromName(lm[1])).fetch(request);
        if (res.status === 404) await noteMiss(env, who);   // a wrong or expired code counts against this address
        return res;
      }

      const userId = await userFromRequest(env, request);
      if (!userId) return json({ error: 'Not signed in' }, 401, cors);

      if (path === '/sync' && request.method === 'POST') {
        const b = await readJson(request); if (b.error) return json({ error: b.error }, b.status, cors);
        const r = await sync(env, userId, b.value || {});
        return r.error ? json({ error: r.error }, r.status, cors) : json(r.body, 200, cors);
      }
      if (path === '/account' && request.method === 'DELETE') {
        await deleteAccount(env, userId);
        return json({ ok: true }, 200, cors);
      }
      return json({ error: 'Not found' }, 404, cors);
    } catch (e) {
      console.error('error', e && e.message);
      return json({ error: 'Server error: ' + String((e && e.message) || e).slice(0, 160) }, 500, cors); // reason included so a setup problem is easy to find
    }
  },
  // Daily cron (see wrangler.toml, optional): forget deletion markers older than 90 days.
  async scheduled(_event, env) { await purgeOldTombstones(env); await purgeRate(env); },
};
