// Game records: validation and sync. The record shape is the one the scorer keeps locally:
// {id, game, date, savedAt, location?, durationMin?, players:[{name, score, rank, winner}]}
export const GAMES = new Set(['forest', 'moor', 'smoky']);
export const LIMITS = { perRequest: 200, perUser: 5000, players: 12, nameLen: 60, pageSize: 500, tombstoneDays: 90 };

export function cleanRecord(r, now = Date.now()) {
  if (!r || typeof r !== 'object' || !GAMES.has(r.game)) return null;
  const id = typeof r.id === 'string' ? r.id : '';
  if (!id || id.length > 80) return null;
  if (typeof r.date !== 'string' || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?$/.test(r.date)) return null;
  if (!Array.isArray(r.players) || r.players.length < 1 || r.players.length > LIMITS.players) return null;
  const players = [];
  for (const p of r.players) {
    if (!p || typeof p.name !== 'string') return null;
    const name = p.name.trim();
    if (!name || name.length > LIMITS.nameLen) return null;
    if (!Number.isInteger(p.score) || Math.abs(p.score) > 100000) return null;
    const q = { name, score: p.score, winner: !!p.winner };
    if (Number.isInteger(p.rank) && p.rank >= 1 && p.rank <= LIMITS.players) q.rank = p.rank;
    players.push(q);
  }
  const savedAt = Number.isFinite(r.savedAt) ? Math.min(Math.max(0, Math.floor(r.savedAt)), now) : now;
  const out = { id, game: r.game, date: r.date, savedAt, players };
  if (typeof r.location === 'string' && r.location.trim()) out.location = r.location.trim().slice(0, 100);
  if (Number.isFinite(r.durationMin) && r.durationMin >= 0 && r.durationMin <= 1440) out.durationMin = r.durationMin;
  return out;
}

const UPSERT = `INSERT INTO games (user_id, game, id, saved_at, updated_at, deleted, data) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)
  ON CONFLICT (user_id, game, id) DO UPDATE SET saved_at = excluded.saved_at, updated_at = excluded.updated_at, deleted = 0, data = excluded.data
  WHERE excluded.saved_at > games.saved_at`;
const TOMBSTONE = `INSERT INTO games (user_id, game, id, saved_at, updated_at, deleted, data) VALUES (?1, ?2, ?3, ?4, ?4, 1, '{}')
  ON CONFLICT (user_id, game, id) DO UPDATE SET saved_at = excluded.saved_at, updated_at = excluded.updated_at, deleted = 1, data = '{}'
  WHERE excluded.saved_at >= games.saved_at`;

// body: {since?: ms, games?: [record], deletes?: [{game, id}]}. Returns what changed on the server since `since`.
export async function sync(env, userId, body, now = Date.now()) {
  const incoming = Array.isArray(body.games) ? body.games : [];
  const deletes = Array.isArray(body.deletes) ? body.deletes : [];
  if (incoming.length + deletes.length > LIMITS.perRequest) return { status: 413, error: 'Too many games in one request' };
  const records = [];
  for (const g of incoming) { const c = cleanRecord(g, now); if (!c) return { status: 400, error: 'Invalid game record' }; records.push(c); }
  for (const d of deletes) if (!d || !GAMES.has(d.game) || typeof d.id !== 'string' || !d.id || d.id.length > 80) return { status: 400, error: 'Invalid delete' };

  if (records.length) {
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM games WHERE user_id = ?1 AND deleted = 0').bind(userId).first();
    if (n + records.length > LIMITS.perUser) {
      // Only refuse if they would really exceed the cap (updates of existing games do not add rows).
      const known = await env.DB.prepare('SELECT game, id FROM games WHERE user_id = ?1 AND deleted = 0').bind(userId).all();
      const have = new Set(known.results.map((x) => x.game + '/' + x.id));
      if (n + records.filter((r) => !have.has(r.game + '/' + r.id)).length > LIMITS.perUser) return { status: 409, error: 'Game limit reached' };
    }
  }
  const stmts = [
    ...records.map((r) => env.DB.prepare(UPSERT).bind(userId, r.game, r.id, r.savedAt, now, JSON.stringify(r))),
    ...deletes.map((d) => env.DB.prepare(TOMBSTONE).bind(userId, d.game, d.id, now)),
  ];
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));

  const since = Number.isFinite(body.since) && body.since > 0 ? Math.floor(body.since) : 0;
  const rows = await env.DB.prepare(
    'SELECT game, id, deleted, data, updated_at FROM games WHERE user_id = ?1 AND updated_at >= ?2 ORDER BY updated_at, game, id LIMIT ?3',
  ).bind(userId, since, LIMITS.pageSize + 1).all();
  const more = rows.results.length > LIMITS.pageSize;
  const page = more ? rows.results.slice(0, LIMITS.pageSize) : rows.results;
  return {
    status: 200,
    body: {
      serverTime: now,
      more,
      cursor: page.length ? page[page.length - 1].updated_at : since,
      games: page.filter((x) => !x.deleted).map((x) => JSON.parse(x.data)),
      deleted: page.filter((x) => x.deleted).map((x) => ({ game: x.game, id: x.id })),
    },
  };
}

export async function purgeOldTombstones(env, now = Date.now()) {
  await env.DB.prepare('DELETE FROM games WHERE deleted = 1 AND updated_at < ?1').bind(now - LIMITS.tombstoneDays * 864e5).run();
}

export async function deleteAccount(env, userId) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM games WHERE user_id = ?1').bind(userId),
    env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(userId),
  ]);
}
