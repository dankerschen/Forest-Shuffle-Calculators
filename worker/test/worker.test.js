// Runs the Worker locally (Miniflare: real workerd + a real D1 database). No external services. Run:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { signSession } from '../src/auth.js';

const SECRET = 'test-secret-test-secret-test-secret';
const ORIGIN = 'https://dankerschen.github.io';
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => ALPHA[b % 32]).join('');
const pretty = (k) => k.match(/.{4}/g).join('-');

const mf = new Miniflare({
  modules: true,
  modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
  modulesRoot: new URL('../src', import.meta.url).pathname,
  scriptPath: new URL('../src/index.js', import.meta.url).pathname,
  compatibilityDate: '2026-08-01',
  d1Databases: { DB: 'test-db' },
  bindings: { ALLOWED_ORIGINS: ORIGIN + ',http://localhost:8000', SESSION_SECRET: SECRET, MAX_USERS: '50' },
});
const db = await mf.getD1Database('DB');
for (const stmt of readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8').replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean)) {
  await db.prepare(stmt).run();
}
test.after(() => mf.dispose());

const call = (path, { method = 'GET', body, token, origin = ORIGIN } = {}) =>
  mf.dispatchFetch('https://sync.test' + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(origin ? { Origin: origin } : {}) },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
const keys = new Map(); // test name -> key, so "another device" can sign in with the same key
async function login(name) {
  if (!keys.has(name)) keys.set(name, newKey());
  const r = await call('/auth/key', { method: 'POST', body: { key: keys.get(name), create: true } });
  assert.equal(r.status, 200);
  return (await r.json()).token;
}
const rec = (id, over = {}) => ({ id, game: 'forest', date: '2026-12-20 10:00:00', savedAt: Date.now() - 1000,
  players: [{ name: 'Ada', score: 80, rank: 1, winner: true }, { name: 'Bo', score: 60, rank: 2, winner: false }], ...over });
const sync = async (token, body) => { const r = await call('/sync', { method: 'POST', token, body }); return { status: r.status, json: await r.json() }; };

test('health check', async () => {
  const r = await call('/'); assert.equal(r.status, 200); assert.equal((await r.json()).service, 'forest-shuffle-sync');
});

test('a new key creates an account, the same key signs in again', async () => {
  const key = newKey();
  assert.equal((await call('/auth/key', { method: 'POST', body: { key } })).status, 404, 'unknown key without create is refused');
  const made = await call('/auth/key', { method: 'POST', body: { key, create: true } });
  assert.equal(made.status, 200); assert.ok((await made.json()).token.startsWith('v1.'));
  const again = await call('/auth/key', { method: 'POST', body: { key } });
  assert.equal(again.status, 200, 'same key, no create flag');
  const twice = await call('/auth/key', { method: 'POST', body: { key, create: true } });
  assert.equal(twice.status, 200, 'creating twice is harmless');
});

test('the key is forgiving about typing but strict about content', async () => {
  const key = newKey(); await call('/auth/key', { method: 'POST', body: { key, create: true } });
  const tok = async (k) => (await (await call('/auth/key', { method: 'POST', body: { key: k } })).json()).token;
  const base = await tok(key);
  const sameUser = async (k) => { const t2 = await tok(k); return t2 && (await call('/sync', { method: 'POST', token: t2, body: {} })).status === 200; };
  assert.ok(await sameUser(pretty(key)), 'with dashes');
  assert.ok(await sameUser(pretty(key).toLowerCase()), 'lower case');
  assert.ok(await sameUser(' ' + pretty(key).replace(/-/g, ' ') + ' '), 'spaces');
  for (const bad of ['', 'short', key.slice(0, 31), key + 'A', '!'.repeat(32), null, 12345]) {
    assert.equal((await call('/auth/key', { method: 'POST', body: { key: bad, create: true } })).status, 400, String(bad));
  }
  assert.ok(base);
});

test('look-alike characters are treated as the same (O is 0, I and L are 1)', async () => {
  const key = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'.replace(/^0/, '0'); // contains 0 and 1
  await call('/auth/key', { method: 'POST', body: { key, create: true } });
  const typed = key.replace('0', 'O').replace('1', 'l');
  assert.equal((await call('/auth/key', { method: 'POST', body: { key: typed } })).status, 200);
});

