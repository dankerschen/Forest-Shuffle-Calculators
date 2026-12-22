# Forest Shuffle scorer: handover for Claude Code

Owner: Dan Kerschen (dan@kerschen.lu), German teacher in Luxembourg. He plays Forest Shuffle and
publishes this on **GitHub Pages**. The page is `index.html` (about 3.7 MB, fully self-contained, no external scripts, fonts or images).
Since Dec 2026 it is also an installable, offline-capable app: the build writes `manifest.webmanifest`, `sw.js` and
four icon PNGs next to it (`tools/pwa.py`; the icon is a crop of `art/hero_forest.jpg`: robin on the oak branch). Dan lifted the one-file limit for that; the page itself stays one file. He writes in English; the page itself
is English, French and German.

## What it is

An unofficial scoring calculator for three games, in one page: **Forest Shuffle** (base game, plus
Alpine, Woodland Edge, Exploration), **Dartmoor** (plus Exmoor) and **Smoky Mountains**.
Hard rules from Dan:
- Each game keeps its own calculation. **Never mix calculations between games.**
- All three share one layout, one look and one set of tools (language, rules notes, dark mode,
  session backup, BG Stats export).
- Keep the page self-contained. No CDN, no tracking. A server is allowed only as an OPTIONAL layer (planned: Cloudflare
  Worker on workers.dev with recovery-key sync and live sessions); the app must keep working fully without it.

## Repo layout

```
index.html                 BUILT OUTPUT. Never edit by hand; rebuild instead.
README.md LICENSE THIRD-PARTY-NOTICES.md .nojekyll   (.nojekyll = serve files as they are, no Jekyll)
tools/
  build.py                 entry point: `python3 tools/build.py` rewrites ../index.html
  shell_template.html      outer page: splash game chooser, game switcher state, theme/lang sync, 3 empty iframes
  base_forest.html  base_moor.html  base_smoky.html   the three upstream-derived calculators (inputs)
  b4_common.py             shared CSS (CSS, LAYOUT_CSS, TOOLS_CSS) and shared JS (scroll-spy, click handler, home link)
  b4_forest.py b4_moor.py b4_smoky.py   per-game patches: hero, groups, nav, save notes, etc.
  b4_promos.py             Forest promo cards (box "Promos", hidden by default): data, rules, hints
  pwa.py                   manifest, icons, sw.js and the shell patch (head links + registration). The cache name is a hash of
                           index.html. patch_shell runs AFTER the NEWTHEME block in build.py, which cuts up to the last
                           `</script></body></html>`.
b4_history.py            game side of the local history: "Save game to history" button, injected into all three games
b4_credits.py            footer credits and the Lookout PDF links (DOCS dict)
  i18n_build.py            merges the dictionaries and embeds i18n_engine.js per game
  i18n_engine.js           runtime translator (DOM text, attributes, regex rules, dialogs)
  i18n_ui.py  i18n_names.py  i18n_rules.py  moor_i18n.json   EN -> (FR, DE) data
  art/                     hero_*.jpg, strip_*.jpg, motif_*_*.webp, splash_*.webp (AI-generated, embedded as base64)
  tests/                   Playwright scripts (see below); output goes to tools/.work/ (git-ignored)
```

## Build and test

```
python3 tools/build.py            # prints "built <bytes>"
pip install playwright && playwright install chromium     # once, for the tests
python3 tools/tests/shots.py      # extracts the three games to tools/.work/*.html and takes screenshots
python3 tools/tests/test4.py      # nav links scroll to their section and the highlight follows
python3 tools/tests/test5.py      # functional checks per game, plus FR/DE nav
python3 tools/tests/test6.py      # sticky home icon: scrolls to the top, exists in all games, phone and desktop
python3 tools/tests/t_lang.py     # language sync across the three games in the combined page
python3 tools/tests/t_names.py    # default player names follow the language (tab, name input, stored session)
python3 tools/tests/t_smoky9.py   # the nine late Smoky cards against the German appendix examples
python3 tools/tests/t_promos.py   # Forest promo cards: scoring, box toggle, German names
python3 tools/tests/t_moor_dp04.py  # Dartmoor DP04 Lambs / Willow Ptarmigan
python3 tools/tests/t_symbols.py  # Alpine / Woodland Edge symbol tags (Blueberry, Capercaillie, five Exploration cards)
python3 tools/tests/t_pwa.py      # manifest, icons, sw.js matches index.html, worker controls the page, offline reload works
python3 tools/tests/t_history.py  # save from each game, update-not-duplicate, History screen, export/import, German
python3 tools/tests/t_splash.py   # splash game chooser: shown, language, last played, deep links, phone + desktop
python3 tools/tests/i18n_check.py forest|moor|smoky   # lists strings left untranslated in FR/DE
```
Run `shots.py` first: the other tests open the extracted `tools/.work/<game>.html` files.
The rebuild from a clean checkout was verified byte-identical to the last delivered `index.html`.
`test4.py` prints one harmless "mismatch" per game for the home icon (empty label, current = Trees).

