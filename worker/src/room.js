// A live session: one Durable Object per 4-character code. It keeps the shared game (the same JSON the game itself saves),
// who sits where, and pushes every change to everyone connected. Guests need no account; the host's secret travels only
// in the create response. The room forgets itself 24 hours after its last change.
const TTL_MS = 24 * 3600e3, MAX_JSON = 256 * 1024, MAX_PLAYERS = 30, RATE_N = 40, RATE_MS = 10000;

// Every player must look like something the games can load: a plain object with a short name, an optional short id, and
// (Dartmoor) a state object. Without this a guest could send null or a string and every device would fail to apply it.
const MAX_PLAYER_JSON = 64 * 1024;
const okPlayer = (p, game) => !!p && typeof p === 'object' && !Array.isArray(p)
  && typeof p.name === 'string' && p.name.length <= 100
  && (p.id === undefined || (typeof p.id === 'string' && p.id.length <= 64))
  && (game !== 'moor' || (!!p.state && typeof p.state === 'object' && !Array.isArray(p.state)))
  && (p.cards === undefined || (!!p.cards && typeof p.cards === 'object' && !Array.isArray(p.cards)))
  && JSON.stringify(p).length <= MAX_PLAYER_JSON;
const okSession = (s, game) => !!s && typeof s === 'object' && Array.isArray(s.players) && s.players.length >= 1 && s.players.length <= MAX_PLAYERS
  && s.players.every((p) => okPlayer(p, game)) && JSON.stringify(s).length <= MAX_JSON;
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');

