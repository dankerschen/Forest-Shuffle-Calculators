// End to end: the real page (built index.html) in Chromium talks to the real Worker (Miniflare + D1).
// No external services: sign-in is a recovery key, so the whole flow runs locally.
// Needs a built page (python3 tools/build.py) and Playwright (preinstalled in the cloud container).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('../../', import.meta.url).pathname;
const PORT = 18765, ORIGIN = `http://127.0.0.1:${PORT}`, API = 'https://sync.test';
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const uid = async (key) => 'k_' + await sha('forest-shuffle-key-v1:' + key.toUpperCase().replace(/[^0-9A-Z]/g, ''));

// static server for the repo root (the page and its files)
const server = http.createServer((req, res) => {
  const f = ROOT + (new URL(req.url, ORIGIN).pathname.replace(/^\/+/, '') || 'index.html');
  if (!existsSync(f) || f.includes('..')) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
  // serve the page without its built-in sync address, so each test decides whether sync exists and where it points
  res.end(f.endsWith('index.html') ? readFileSync(f, 'utf8').replace(/<script>window\.FS_SYNC=\{[^<]*\}<\/script>/, '') : readFileSync(f));
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const mf = new Miniflare({
  modules: true, scriptPath: new URL('../src/index.js', import.meta.url).pathname, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
  modulesRoot: new URL('../src', import.meta.url).pathname, compatibilityDate: '2026-08-01', d1Databases: { DB: 'e2e-db' },
  bindings: { ALLOWED_ORIGINS: ORIGIN, SESSION_SECRET: 'e2e-secret-e2e-secret-e2e-secret' },
});
const db = await mf.getD1Database('DB');
for (const s of readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8').replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
const browser = await chromium.launch();
test.after(async () => { await browser.close(); await mf.dispose(); server.close(); });

// One "device" = one browser context (own localStorage). `sync` false = the page as built, without sync configured.
async function device({ sync = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, locale: 'en-US' });
  const seen = [];
  if (sync) await ctx.addInitScript(`window.FS_SYNC={apiUrl:${JSON.stringify(API)}};`);
  await ctx.route(API + '/**', async (route) => {
    const r = route.request(); seen.push(r.method() + ' ' + new URL(r.url()).pathname);
    const res = await mf.dispatchFetch(r.url(), { method: r.method(), headers: r.headers(), body: r.postData() || undefined });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  await page.goto(ORIGIN + '/index.html'); await page.waitForTimeout(600);
  return { ctx, page, seen, errs };
}
const rec = (id, game = 'forest', over = {}) => ({ id, game, date: '2026-12-20 10:00:00', savedAt: Date.now() - 500,
  players: [{ name: 'Ada', score: 80, rank: 1, winner: true }, { name: 'Bo', score: 60, rank: 2, winner: false }], ...over });
const seed = (page, games) => page.evaluate((g) => localStorage.setItem('fs-history', JSON.stringify({ v: 1, games: g })), games);
const local = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('fs-history') || '{"games":[]}').games.map((g) => g.id).sort());
const openHistory = async (page) => { await page.click('#sp-hist'); await page.waitForTimeout(300); };
const waitSynced = (page) => page.waitForFunction(() => /Synced:/.test(document.getElementById('h-sync').innerText), null, { timeout: 8000 });
const serverGames = async (key) => (await db.prepare('SELECT id FROM games WHERE user_id = ?1 AND deleted = 0 ORDER BY id').bind(await uid(key)).all()).results.map((x) => x.id);
// Creates a key on this device the way a person would: create, read the key, tick "I have saved it", continue.
async function createKey(page) {
  await page.click('#h-create'); await page.waitForSelector('#h-key');
  const key = (await page.innerText('#h-key')).trim();
  assert.equal(await page.locator('#h-go').isDisabled(), true, 'Continue waits for the tick');
  await page.check('#h-saved'); await page.click('#h-go'); await waitSynced(page);
  return key;
}
async function enterKey(page, key) { await page.click('#h-have'); await page.fill('#h-keyin', key); await page.click('#h-enter'); await waitSynced(page); }

test('without a sync config the page shows no sync section and makes no network calls to it', async () => {
  const d = await device({ sync: false }); await openHistory(d.page);
  assert.equal(await d.page.locator('.h-sync-only').count(), 0);
  assert.deepEqual(d.seen, []); assert.deepEqual(d.errs, []); await d.ctx.close();
});

test('nothing is contacted until the person confirms the saved key', async () => {
  const d = await device(); await openHistory(d.page);
  await d.page.click('#h-create'); await d.page.waitForSelector('#h-key');
  assert.match(await d.page.innerText('#h-key'), /^[0-9A-Z]{4}(-[0-9A-Z]{4}){7}$/, 'key is 8 groups of 4');
  assert.deepEqual(d.seen, [], 'no request while the key is only shown');
  await d.page.click('#h-cancel');
  assert.ok(await d.page.locator('#h-create').isVisible()); assert.deepEqual(d.seen, []);
  assert.equal(await d.page.evaluate(() => localStorage.getItem('fs-sync')), null, 'nothing stored after cancel'); await d.ctx.close();
});

test('"Save in password manager" submits a login form to nowhere, with the key as the password', async () => {
  const d = await device(); await openHistory(d.page);
  await d.page.click('#h-create'); await d.page.waitForSelector('#h-key');
  const shown = (await d.page.innerText('#h-key')).trim();
  await d.page.evaluate(() => { window.__sub = null; document.addEventListener('submit', (e) => { window.__sub = { id: e.target.id, user: e.target.username.value, pass: e.target.password.value, ac: e.target.password.autocomplete, target: e.target.target, action: e.target.getAttribute('action') }; }, true); });
  await d.page.click('#h-pm'); await d.page.waitForTimeout(300);
  const sub = await d.page.evaluate(() => window.__sub);
  assert.deepEqual(sub, { id: 'h-pmform', user: 'Forest Shuffle sync key', pass: shown, ac: 'new-password', target: 'h-pmframe', action: 'about:blank' });
  assert.match(await d.page.innerText('#h-sync'), /password manager .* should now offer to save it/);
  assert.deepEqual(d.seen, [], 'nothing was sent anywhere');
  assert.equal(await d.page.url().includes('about:blank'), false, 'the page itself did not navigate');
  assert.equal((await d.page.innerText('#h-key')).trim(), shown, 'still showing the key');
  assert.deepEqual(d.errs, []); await d.ctx.close();
});

test('two devices: create key, upload, enter key elsewhere, download, delete, sign out', async () => {
  const A = await device(), B = await device();
  await seed(A.page, [rec('g1'), rec('g2', 'moor')]);
  await openHistory(A.page); const key = await createKey(A.page);
  assert.deepEqual(await serverGames(key), ['g1', 'g2'], 'device A uploaded its games');

  await openHistory(B.page); await enterKey(B.page, key);
  assert.deepEqual(await local(B.page), ['g1', 'g2'], 'device B received them');
  assert.equal(await B.page.locator('#h-list > li').count(), 2);

  await B.page.locator('#h-list .h-del').first().click(); await B.page.waitForTimeout(1500);
  assert.equal((await serverGames(key)).length, 1, 'server dropped it');
  await A.page.click('#h-syncnow'); await waitSynced(A.page);
  assert.equal((await local(A.page)).length, 1, 'A removed it too');

  await A.page.evaluate((r) => { const o = JSON.parse(localStorage.getItem('fs-history')); o.games.push(r); localStorage.setItem('fs-history', JSON.stringify(o)); }, rec('g3', 'smoky'));
  await A.page.click('#h-syncnow'); await waitSynced(A.page);
  await B.page.click('#h-syncnow'); await waitSynced(B.page);
  assert.ok((await local(B.page)).includes('g3'), 'B received the new game');

  // the key can be shown again later, and signing out keeps the games here
  await A.page.click('#h-showkey'); assert.equal((await A.page.innerText('#h-key')).trim(), key);
  await A.page.click('#h-signout');
  assert.ok(await A.page.locator('#h-create').isVisible()); assert.equal((await local(A.page)).length, 2);
  assert.equal(await A.page.evaluate(() => (JSON.parse(localStorage.getItem('fs-sync')).key || '') + (JSON.parse(localStorage.getItem('fs-sync')).token || '')), '', 'key and token are gone from this device');
  // signing back in with the key adds no duplicates
  await enterKey(A.page, key); assert.equal((await serverGames(key)).length, 2);
  assert.deepEqual(A.errs.concat(B.errs), []);
  await A.ctx.close(); await B.ctx.close();
});

test('a wrong or mistyped key is refused with a clear message', async () => {
  const A = await device(); await openHistory(A.page); const key = await createKey(A.page);
  const B = await device(); await openHistory(B.page);
  const typo = key.slice(0, -1) + (key.endsWith('0') ? '1' : '0');
  await B.page.click('#h-have'); await B.page.fill('#h-keyin', typo); await B.page.click('#h-enter'); await B.page.waitForTimeout(800);
  assert.match(await B.page.innerText('#h-sync'), /Key not found/);
  await B.page.fill('#h-keyin', 'too-short'); await B.page.click('#h-enter'); await B.page.waitForTimeout(300);
  assert.match(await B.page.innerText('#h-sync'), /does not look like a recovery key/);
  assert.equal(await B.page.evaluate(() => (JSON.parse(localStorage.getItem('fs-sync') || '{}')).token || ''), '');
  // typing it in lower case with spaces still works
  await B.page.fill('#h-keyin', key.toLowerCase().replace(/-/g, ' ')); await B.page.click('#h-enter'); await waitSynced(B.page);
  await A.ctx.close(); await B.ctx.close();
});

test('an expired session is renewed quietly with the stored key', async () => {
  const d = await device(); await seed(d.page, [rec('e1')]); await openHistory(d.page); const key = await createKey(d.page);
  await d.page.evaluate(() => { const s = JSON.parse(localStorage.getItem('fs-sync')); s.exp = 1; s.token = 'v1.stale.stale'; localStorage.setItem('fs-sync', JSON.stringify(s)); });
  await d.page.click('#h-syncnow'); await waitSynced(d.page);
  assert.ok((await d.seen.filter((x) => x === 'POST /auth/key').length) >= 2, 'it signed in again by itself');
  assert.deepEqual(await serverGames(key), ['e1']); await d.ctx.close();
});

test('deleting the account removes the online copy and keeps local games', async () => {
  const d = await device(); await seed(d.page, [rec('keep1')]);
  await openHistory(d.page); const key = await createKey(d.page);
  assert.ok((await serverGames(key)).includes('keep1'));
  await d.page.click('#h-delacc'); await d.page.waitForTimeout(1000);
  assert.deepEqual(await serverGames(key), []);
  assert.deepEqual(await local(d.page), ['keep1']);
  assert.ok(await d.page.locator('#h-create').isVisible());
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?1').bind(await uid(key)).first()).n, 0);
  await d.ctx.close();
});

test('an offline server gives a calm message and keeps pending deletes', async () => {
  const d = await device(); await seed(d.page, [rec('o1')]);
  await openHistory(d.page); await createKey(d.page);
  await d.ctx.unroute(API + '/**'); await d.ctx.route(API + '/**', (r) => r.abort());
  await d.page.locator('#h-list .h-del').first().click(); await d.page.waitForTimeout(1500);
  assert.match(await d.page.innerText('#h-sync'), /Cannot reach the sync server/);
  const pending = await d.page.evaluate(() => JSON.parse(localStorage.getItem('fs-sync')).del);
  assert.deepEqual(pending, [{ game: 'forest', id: 'o1' }], 'the delete is remembered for the next sync');
  await d.ctx.close();
});