## Architecture in short

- `index.html` is a shell with three `<iframe id="f-forest|f-moor|f-smoky" srcdoc="..." hidden>`.
  The shell shows one at a time and uses the hash `#forest`, `#moor` or `#smoky`.
- Splash (`#splash` in `shell_template.html`): a game chooser shown when the page opens without `#forest`, `#moor` or
  `#smoky` in the address. It has EN/FR/DE buttons (its own small text table `SP_T`, the shell has no i18n engine),
  marks the last played game, and Escape opens that game. The Games button in each game reopens it (`spOpen`). Its script sits before the main shell script on purpose: it
  must read the address before `show()` rewrites the hash, and `NEWTHEME` in `build.py` replaces everything from
  `const dark=` to the end. Tiles use `art/splash_*.webp` (600 px copies of the hero art), embedded by `build.py`.
  `t_lang.py` and `t_names.py` open `index.html#forest` to skip it.
- Shell and frames talk by `postMessage`: `fsGame` (switch game), `fsTheme` (light/dark), `fsLang`
  (en/fr/de). Shell keeps `fs-last-game`, `fs-theme`, `fs-lang` in localStorage. srcdoc frames share
  the parent origin, so frames read the same localStorage.
- Each game has `<header class="hero">` with `.hero-top` = a "Games" button (`.hero-back .tool-games`, posts
  `fsSplash` to the shell, which reopens the splash) + `.hero-tools` (rules and dark-mode buttons as icons with tiny
  captions). The game switcher was removed (Dan, Nov 2026); the language is chosen on the splash. The language
  select stays in each game, hidden (`.tool-lang{display:none}`), because the i18n engine and Dartmoor read it; tests
  set it with `select_option(..., force=True)`. The `.sticky-controls`
  block holds `.player-bar` (player tabs, plus `.sticky-tools` that proxy the hero's rules and dark
  buttons) and `.category-nav` (section links, with a house icon `.nav-top` first that scrolls to the top).
- Shared JS in `b4_common.py` does scroll-spy, sets `--sticky-height`, and intercepts in-page `#` links with
  `scrollIntoView` (browser anchor jumps inside srcdoc frames were unreliable, probably Safari/iPad).
  Sections have `scroll-margin-top: calc(var(--sticky-height) + 14px)`.
- Build style: every patch is a string substitution through `once(t, old, new, label)` or
  `sub1(t, pattern, repl, label)`, which **assert exactly one match**. If an upstream base file changes,
  the build fails loudly instead of silently producing something wrong.

## History (local only)

- Each game saves a finished play with its own BG Stats payload (`payload()` in Forest, `bgPayload()` in Dartmoor and
  Smoky), so the same rules apply: review box ticked, unique names. Records go to localStorage `fs-history` as
  `{v:1,games:[{id,game,date,savedAt,location?,durationMin?,players:[{name,score,rank,winner}]}]}`. `id` is the
  play's `sourcePlayId`, so saving again updates the record. A later cloud sync should reuse this format.
- The History screen (`#history`, opened from the splash) lives in `shell_template.html` with its own text table `T`
  (EN/FR/DE), like the splash. It has a filter by game, per-player stats, delete, and JSON export and import.
- The button and its three strings are translated through `i18n_ui.py`.

## Sync backend (optional, `worker/`)

