// End to end for live sessions: two phones (two browser contexts) in the built page, a real Worker (Miniflare on a port).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('../../', import.meta.url).pathname;
const PORT = 18767, API_PORT = 18768, ORIGIN = `http://127.0.0.1:${PORT}`, API = `http://127.0.0.1:${API_PORT}`;
const KEYS = { forest: 'original-forest-score-v2', moor: 'dartmoor-multiplayer-session-v1', smoky: 'smoky-calculator-v1' };
// how to get a second player into each game, the way a person would (inside the game's own frame)
const ADD = { forest: "state.players.push(player('Player 2'));update()", moor: 'addPlayer()', smoky: "state.players.push(fresh('Player 2'));render();save()" };

const server = http.createServer((req, res) => {
  const f = ROOT + (new URL(req.url, ORIGIN).pathname.replace(/^\/+/, '') || 'index.html');
  if (!existsSync(f) || f.includes('..')) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
  res.end(f.endsWith('index.html') ? readFileSync(f, 'utf8').replace(/<script>window\.FS_SYNC=\{[^<]*\}<\/script>/, '') : readFileSync(f));
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const mf = new Miniflare({
  modules: true, scriptPath: new URL('../src/index.js', import.meta.url).pathname, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
  modulesRoot: new URL('../src', import.meta.url).pathname, compatibilityDate: '2026-08-01', host: '127.0.0.1', port: API_PORT,
  d1Databases: { DB: 'live-e2e' }, durableObjects: { ROOMS: { className: 'Room', useSQLite: true } },
  bindings: { ALLOWED_ORIGINS: ORIGIN, LIVE_MISS_MAX: '100000', LIVE_CREATE_MAX: '100000' },
});
await mf.ready;
const browser = await chromium.launch();
test.after(async () => { await browser.close(); await mf.dispose(); server.close(); });

async function phone() {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, locale: 'en-US' });
  await ctx.addInitScript(`window.FS_SYNC={apiUrl:${JSON.stringify(API)}};`);
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  await page.goto(ORIGIN + '/index.html'); await page.waitForTimeout(800);
  return { ctx, page, errs };
}
const players = (page, game) => page.evaluate(([k]) => { const o = JSON.parse(localStorage.getItem(k) || 'null'); return o ? o.players.map((p) => p.name) : null; }, [KEYS[game]]);
// A rename goes through the game itself (its in-memory state), like a person typing; writing only to localStorage would be overwritten by the game's next autosave.
const rename = (page, game, i, name) => page.frames().filter((f) => f !== page.mainFrame())[{ forest: 0, moor: 1, smoky: 2 }[game]]
  .evaluate(([k, i, n]) => { const o = JSON.parse(localStorage.getItem(k)); o.players[i].name = n; __fsLive.apply(o); }, [KEYS[game], i, name]);
const until = async (fn, what, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 150)); } throw new Error('timeout: ' + what + ' last=' + JSON.stringify(v)); };

for (const game of ['forest', 'moor', 'smoky']) {
  test(`${game}: host and guest share one session, each edits only their own seat`, async () => {
    const host = await phone(), guest = await phone();
    // host: second player in the game, then host a session from it
    const frames = host.page.frames().filter((f) => f !== host.page.mainFrame());
    const gf = (await Promise.all(frames.map(async (f) => ((await f.evaluate(() => typeof __fsLive !== 'undefined' && document.title).catch(() => false)) ? f : null)))).filter(Boolean);
    assert.equal(gf.length, 3, 'all three games expose the live hooks');
    const idx = { forest: 0, moor: 1, smoky: 2 }[game];
    await frames[idx].evaluate(ADD[game]); await host.page.waitForTimeout(500);
    assert.equal((await players(host.page, game)).length, 2);

    await host.page.click('#sp-live'); await host.page.click(`#lv-games button[data-g="${game}"]`);
    await host.page.waitForSelector('#livepanel:not([hidden])'); const code = (await host.page.innerText('#lp-code')).trim(); assert.match(code, /^[A-Z2-9]{4}$/);
    await host.page.click('#lp-close');

    await guest.page.click('#sp-live'); await guest.page.fill('#lv-code', code.toLowerCase()); await guest.page.press('#lv-code', 'Enter');
    await guest.page.waitForSelector('#livepanel:not([hidden])');
    await until(async () => (await players(guest.page, game))?.length === 2, 'guest got the roster');
    assert.equal(await guest.page.locator('#lp-seats li').count(), 2);
    await guest.page.locator('#lp-seats li').nth(0).locator('button').click();           // guest sits at seat 1
    await host.page.waitForTimeout(400);

    await rename(guest.page, game, 0, 'Anna');                                            // guest edits own seat
    await until(async () => (await players(host.page, game))?.[0] === 'Anna', 'host sees Anna');
    await rename(host.page, game, 1, 'Ben');                                              // host edits the free seat
    await until(async () => (await players(guest.page, game))?.[1] === 'Ben', 'guest sees Ben');
    await rename(guest.page, game, 1, 'Mallory');                                         // guest edits a seat that is not theirs
    await host.page.waitForTimeout(1200);
    assert.equal((await players(host.page, game))[1], 'Ben', 'the host copy of that seat is untouched');
    assert.deepEqual(host.errs, []); assert.deepEqual(guest.errs, []);

    // leaving brings the guest's earlier game back; ending closes the session for everyone else
    await guest.page.click('#lb-main'); await guest.page.click('#lp-leave');
    await until(async () => (await players(guest.page, game))?.length !== 2 || (await players(guest.page, game))[0] !== 'Anna', 'guest game restored');
    await host.page.click('#lb-main'); await host.page.click('#lp-end');
    await until(async () => (await host.page.locator('#livebar').isHidden()), 'host bar gone');
    await host.ctx.close(); await guest.ctx.close();
  });
}