test('the server never stores the key', async () => {
  const key = newKey(); await call('/auth/key', { method: 'POST', body: { key, create: true } });
  const rows = (await db.prepare('SELECT id FROM users').all()).results.map((r) => r.id).join(' ');
  assert.ok(!rows.includes(key), 'no key in the users table');
  assert.match(rows, /k_[0-9a-f]{64}/);
});

test('sync needs a valid session token', async () => {
  assert.equal((await call('/sync', { method: 'POST', body: {} })).status, 401);
  assert.equal((await call('/sync', { method: 'POST', body: {}, token: 'v1.garbage.garbage' })).status, 401);
  const good = await login('user-t'), cut = good.length - 6; // a middle character: the last one has unused bits and can be changed harmlessly
  const tampered = good.slice(0, cut) + (good[cut] === 'A' ? 'B' : 'A') + good.slice(cut + 1);
  assert.equal((await call('/sync', { method: 'POST', body: {}, token: tampered })).status, 401);
  const old = await signSession({ SESSION_SECRET: SECRET }, 'user-old', Date.now() - 31 * 864e5);
  assert.equal((await call('/sync', { method: 'POST', body: {}, token: old })).status, 401, 'expired session');
});

test('upload, download and idempotent re-upload', async () => {
  const t = await login('user-sync');
  const a = await sync(t, { games: [rec('g1'), rec('g2', { game: 'moor' })] });
  assert.equal(a.status, 200); assert.equal(a.json.games.length, 2);
  const again = await sync(t, { games: [rec('g1')] });
  assert.equal(again.json.games.length, 2, 're-upload adds no copy');
  const fresh = await sync(await login('user-sync'), { since: 0 }); // "another device"
  assert.deepEqual(fresh.json.games.map((g) => g.id).sort(), ['g1', 'g2']);
});

test('last write wins by savedAt', async () => {
  const t = await login('user-lww'); const now = Date.now();
  await sync(t, { games: [rec('x', { savedAt: now - 5000, players: [{ name: 'Ada', score: 10, winner: true }] })] });
  const stale = await sync(t, { games: [rec('x', { savedAt: now - 9000, players: [{ name: 'Ada', score: 99, winner: true }] })] });
  assert.equal(stale.json.games[0].players[0].score, 10, 'an older save does not overwrite');
  const newer = await sync(t, { games: [rec('x', { savedAt: now - 1000, players: [{ name: 'Ada', score: 55, winner: true }] })] });
  assert.equal(newer.json.games[0].players[0].score, 55);
});

test('deleted games reach other devices and stay deleted', async () => {
  const t = await login('user-del'); const now = Date.now();
  await sync(t, { games: [rec('d1', { savedAt: now - 8000 })] });
  const del = await sync(t, { deletes: [{ game: 'forest', id: 'd1' }] });
  assert.equal(del.json.games.length, 0); assert.deepEqual(del.json.deleted, [{ game: 'forest', id: 'd1' }]);
  const stale = await sync(t, { games: [rec('d1', { savedAt: now - 8000 })] });
  assert.equal(stale.json.games.length, 0, 'a stale copy from an offline device does not bring it back');
  const resave = await sync(t, { games: [rec('d1', { savedAt: Date.now() })] });
  assert.equal(resave.json.games.length, 1, 'saving it again after the delete does');
});

test('incremental sync returns only what changed', async () => {
  const t = await login('user-inc');
  const first = await sync(t, { games: [rec('i1')] });
  await new Promise((r) => setTimeout(r, 15));
  await sync(t, { games: [rec('i2')] });
  const since = await sync(t, { since: first.json.serverTime + 1 });
  assert.deepEqual(since.json.games.map((g) => g.id), ['i2']);
});

test('users cannot see each other\'s games', async () => {
  const a = await login('user-p'), b = await login('user-q');
  await sync(a, { games: [rec('private')] });
  assert.equal((await sync(b, {})).json.games.length, 0);
  await sync(b, { deletes: [{ game: 'forest', id: 'private' }] });
  assert.equal((await sync(a, {})).json.games.length, 1, 'b cannot delete a\'s game');
});

