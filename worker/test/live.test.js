import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';

const ORIGIN = 'https://dankerschen.github.io';
let mf;
before(async () => {
  mf = new Miniflare({
    modules: true, scriptPath: new URL('../src/index.js', import.meta.url).pathname, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: new URL('../src', import.meta.url).pathname, compatibilityDate: '2026-08-01',
    d1Databases: { DB: 'live-db' }, durableObjects: { ROOMS: { className: 'Room', useSQLite: true } },
    bindings: { ALLOWED_ORIGINS: ORIGIN, LIVE_MISS_MAX: '100000', LIVE_CREATE_MAX: '100000' },
  });
  await mf.ready;
});
after(async () => { await mf.dispose(); });

const sess = (n = 2) => ({ version: 2, players: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'Player ' + (i + 1), cards: {} })) });
const create = async (game = 'forest', session = sess()) => {
  const r = await mf.dispatchFetch('https://w.test/live', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ game, session }) });
  return { status: r.status, body: await r.json() };
};
// a tiny client: connects, sends hello, collects what the server says
async function join(code, cid, host) {
  const r = await mf.dispatchFetch('https://w.test/live/' + code, { headers: { Upgrade: 'websocket', Origin: ORIGIN } });
  assert.equal(r.status, 101); const ws = r.webSocket; ws.accept();
  const inbox = []; let wake; ws.addEventListener('message', (e) => { inbox.push(JSON.parse(e.data)); if (wake) wake(); });
  const c = {
    ws, inbox, send: (m) => ws.send(JSON.stringify(m)),
    async next(pred, ms = 3000) { const end = Date.now() + ms; let seen = 0; for (;;) { for (; seen < inbox.length; seen++) if (pred(inbox[seen])) return inbox[seen]; if (Date.now() > end) throw new Error('timeout, got ' + JSON.stringify(inbox)); await new Promise((r) => { wake = r; setTimeout(r, 50); }); } },
    last: () => inbox[inbox.length - 1],
  };
  c.send({ t: 'hello', cid, host }); await c.next((m) => m.t === 'state' && m.you);
  return c;
}

test('create returns a 4-character code and a host token; bad input is refused', async () => {
  const a = await create(); assert.equal(a.status, 200); assert.match(a.body.code, /^[A-HJKMNP-Z2-9]{4}$/); assert.equal(a.body.hostToken.length, 48);
  assert.equal((await create('chess')).status, 400);
  assert.equal((await create('forest', { players: [] })).status, 400);
  assert.equal((await create('forest', sess(31))).status, 400);
});

test('a guest joins with the code only; an unknown code is 404; origin must be allowed', async () => {
  const { body } = await create();
  const g = await join(body.code, 'guest-0001'); assert.equal(g.inbox[0].game, 'forest'); assert.equal(g.inbox[0].you.host, false);
  const miss = await mf.dispatchFetch('https://w.test/live/ZZZZ', { headers: { Upgrade: 'websocket', Origin: ORIGIN } }); assert.equal(miss.status, 404);
  const bad = await mf.dispatchFetch('https://w.test/live/' + body.code, { headers: { Upgrade: 'websocket', Origin: 'https://evil.example' } }); assert.equal(bad.status, 403);
  g.ws.close();
});

test('seats: a guest edits only the seat it claimed; others see the change; the host can edit anyone', async () => {
  const { body } = await create();
  const host = await join(body.code, 'host-00001', body.hostToken); assert.equal(host.inbox[0].you.host, true);
  const g1 = await join(body.code, 'guest-0001'), g2 = await join(body.code, 'guest-0002');
  g1.send({ t: 'claim', i: 0 }); await g1.next((m) => m.t === 'state' && m.claims[0] === 'guest-0001');
  g2.send({ t: 'claim', i: 0 }); assert.equal((await g2.next((m) => m.t === 'error')).code, 'taken');
  g2.send({ t: 'claim', i: 1 }); await g2.next((m) => m.t === 'state' && m.claims[1] === 'guest-0002');
  g1.send({ t: 'seat', i: 1, player: { id: 'p1', name: 'Hacked' } }); assert.equal((await g1.next((m) => m.t === 'error')).code, 'notyours');
  g1.send({ t: 'seat', i: 0, player: { id: 'p0', name: 'Anna', cards: { oak: { n: 2 } } } });
  const seen = await g2.next((m) => m.t === 'state' && m.session.players[0].name === 'Anna'); assert.equal(seen.session.players[0].cards.oak.n, 2); assert.equal(seen.session.players[1].name, 'Player 2');
  host.send({ t: 'seat', i: 1, player: { id: 'p1', name: 'Ben' } }); await g1.next((m) => m.t === 'state' && m.session.players[1].name === 'Ben');
  g1.send({ t: 'claim', i: 0, release: true }); await g2.next((m) => m.t === 'state' && m.claims[0] === undefined);
  for (const c of [host, g1, g2]) c.ws.close();
});