test('an unknown code gives a clear message', async () => {
  const p = await phone(); await p.page.click('#sp-live'); await p.page.fill('#lv-code', 'ZZZZ'); await p.page.press('#lv-code', 'Enter');
  await until(async () => /No session with this code/.test(await p.page.innerText('#lv-msg')), 'not found message'); await p.ctx.close();
});

for (const game of ['forest', 'moor', 'smoky']) {
  test(`${game}: a guest adds themselves as a player; the host gets the new seat; the Live button sits in the game's tools`, async () => {
    const host = await phone(), guest = await phone();
    const frames = host.page.frames().filter((f) => f !== host.page.mainFrame()), gf = frames[{ forest: 0, moor: 1, smoky: 2 }[game]];
    assert.equal(await gf.locator('#live-session').count(), 1, 'Live session button is in the game tools');
    await host.page.evaluate((g) => { document.getElementById('sp-hist').click(); document.getElementById('h-back').click(); }, game);
    await host.page.click('#sp-live'); await host.page.click(`#lv-games button[data-g="${game}"]`);
    await host.page.waitForSelector('#livepanel:not([hidden])'); const code = (await host.page.innerText('#lp-code')).trim(); await host.page.click('#lp-close');
    // from inside the game, the button opens the seat list of the running session
    await gf.click('#live-session'); await host.page.waitForSelector('#livepanel:not([hidden])'); await host.page.click('#lp-close');

    await guest.page.click('#sp-live'); await guest.page.fill('#lv-code', code); await guest.page.press('#lv-code', 'Enter');
    await guest.page.waitForSelector('#livepanel:not([hidden])');
    await guest.page.fill('#lp-name', 'Cleo'); await guest.page.click('#lp-addbtn');
    await until(async () => (await players(host.page, game))?.includes('Cleo'), 'host got Cleo seat');
    await until(async () => (await players(guest.page, game))?.includes('Cleo'), 'guest has own seat');
    const n = (await players(host.page, game)).length; assert.ok(n >= 2);
    // Cleo edits her seat and the host sees it
    const idx = (await players(guest.page, game)).indexOf('Cleo');
    await rename(guest.page, game, idx, 'Cleopatra');
    await until(async () => (await players(host.page, game))?.includes('Cleopatra'), 'host sees the rename');
    assert.equal((await players(host.page, game)).length, n, 'no duplicate seats');
    // seats that are not yours are read-only; your own is editable
    const gframe = guest.page.frames().filter((f) => f !== guest.page.mainFrame())[{ forest: 0, moor: 1, smoky: 2 }[game]];
    const inertNow = () => gframe.evaluate(() => document.querySelector('main').inert);
    await until(async () => (await inertNow()) === false, 'own seat is editable');
    await gframe.evaluate((i) => __fsLive.focus(i), idx === 0 ? 1 : 0);
    await until(async () => (await inertNow()) === true, 'someone else\'s seat is read-only');
    assert.match(await gframe.evaluate(() => (document.getElementById('fs-ro-note') || {}).textContent || ''), /read only/);
    await gframe.evaluate((i) => __fsLive.focus(i), idx);
    await until(async () => (await inertNow()) === false, 'own seat editable again');
    {                                                                                       // removing your own player
      const before = (await players(host.page, game)).length;
      await gframe.evaluate((g) => { g === 'moor' ? removePlayer() : document.getElementById('remove-player').click(); }, game);
      await until(async () => (await players(host.page, game))?.length === before - 1 && !(await players(host.page, game)).includes('Cleopatra'), 'host sees the guest\'s player removed');
      await until(async () => !(await players(guest.page, game)).includes('Cleopatra'), 'guest copy stays removed');
      await guest.page.waitForTimeout(1200); assert.equal(await players(guest.page, game).then((a) => a.includes('Cleopatra')), false, 'it does not come back');
    }
    await guest.page.click('#lb-main'); await guest.page.waitForSelector('#livepanel:not([hidden])');
    const empty = await guest.page.evaluate(() => [...document.querySelectorAll('#livepanel button')].filter((b) => b.offsetParent && !b.textContent.trim() && !b.getAttribute('aria-label')).length);
    assert.equal(empty, 0, 'every visible button in the seat panel has a label');
    assert.match(await guest.page.innerText('#lp-leave'), /\S/); await guest.page.click('#lp-x');
    assert.deepEqual(host.errs, []); assert.deepEqual(guest.errs, []);
    await host.ctx.close(); await guest.ctx.close();
  });
}