- A Cloudflare Worker + D1 database in `worker/` (own `package.json`; not part of the page build). Sign-in is a
  **recovery key** (Dan skipped Google and e-mail; an e-mail code would need a domain): the device makes a 160-bit key,
  the server stores only its SHA-256 hash as the user id, plus our own signed 30-day session token. `POST /sync` merges
  game records in the `fs-history` format (last write by `savedAt` wins, deletion markers for 90 days). Details and deploy
  steps: `worker/README.md`; Dan's click-by-click guide: `worker/SETUP-IN-PLAIN-ENGLISH.md`.
- Tests: `cd worker && npm install && npm test` (Miniflare, 30 tests, no Cloudflare account needed) and
  `npm run test:e2e` (the built page in Chromium against the real Worker; needs Playwright and a built page).
- The sync UI is a "Sync across devices" section in the History screen (`shell_template.html`, script block `fsSync`). It
  exists only when `tools/sync_config.json` has an `apiUrl` (the build then writes `window.FS_SYNC`); otherwise it removes
  itself and the page behaves as before. Client state is in localStorage `fs-sync` (token, key, cursor, uploaded map,
  pending deletes). The key is kept on the device so the session renews quietly; "Show my key" reveals it again.
- Deployed (Dec 2026): `https://forest-shuffle-calculators.dan-9d4.workers.dev`, built from `main` by Cloudflare Git (root directory `worker`, Worker name must equal `name` in `wrangler.toml`). `SESSION_SECRET` is optional: if missing or under 16 characters the Worker creates one in the D1 table `meta` (`withSecret` in `src/auth.js`); a dashboard secret was not seen by the Worker once. 500 responses include the reason, and the page shows the HTTP status. Dan works directly on `main` (no PRs).
- Live sessions (Dec 2026): `worker/src/room.js` is a SQLite-backed Durable Object per 4-character code (`POST /live` creates,
  `GET /live/CODE` upgrades to a WebSocket). No account needed; the host token is returned once at creation. Each seat (player
  index) is edited only by whoever claimed it; the host also edits free seats and the roster; rooms expire 24 h after the last
  change; 30 players, 256 KB, 40 messages per 10 s. The shell (`#live`, `#livebar`, `#livepanel` and the script in
  `shell_template.html`) holds the connection, polls the game's own localStorage key every 450 ms and sends changed seats; the games only
  expose `__fsLive.apply/focus` (`tools/b4_live.py`). A guest's earlier local game is stashed on join and restored on leave. Guests add themselves with "Add me as a player" (`add` message; the game's `__fsLive.blank(name)` builds the player); the host adopts new seats. The game tools have a "Live session" button (`LIVE_BTN` in `b4_live.py`, only when the page has `FS_SYNC`); the splash keeps one for joining.
  Tests: `worker/test/live.test.js` (Worker) and `worker/test/live-e2e.test.js` (two phones, all three games).
- Live hardening (Dec 2026): `okSession`/`okPlayer` in `room.js` check every player (plain object, name string up to 100,
  short optional id, Dartmoor needs a `state` object, 64 KB each) on create, seat, add and meta, so a guest cannot push
  `null` or a string that every device then fails to load. `worker/src/limits.js` counts per address (`CF-Connecting-IP`,
  table `rate` in D1, created on first use, so no migration): 20 wrong or expired codes per 10 minutes and 20 sessions
  created per hour, answered with 429 (the page just shows its generic connection error). Fails open if D1 is down.
  `LIVE_MISS_MAX` and `LIVE_CREATE_MAX` override the limits (the tests set them high; `test/live-limits.test.js` sets 3).
- Not done: Dartmoor/Smoky checked only through the test (not on real phones). Codes are still 4 characters. D1 database id is already in `worker/wrangler.toml`.

## i18n (EN, FR, DE)

- The engine keys text nodes by their English text and stores originals, so switching back to English is exact.
  It also translates aria-label, placeholder, title and alt, plus regex patterns (for example "N points per copy",
  "Name (DP01)") and wraps alert/confirm/prompt.
- Merge order in `i18n_build.py`: UI, BOX, BODIES, CONDITIONS, WARNINGS, FOOTER, game names, EXTRA. EXTRA wins.
  Identity entries (value equals key) are dropped, otherwise they block the regex rules.
- Dartmoor has its own language machinery; the engine drives it through `#language-select` and `dartmoor-language`,
  and must skip Moor's `#session-status` and `#bg-status` (`own()`), or the two fight and the page hangs.