test('only the host changes the player list or hands out seats; a wrong host token is not host', async () => {
  const { body } = await create();
  const fake = await join(body.code, 'fake-00001', 'not-the-token'); assert.equal(fake.inbox.find((m) => m.t === 'state').you.host, false); assert.equal(fake.inbox.find((m) => m.t === 'error').code, 'host');
  fake.send({ t: 'meta', session: sess(3) }); assert.equal((await fake.next((m) => m.t === 'error' && m.code === 'notyours')).code, 'notyours');
  const host = await join(body.code, 'host-00001', body.hostToken);
  host.send({ t: 'claim', i: 1 }); await host.next((m) => m.t === 'state' && m.claims[1] === 'host-00001');
  host.send({ t: 'claim', i: 1, cid: 'someone-else' }); await host.next((m) => m.t === 'state' && m.claims[1] === 'someone-else');
  host.send({ t: 'meta', session: sess(1) }); const s = await host.next((m) => m.t === 'state' && m.session.players.length === 1); assert.deepEqual(s.claims, {});
  fake.ws.close(); host.ws.close();
});

test('a reconnecting guest gets the current state and keeps its seat; oversize and garbage are refused', async () => {
  const { body } = await create();
  const g = await join(body.code, 'guest-0001'); g.send({ t: 'claim', i: 0 }); await g.next((m) => m.t === 'state' && m.claims[0]);
  g.send({ t: 'seat', i: 0, player: { id: 'p0', name: 'Back' } }); await g.next((m) => m.t === 'state' && m.session.players[0].name === 'Back'); g.ws.close();
  const again = await join(body.code, 'guest-0001'); assert.equal(again.inbox[0].session.players[0].name, 'Back'); assert.equal(again.inbox[0].claims[0], 'guest-0001');
  again.send({ t: 'seat', i: 0, player: { id: 'p0', name: 'x'.repeat(300 * 1024) } }); assert.ok(['size', 'invalid'].includes((await again.next((m) => m.t === 'error')).code));
  again.ws.send('not json'); assert.equal((await again.next((m) => m.t === 'error' && m.code === 'json')).code, 'json');
  again.ws.close();
});

test('the host ends the session: everyone is told and the code stops working', async () => {
  const { body } = await create();
  const host = await join(body.code, 'host-00001', body.hostToken), g = await join(body.code, 'guest-0001');
  g.send({ t: 'end' }); assert.equal((await g.next((m) => m.t === 'error')).code, 'notyours');
  host.send({ t: 'end' }); await g.next((m) => m.t === 'ended');
  const r = await mf.dispatchFetch('https://w.test/live/' + body.code, { headers: { Upgrade: 'websocket', Origin: ORIGIN } }); assert.equal(r.status, 404);
});

test('a flood of messages is rate limited', async () => {
  const { body } = await create(); const g = await join(body.code, 'guest-0001');
  for (let i = 0; i < 60; i++) g.send({ t: 'ping' });
  assert.equal((await g.next((m) => m.t === 'error' && m.code === 'rate')).code, 'rate'); g.ws.close();
});

test('a guest adds their own player and sits in it; the roster is capped', async () => {
  const { body } = await create('forest', sess(1));
  const host = await join(body.code, 'host-00001', body.hostToken), g = await join(body.code, 'guest-0001');
  g.send({ t: 'add', player: { id: 'new1', name: 'Cleo', cards: {} } });
  const s = await host.next((m) => m.t === 'state' && m.session.players.length === 2);
  assert.equal(s.session.players[1].name, 'Cleo'); assert.equal(s.claims[1], 'guest-0001');
  g.send({ t: 'add', player: { id: 'new2', name: 'Cleo again' } });   // a second add moves the guest's seat, it does not take two
  const s2 = await host.next((m) => m.t === 'state' && m.session.players.length === 3);
  assert.deepEqual(Object.entries(s2.claims).filter(([, v]) => v === 'guest-0001').map(([k]) => k), ['2']);
  g.send({ t: 'add', player: 'nope' }); assert.equal((await g.next((m) => m.t === 'error')).code, 'invalid');
  host.ws.close(); g.ws.close();
});

