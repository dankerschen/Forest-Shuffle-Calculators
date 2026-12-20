// Runs the Worker locally (Miniflare: real workerd + a real D1 database). Google's key server is faked so tests can
// sign their own ID tokens. Run:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';
import { signSession } from '../src/auth.js';

const CLIENT = 'test-client.apps.googleusercontent.com';
const SECRET = 'test-secret-test-secret-test-secret';
const ORIGIN = 'https://dankerschen.github.io';
const b64u = (b) => Buffer.from(b).toString('base64url');

async function makeKey(kid) {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid, alg: 'RS256', use: 'sig' };
  return { kp, jwk, kid };
}
async function idToken(key, claims = {}, header = {}) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header }));
  const p = b64u(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT, sub: 'user-a', exp: Math.floor(Date.now() / 1000) + 3600, ...claims }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.kp.privateKey, new TextEncoder().encode(h + '.' + p));
  return `${h}.${p}.${b64u(sig)}`;
}

const goodKey = await makeKey('good');
const otherKey = await makeKey('good'); // same kid, different key: must fail the signature check
let jwksHits = 0;
const mf = new Miniflare({
  modules: true,
  modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
  modulesRoot: new URL('../src', import.meta.url).pathname,
  scriptPath: new URL('../src/index.js', import.meta.url).pathname,
  compatibilityDate: '2026-08-01',
  d1Databases: { DB: 'test-db' },
  bindings: { ALLOWED_ORIGINS: ORIGIN + ',http://localhost:8000', GOOGLE_CLIENT_ID: CLIENT, SESSION_SECRET: SECRET, GOOGLE_JWKS_URL: 'https://google.test/certs' },
  outboundService: (req) => {
    if (req.url.startsWith('https://google.test/certs')) { jwksHits++; return Response.json({ keys: [goodKey.jwk] }); }
    return new Response('blocked', { status: 502 });
  },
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
async function login(sub) {
  const r = await call('/auth/google', { method: 'POST', body: { idToken: await idToken(goodKey, { sub }) } });
  assert.equal(r.status, 200);
  return (await r.json()).token;
}
const rec = (id, over = {}) => ({ id, game: 'forest', date: '2026-12-20 10:00:00', savedAt: Date.now() - 1000,
  players: [{ name: 'Ada', score: 80, rank: 1, winner: true }, { name: 'Bo', score: 60, rank: 2, winner: false }], ...over });
const sync = async (token, body) => { const r = await call('/sync', { method: 'POST', token, body }); return { status: r.status, json: await r.json() }; };

test('health check', async () => {
  const r = await call('/'); assert.equal(r.status, 200); assert.equal((await r.json()).service, 'forest-shuffle-sync');
});

test('Google sign-in accepts a valid token and caches the signing keys', async () => {
  const before = jwksHits;
  const t1 = await login('user-valid'); await login('user-valid');
  assert.ok(t1.startsWith('v1.'));
  assert.ok(jwksHits - before <= 1, 'keys are fetched at most once for two sign-ins');
});

test('Google sign-in rejects bad tokens', async () => {
  const bad = {
    'wrong signature': await idToken(otherKey),
    'wrong audience': await idToken(goodKey, { aud: 'someone-else' }),
    'wrong issuer': await idToken(goodKey, { iss: 'https://evil.example' }),
    expired: await idToken(goodKey, { exp: Math.floor(Date.now() / 1000) - 3600 }),
    'unknown key id': await idToken(goodKey, {}, { kid: 'nope' }),
    'wrong algorithm': await idToken(goodKey, {}, { alg: 'HS256' }),
    'no user id': await idToken(goodKey, { sub: '' }),
    malformed: 'not.a.jwt.at.all',
  };
  for (const [why, idTok] of Object.entries(bad)) {
    const r = await call('/auth/google', { method: 'POST', body: { idToken: idTok } });
    assert.equal(r.status, 401, why);
  }
  assert.equal((await call('/auth/google', { method: 'POST', body: '{broken' })).status, 400);
});

test('sync needs a valid session token', async () => {
  assert.equal((await call('/sync', { method: 'POST', body: {} })).status, 401);
  assert.equal((await call('/sync', { method: 'POST', body: {}, token: 'v1.garbage.garbage' })).status, 401);
  const tampered = (await login('user-t')).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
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