export class Room {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.room = undefined; }

  async load() { if (this.room === undefined) this.room = (await this.ctx.storage.get('room')) || null; return this.room; }
  async save() { this.room.updated = Date.now(); await this.ctx.storage.put('room', this.room); await this.ctx.storage.setAlarm(this.room.updated + TTL_MS); }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/init' && request.method === 'POST') {
      if (await this.load()) return new Response('exists', { status: 409 });
      const b = await request.json();
      if (!['forest', 'moor', 'smoky'].includes(b.game) || !okSession(b.session, b.game)) return new Response('bad', { status: 400 });
      const hostToken = randomToken();
      this.room = { game: b.game, session: b.session, claims: {}, rev: 1, hostToken, created: Date.now() };
      await this.save();
      return Response.json({ hostToken });
    }
    if (request.headers.get('Upgrade') === 'websocket') {
      if (!(await this.load())) return new Response('No such session', { status: 404 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ cid: null, host: false, n: 0, t0: Date.now() });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('Not found', { status: 404 });
  }

  snapshot() { const r = this.room; return { t: 'state', game: r.game, session: r.session, claims: r.claims, rev: r.rev, removed: r.removed || null, online: this.ctx.getWebSockets().filter((w) => (w.deserializeAttachment() || {}).cid).length }; }
  broadcast() { const m = JSON.stringify(this.snapshot()); for (const w of this.ctx.getWebSockets()) { try { if ((w.deserializeAttachment() || {}).cid) w.send(m); } catch { /* socket gone */ } } }
  err(ws, code) { try { ws.send(JSON.stringify({ t: 'error', code })); } catch { /* */ } }

  async webSocketMessage(ws, raw) {
    const room = await this.load(); if (!room) { try { ws.close(1000, 'ended'); } catch { /* */ } return; }
    const a = ws.deserializeAttachment() || {}, now = Date.now();
    if (now - a.t0 > RATE_MS) { a.t0 = now; a.n = 0; }
    if (++a.n > RATE_N) { ws.serializeAttachment(a); return this.err(ws, 'rate'); }
    ws.serializeAttachment(a);
    if (typeof raw !== 'string' || raw.length > MAX_JSON + 1024) return this.err(ws, 'size');
    let m; try { m = JSON.parse(raw); } catch { return this.err(ws, 'json'); }
    if (!m || typeof m !== 'object') return this.err(ws, 'json');

    if (m.t === 'hello') {
      const cid = String(m.cid || '').replace(/[^\w-]/g, '').slice(0, 40);
      if (cid.length < 8) return this.err(ws, 'cid');
      a.cid = cid; a.host = !!m.host && m.host === room.hostToken; ws.serializeAttachment(a);
      if (m.host && !a.host) this.err(ws, 'host');
      ws.send(JSON.stringify({ ...this.snapshot(), you: { cid, host: a.host } }));
      return this.broadcast();
    }
    if (!a.cid) return this.err(ws, 'hello');

    if (m.t === 'seat') {
      const i = Number(m.i);
      if (!Number.isInteger(i) || i < 0 || i >= room.session.players.length) return this.err(ws, 'seat');
      if (!a.host && room.claims[i] !== a.cid) return this.err(ws, 'notyours');
      const next = { ...room.session, players: room.session.players.slice() }; next.players[i] = m.player;
      if (!okSession(next, room.game)) return this.err(ws, 'invalid');
      room.session = next; room.rev++;
    } else if (m.t === 'claim') {
      const i = Number(m.i);
      if (!Number.isInteger(i) || i < 0 || i >= room.session.players.length) return this.err(ws, 'seat');
      if (a.host && typeof m.cid !== 'undefined') { if (m.cid === null) delete room.claims[i]; else room.claims[i] = String(m.cid).slice(0, 40); }
      else if (m.release) { if (room.claims[i] === a.cid || a.host) delete room.claims[i]; }
      else if (!room.claims[i] || room.claims[i] === a.cid) { for (const k of Object.keys(room.claims)) if (room.claims[k] === a.cid) delete room.claims[k]; room.claims[i] = a.cid; }
      else return this.err(ws, 'taken');
      room.rev++;
    } else if (m.t === 'add') {
      // a guest adds their own player and sits down in it
      if (!m.player || typeof m.player !== 'object') return this.err(ws, 'invalid');
      const next = { ...room.session, players: [...room.session.players, m.player] };
      if (!okSession(next, room.game)) return this.err(ws, !okPlayer(m.player, room.game) ? 'invalid' : 'full');
      for (const k of Object.keys(room.claims)) if (room.claims[k] === a.cid && !a.host) delete room.claims[k];
      room.session = next; room.claims[next.players.length - 1] = a.cid; room.rev++;
    } else if (m.t === 'remove') {
      const i = Number(m.i), n = room.session.players.length;
      if (!Number.isInteger(i) || i < 0 || i >= n) return this.err(ws, 'seat');
      if (!a.host && room.claims[i] !== a.cid) return this.err(ws, 'notyours');
      if (n <= 1) return this.err(ws, 'last');
      room.session = { ...room.session, players: room.session.players.filter((_, k) => k !== i) };
      const claims = {}; for (const [k, v] of Object.entries(room.claims)) { const j = Number(k); if (j < i) claims[j] = v; else if (j > i) claims[j - 1] = v; }
      room.claims = claims; room.removed = { i, n: ((room.removed && room.removed.n) || 0) + 1 }; room.rev++;
    } else if (m.t === 'meta') {
      if (!a.host) return this.err(ws, 'notyours');
      if (!okSession(m.session, room.game)) return this.err(ws, 'invalid');
      // seats keep their people when the host removes or reorders players: follow the player ids where there are some
      const oldP = room.session.players, newP = m.session.players, claims = {};
      let gap = -1;   // players without ids: if exactly one was removed, find it where the lists first differ
      if (oldP.every((p) => !p || !p.id) && newP.length === oldP.length - 1) { gap = newP.findIndex((p, j) => JSON.stringify(p) !== JSON.stringify(oldP[j])); if (gap < 0) gap = newP.length; }
      for (const [k, v] of Object.entries(room.claims)) {
        const id = oldP[Number(k)] && oldP[Number(k)].id;
        const n = Number(k);
        const j = id ? newP.findIndex((p) => p && p.id === id) : gap >= 0 ? (n === gap ? -1 : n > gap ? n - 1 : n) : (n < newP.length ? n : -1);
        if (j >= 0) claims[j] = v;
      }
      room.session = m.session; room.claims = claims;
      room.rev++;
    } else if (m.t === 'end') {
      if (!a.host) return this.err(ws, 'notyours');
      await this.destroy('ended'); return;
    } else if (m.t === 'ping') { return ws.send('{"t":"pong"}'); } else return this.err(ws, 'type');
    await this.save(); this.broadcast();
  }

  async webSocketClose(ws) { try { ws.close(); } catch { /* */ } if (this.room) this.broadcast(); }
  async webSocketError() { if (this.room) this.broadcast(); }
  async alarm() { await this.destroy('expired'); }
  async destroy(why) {
    for (const w of this.ctx.getWebSockets()) { try { w.send(JSON.stringify({ t: 'ended', why })); w.close(1000, why); } catch { /* */ } }
    await this.ctx.storage.deleteAll(); this.room = null;
  }
}