test('a guest removes their own player; seats shift and claims follow; the host removing a player keeps seats with their people', async () => {
  const { body } = await create('forest', sess(3));
  const host = await join(body.code, 'host-00001', body.hostToken), g = await join(body.code, 'guest-0001'), h2 = await join(body.code, 'guest-0002');
  g.send({ t: 'claim', i: 1 }); h2.send({ t: 'claim', i: 2 }); await host.next((m) => m.t === 'state' && m.claims[1] && m.claims[2]);
  h2.send({ t: 'remove', i: 1 }); assert.equal((await h2.next((m) => m.t === 'error')).code, 'notyours');
  g.send({ t: 'remove', i: 1 });
  const s = await host.next((m) => m.t === 'state' && m.session.players.length === 2);
  assert.deepEqual(s.session.players.map((p) => p.id), ['p0', 'p2']); assert.deepEqual(s.claims, { 1: 'guest-0002' });
  host.send({ t: 'meta', session: { ...s.session, players: [s.session.players[1]] } });       // host removes seat 0: guest-0002 moves to seat 0
  const s2 = await host.next((m) => m.t === 'state' && m.session.players.length === 1); assert.deepEqual(s2.claims, { 0: 'guest-0002' });
  h2.send({ t: 'remove', i: 0 }); assert.equal((await h2.next((m) => m.t === 'error' && m.code === 'last')).code, 'last');
  for (const c of [host, g, h2]) c.ws.close();
});

test('players without ids (Smoky): the host removing one player keeps the other seats with their people', async () => {
  const noId = (n) => ({ version: 1, players: Array.from({ length: n }, (_, i) => ({ name: 'Player ' + (i + 1), cave: i })) });
  const { body } = await create('smoky', noId(3));
  const host = await join(body.code, 'host-00001', body.hostToken), g = await join(body.code, 'guest-0001');
  g.send({ t: 'claim', i: 2 }); await host.next((m) => m.t === 'state' && m.claims[2]);
  const s = noId(3); s.players.splice(0, 1);
  host.send({ t: 'meta', session: s });
  const s2 = await host.next((m) => m.t === 'state' && m.session.players.length === 2); assert.deepEqual(s2.claims, { 1: 'guest-0001' });
  host.ws.close(); g.ws.close();
});

test('malformed players are refused on create, seat, add and meta; the session stays usable', async () => {
  for (const bad of [null, 'x', 5, [], {}, { name: 5 }, { name: 'x'.repeat(101) }, { name: 'a', id: 7 }, { name: 'a', cards: 'no' }]) {
    assert.equal((await create('forest', { version: 2, players: [bad] })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await create('moor', { version: 1, players: [{ id: 'a', name: 'No state' }] })).status, 400);
  assert.equal((await create('moor', { version: 1, players: [{ id: 'a', name: 'Ok', state: {} }] })).status, 200);
  const { body } = await create('forest', sess(2));
  const host = await join(body.code, 'host-00001', body.hostToken), g = await join(body.code, 'guest-0001');
  g.send({ t: 'claim', i: 0 }); await g.next((m) => m.t === 'state' && m.claims[0]);
  for (const bad of [null, 'x', { id: 'p0' }, { id: 'p0', name: 'x'.repeat(101) }]) {
    g.send({ t: 'seat', i: 0, player: bad }); assert.equal((await g.next((m) => m.t === 'error')).code, 'invalid', JSON.stringify(bad));
    g.inbox.length = 0;
  }
  g.send({ t: 'add', player: null }); assert.equal((await g.next((m) => m.t === 'error')).code, 'invalid'); g.inbox.length = 0;
  host.send({ t: 'meta', session: { version: 2, players: [null] } }); assert.equal((await host.next((m) => m.t === 'error')).code, 'invalid');
  g.send({ t: 'seat', i: 0, player: { id: 'p0', name: 'Fine' } });
  assert.equal((await host.next((m) => m.t === 'state' && m.session.players[0].name === 'Fine')).session.players.length, 2);
  host.ws.close(); g.ws.close();
});
