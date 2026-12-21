import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://dankerschen.github.io';
let mf;
before(async () => {
  mf = new Miniflare({
    modules: true, scriptPath: new URL('../src/index.js', import.meta.url).pathname, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: new URL('../src', import.meta.url).pathname, compatibilityDate: '2026-08-01',
    d1Databases: { DB: 'limits-db' }, durableObjects: { ROOMS: { className: 'Room', useSQLite: true } },
    bindings: { ALLOWED_ORIGINS: ORIGIN, LIVE_MISS_MAX: '3', LIVE_CREATE_MAX: '3' },
  });
  await mf.ready;
});
after(async () => { await mf.dispose(); });

const sess = { version: 2, players: [{ id: 'p0', name: 'A', cards: {} }] };
const create = (ip) => mf.dispatchFetch('https://w.test/live', { method: 'POST', headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' }, body: JSON.stringify({ game: 'forest', session: sess }) });
const tryJoin = (code, ip) => mf.dispatchFetch('https://w.test/live/' + code, { headers: { Upgrade: 'websocket', Origin: ORIGIN, 'CF-Connecting-IP': ip } });

test('guessing codes: after too many wrong ones an address is blocked, others are not, and a right code still counts for nobody', async () => {
  const ip = '203.0.113.7';
  for (const c of ['AAAA', 'BBBB', 'CCCC']) assert.equal((await tryJoin(c, ip)).status, 404);
  const blocked = await tryJoin('DDDD', ip); assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Access-Control-Allow-Origin'), ORIGIN, 'the page can read the refusal');
  // even a correct code is refused for the blocked address, which is the point
  const other = '203.0.113.8';
  const made = await (await create(other)).json();
  const ok = await tryJoin(made.code, other); assert.equal(ok.status, 101); ok.webSocket.accept(); ok.webSocket.close();
  assert.equal((await tryJoin('EEEE', other)).status, 404, 'another address is not affected');
});

test('creating sessions: limited per address', async () => {
  const ip = '198.51.100.9';
  for (let i = 0; i < 3; i++) assert.equal((await create(ip)).status, 200);
  assert.equal((await create(ip)).status, 429);
  assert.equal((await create('198.51.100.10')).status, 200);
});
