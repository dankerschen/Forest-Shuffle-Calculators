// Per-address counters for the open live-session endpoints (no account is needed there, so the address is all we have).
// The table is created on first use, so no migration step is needed. Counters fail open: if the database is
// unavailable, live sessions keep working rather than being blocked.
const MISS_MAX = 20, MISS_WINDOW = 10 * 60e3;     // wrong or expired codes tried: 20 per 10 minutes
const CREATE_MAX = 20, CREATE_WINDOW = 3600e3;    // sessions created: 20 per hour

let ready = false;
async function table(env) {
  if (ready) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS rate (k TEXT PRIMARY KEY, n INTEGER NOT NULL, w INTEGER NOT NULL)').run();
  ready = true;
}
export const clientId = (request) => request.headers.get('CF-Connecting-IP') || 'local';
const limit = (env, name, dflt) => Number(env[name]) > 0 ? Number(env[name]) : dflt;

// Adds one to the counter for key (a new window starts when the old one ran out) and returns the new count.
async function bump(env, key, windowMs, now) {
  await table(env);
  const row = await env.DB.prepare(
    'INSERT INTO rate (k, n, w) VALUES (?1, 1, ?2) ON CONFLICT(k) DO UPDATE SET ' +
    'n = CASE WHEN w < ?3 THEN 1 ELSE n + 1 END, w = CASE WHEN w < ?3 THEN ?2 ELSE w END RETURNING n')
    .bind(key, now, now - windowMs).first();
  return row.n;
}
async function peek(env, key, windowMs, now) {
  await table(env);
  const row = await env.DB.prepare('SELECT n FROM rate WHERE k = ?1 AND w >= ?2').bind(key, now - windowMs).first();
  return row ? row.n : 0;
}
const safe = async (f) => { try { return await f(); } catch { return 0; } };

// Has this address already tried too many wrong codes?
export const joinBlocked = (env, id, now = Date.now()) => safe(() => peek(env, 'miss:' + id, MISS_WINDOW, now)).then((n) => n >= limit(env, 'LIVE_MISS_MAX', MISS_MAX));
export const noteMiss = (env, id, now = Date.now()) => safe(() => bump(env, 'miss:' + id, MISS_WINDOW, now));
// Counts a session creation; true when it is allowed.
export const createAllowed = (env, id, now = Date.now()) => safe(() => bump(env, 'make:' + id, CREATE_WINDOW, now)).then((n) => n <= limit(env, 'LIVE_CREATE_MAX', CREATE_MAX));
export const purgeRate = (env, now = Date.now()) => safe(() => table(env).then(() => env.DB.prepare('DELETE FROM rate WHERE w < ?1').bind(now - 24 * 3600e3).run()));
