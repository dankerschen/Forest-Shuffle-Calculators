// End to end: the real page (built index.html) in Chromium talks to the real Worker (Miniflare + D1).
// Google is faked: its sign-in script is replaced by a stub, and its key server by Miniflare's outbound service.
// Needs a built page (python3 tools/build.py) and Playwright (preinstalled in the cloud container).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('../../', import.meta.url).pathname;
const PORT = 18765, ORIGIN = `http://127.0.0.1:${PORT}`, API = 'https://sync.test';
const CLIENT = 'e2e-client.apps.googleusercontent.com';
const b64u = (b) => Buffer.from(b).toString('base64url');

const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'e2e', alg: 'RS256', use: 'sig' };
async function idToken(claims = {}) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'e2e', typ: 'JWT' }));
  const p = b64u(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT, sub: 'e2e-user', exp: Math.floor(Date.now() / 1000) + 3600, ...claims }));
  return `${h}.${p}.${b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(h + '.' + p)))}`;
}

// static server for the repo root (the page and its files)
const server = http.createServer((req, res) => {
  const f = ROOT + (new URL(req.url, ORIGIN).pathname.replace(/^\/+/, '') || 'index.html');
  if (!existsSync(f) || f.includes('..')) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const mf = new Miniflare({
  modules: true, scriptPath: new URL('../src/index.js', import.meta.url).pathname, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
  modulesRoot: new URL('../src', import.meta.url).pathname, compatibilityDate: '2026-08-01', d1Databases: { DB: 'e2e-db' },
  bindings: { ALLOWED_ORIGINS: ORIGIN, GOOGLE_CLIENT_ID: CLIENT, SESSION_SECRET: 'e2e-secret-e2e-secret-e2e-secret', GOOGLE_JWKS_URL: 'https://google.test/certs' },
  outboundService: (req) => req.url.startsWith('https://google.test/certs') ? Response.json({ keys: [jwk] }) : new Response('blocked', { status: 502 }),
});
const db = await mf.getD1Database('DB');
for (const s of readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8').replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
const browser = await chromium.launch();
test.after(async () => { await browser.close(); await mf.dispose(); server.close(); });

const GSI_STUB = `window.google={accounts:{id:{initialize(c){window.__gcb=c.callback},renderButton(el){const b=document.createElement('button');b.id='fake-google';b.textContent='Google';b.onclick=()=>window.__gcb({credential:window.__TOKEN});el.appendChild(b)}}}};`;

// One "device" = one browser context (own localStorage). `sync` false = the page as built, without sync configured.
async function device({ sync = true, credential } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, locale: 'en-US' });
  const seen = [];
  if (sync) await ctx.addInitScript(`window.FS_SYNC={apiUrl:${JSON.stringify(API)},googleClientId:${JSON.stringify(CLIENT)}};window.__TOKEN=${JSON.stringify(credential || await idToken())};`);
  await ctx.route(API + '/**', async (route) => {
    const r = route.request(); seen.push(r.method() + ' ' + new URL(r.url()).pathname);
    const res = await mf.dispatchFetch(r.url(), { method: r.method(), headers: r.headers(), body: r.postData() || undefined });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  await ctx.route('https://accounts.google.com/gsi/client', (route) => { seen.push('GSI'); route.fulfill({ contentType: 'text/javascript', body: GSI_STUB }); });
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
const server_ = async (sub = 'e2e-user') => (await db.prepare('SELECT id FROM games WHERE user_id = ?1 AND deleted = 0 ORDER BY id').bind(sub).all()).results.map((x) => x.id);
async function signIn(page) { await page.click('#h-signin'); await page.click('#fake-google'); await waitSynced(page); }

test('without a sync config the page shows no sync section and makes no network calls to it', async () => {
  const d = await device({ sync: false }); await openHistory(d.page);
  assert.equal(await d.page.locator('#h-sync').count(), 0);
  assert.equal(await d.page.locator('.h-sync-only').count(), 0);
  assert.deepEqual(d.seen, []); assert.deepEqual(d.errs, []); await d.ctx.close();
});

test('Google script is not loaded until the person taps sign in', async () => {
  const d = await device(); await openHistory(d.page);
  assert.ok(await d.page.locator('#h-signin').isVisible());
  assert.deepEqual(d.seen, [], 'nothing contacted yet');
  await d.page.click('#h-signin'); await d.page.waitForSelector('#fake-google');
  assert.deepEqual(d.seen, ['GSI']); await d.ctx.close();
});

test('two devices: sign in, upload, download, delete and sign out', async () => {
  const A = await device(), B = await device();
  await seed(A.page, [rec('g1'), rec('g2', 'moor')]);
  await openHistory(A.page); await signIn(A.page);
  assert.deepEqual(await server_(), ['g1', 'g2'], 'device A uploaded its games');
  assert.match(await A.page.innerText('#h-sync'), /Signed in\./);

  await openHistory(B.page); await signIn(B.page);
  assert.deepEqual(await local(B.page), ['g1', 'g2'], 'device B received them');
  assert.equal(await B.page.locator('#h-list > li').count(), 2, 'and shows them in the list');

  // B deletes one; A learns about it
  await B.page.locator('#h-list .h-del').first().click(); await B.page.waitForTimeout(1500);
  assert.equal((await server_()).length, 1, 'server dropped it');
  await A.page.click('#h-syncnow'); await waitSynced(A.page);
  assert.equal((await local(A.page)).length, 1, 'A removed it too');

  // A saves a new game (as a game page would) and syncs; B gets it
  await A.page.evaluate((r) => { const o = JSON.parse(localStorage.getItem('fs-history')); o.games.push(r); localStorage.setItem('fs-history', JSON.stringify(o)); }, rec('g3', 'smoky'));
  await A.page.click('#h-syncnow'); await waitSynced(A.page);
  await B.page.click('#h-syncnow'); await waitSynced(B.page);
  assert.ok((await local(B.page)).includes('g3'), 'B received the new game');

  // sign out keeps the local games and shows the sign-in button again
  await A.page.click('#h-signout');
  assert.ok(await A.page.locator('#h-signin').isVisible());
  assert.equal((await local(A.page)).length, 2);
  assert.deepEqual(A.errs.concat(B.errs), []);
  await A.ctx.close(); await B.ctx.close();
});

test('a wrong Google token is refused with a message', async () => {
  const d = await device({ credential: await idToken({ aud: 'someone-else' }) }); await openHistory(d.page);
  await d.page.click('#h-signin'); await d.page.click('#fake-google'); await d.page.waitForTimeout(800);
  assert.match(await d.page.innerText('#h-sync'), /Sign-in failed/);
  assert.equal(await d.page.evaluate(() => (JSON.parse(localStorage.getItem('fs-sync') || '{}')).token || ''), '');
  await d.ctx.close();
});

test('deleting the account removes the online copy and keeps local games', async () => {
  const d = await device({ credential: await idToken({ sub: 'e2e-del' }) }); await seed(d.page, [rec('keep1')]);
  await openHistory(d.page); await signIn(d.page);
  assert.ok((await server_('e2e-del')).includes('keep1'));
  await d.page.click('#h-delacc'); await d.page.waitForTimeout(1000);
  assert.deepEqual(await server_('e2e-del'), []);
  assert.deepEqual(await local(d.page), ['keep1']);
  assert.ok(await d.page.locator('#h-signin').isVisible()); await d.ctx.close();
});

test('an offline server gives a calm message and keeps pending deletes', async () => {
  const d = await device({ credential: await idToken({ sub: 'e2e-off' }) }); await seed(d.page, [rec('o1')]);
  await openHistory(d.page); await signIn(d.page);
  await d.ctx.unroute(API + '/**'); await d.ctx.route(API + '/**', (r) => r.abort());
  await d.page.locator('#h-list .h-del').first().click(); await d.page.waitForTimeout(1500);
  assert.match(await d.page.innerText('#h-sync'), /Cannot reach the sync server/);
  const pending = await d.page.evaluate(() => JSON.parse(localStorage.getItem('fs-sync')).del);
  assert.deepEqual(pending, [{ game: 'forest', id: 'o1' }], 'the delete is remembered for the next sync');
  await d.ctx.close();
});