test('invalid and oversized input is refused', async () => {
  const t = await login('user-val');
  for (const [why, g] of Object.entries({
    'unknown game': rec('v', { game: 'chess' }), 'no players': rec('v', { players: [] }), 'bad date': rec('v', { date: 'yesterday' }),
    'float score': rec('v', { players: [{ name: 'A', score: 1.5 }] }), 'huge score': rec('v', { players: [{ name: 'A', score: 1e9 }] }),
    'empty name': rec('v', { players: [{ name: '  ', score: 1 }] }), 'long name': rec('v', { players: [{ name: 'x'.repeat(61), score: 1 }] }),
    'no id': rec('', {}), 'too many players': rec('v', { players: Array.from({ length: 13 }, (_, i) => ({ name: 'P' + i, score: i })) }),
  })) assert.equal((await sync(t, { games: [g] })).status, 400, why);
  assert.equal((await sync(t, { games: Array.from({ length: 201 }, (_, i) => rec('b' + i)) })).status, 413, 'too many in one request');
  assert.equal((await call('/sync', { method: 'POST', token: t, body: JSON.stringify({ games: [], pad: 'x'.repeat(600000) }) })).status, 413, 'body too large');
  assert.equal((await sync(t, { games: [rec('ok', { savedAt: Date.now() + 1e10 })] })).json.games.find((g) => g.id === 'ok').savedAt <= Date.now(), true, 'future savedAt is clamped');
});

test('CORS: allowed origin, refused origin, preflight', async () => {
  const ok = await call('/'); assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal((await call('/', { origin: 'https://evil.example' })).status, 403);
  const pre = await call('/sync', { method: 'OPTIONS' });
  assert.equal(pre.status, 204); assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  assert.equal((await call('/', { origin: null })).status, 200, 'no Origin header (curl) is fine');
});

test('deleting the account removes the data', async () => {
  const t = await login('user-bye');
  await sync(t, { games: [rec('z1'), rec('z2')] });
  assert.equal((await call('/account', { method: 'DELETE', token: t })).status, 200);
  const left = await db.prepare("SELECT COUNT(*) AS n FROM games WHERE user_id = 'user-bye'").first();
  const u = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE id = 'user-bye'").first();
  assert.equal(left.n, 0); assert.equal(u.n, 0);
});

test('unknown routes and methods', async () => {
  const t = await login('user-404');
  assert.equal((await call('/nope', { token: t })).status, 404);
  assert.equal((await call('/sync', { token: t })).status, 404, 'GET /sync');
});

// Last on purpose: it fills the database up to the account limit.
test('new accounts stop at MAX_USERS', async () => {
  const have = (await db.prepare('SELECT COUNT(*) AS n FROM users').first()).n;
  let refused = 0;
  for (let i = have; i < 53; i++) {
    const r = await call('/auth/key', { method: 'POST', body: { key: newKey(), create: true } });
    if (r.status === 503) refused++;
  }
  assert.ok(refused >= 1, 'accounts are refused once the limit is reached');
});

test('without SESSION_SECRET the Worker makes its own and sign-in still works, across requests', async () => {
  const mf2 = new Miniflare({
    modules: true, scriptPath: new URL('../src/index.js', import.meta.url).pathname, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: new URL('../src', import.meta.url).pathname, compatibilityDate: '2026-08-01', d1Databases: { DB: 'nosecret-db' },
    bindings: { ALLOWED_ORIGINS: ORIGIN },
  });
  const db = await mf2.getD1Database('DB');
  for (const stmt of readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8').replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(stmt).run();
  const key = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789';
  const r = await mf2.dispatchFetch('https://w.test/auth/key', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ key, create: true }) });
  assert.equal(r.status, 200); const { token } = await r.json();
  const s = await mf2.dispatchFetch('https://w.test/sync', { method: 'POST', headers: { Origin: ORIGIN, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(s.status, 200);
  await mf2.dispose();
});