- Names: German follows Lookout's official appendices. French follows the French Forêt Mixte rulebook, Dan's
  French score sheet, and the Dartmoor French play aid. French for the other Forest expansions and for Smoky
  Mountains uses common species names (flagged to Dan, not official). The Dartmoor promo names DP01 to DP03 are
  my own wording. The Lookout French play aid forbids reproducing its rules, so only names and terms were taken.

## Gotchas learned the hard way

- Moor's ID rules (`#rules-visibility-toggle`) beat class selectors, so `TOOLS_CSS` needs `!important`.
- Game JS rewrites button text itself; `norm()` strips ": On/Off" and ": Hide/Show cards" suffixes.
- Engine attribute translation must not re-set an unchanged attribute (it caused an infinite loop once).
- Shell theme/lang patch in `build.py` (`NEWTHEME`) is keyed on `const dark=matchMedia(`. Keep that anchor.
- The footers link the official Lookout PDFs (`DOCS` in `b4_credits.py`). Don't paste rulebook text.

## Open items (none blocking)

1. ~~Real-device testing~~ Done: Dan tested on his phone, all good (Nov 2026). Dan keeps the home icon.
2. ~~Nine Smoky cards with manual points~~ Done from Lookout's German appendix (15.06.2026): Yellow Birch 1 each,
   Sapsucker and Yellow Perch 2 each, Wood Thrush and Yellow Bullhead 0, Wood Frog 1 per tree, White-Tailed Deer
   2 per tree, White-Footed Mouse 1 per mouse (itself included), Wintergreen 3 per squirrel. No card is manual now.
3. ~~Default player names stay English in the input.~~ Done: `fsDefName(n)` creates "Player/Joueur/Person n"; on a
   language switch the engine renames players whose name is still a default in any language, via the per-game
   `window.__fsPlayers` hook in `build.py` (`PLAYER_HOOK`). Custom names are never touched.
4. Remaining `confirm()`/`alert()` dialogs: Dan is fine with them as they are. No change planned.
5. French names for Smoky Mountains and for the Woodland Edge/Exploration expansions are not official. Settled:
   Dan found no French rules online, so the common species names stay (the footer says so). Revisit only if
   an official French appendix appears.
6. Forest promos: 25 card halves added in `tools/b4_promos.py` (box "Promos", off by default). Rules come from Dan's
   card photos (P017, P018, P020, P023, P025, P026, P027, P030, PX25) and from Dan's fan-compiled handover (P003 bat,
   P005 Chinese Hare, P013 Meeps, P021 Black Stork, P022, P024, P029), marked per card. Promos already in Exploration
   are not repeated. Not added (rules missing or conflicting): P002 4th Fire Salamander, P003 hare, P005a, P006 Water
   Vole promo, P009 badger, P019, P021 Iberian Lynx. Open questions: the boot symbol has no official name yet; does
   Memorial Linden count as a Linden for the Linden majority (currently no)? Robber has no symbols set.
   Dartmoor DP04 added (`add_dp04` in `b4_moor.py`): Lambs 1 point as `hoof-lambs` (counts as a hoof), Willow
   Ptarmigan 3 points as `bird-side-willowptarmigan`; effects not scored. Smoky SP06-SP08 not added: no scoring known.

7. Compared with other GitHub calculators (Dec 2026: soldag, garfix, ZiNNED; no second Smoky calculator exists): Smoky agrees on all 68
   cards. Forest fixes: Blueberry and Capercaillie are Alpine cards (box and symbol), and Cardinal, Robin, Wild Tulip, Say's Firefly
   and White Stork carry a Woodland Edge symbol (soldag, garfix). Still open: Exploration Elk scores 2 per Sapling/Birch/Douglas Fir
   here and in soldag, but 3 in garfix; check the official Exploration appendix.

## Working agreement

- Make changes in `tools/*.py`, `tools/i18n_*`, `tools/base_*.html` or `shell_template.html`, rebuild, run the tests, commit
  `index.html` together with the source change.
- Keep the layout identical across the three games. A change in one game's hero, nav, sticky row or tools goes in all three.
- Credits and licences: MIT for our parts; upstream MIT code from Sören Oldag and Mikko Saari (see THIRD-PARTY-NOTICES.md).
  Artwork is AI-generated; game names and rules belong to Lookout GmbH.
