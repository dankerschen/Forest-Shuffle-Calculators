# Forest Shuffle sync backend (optional)

A small Cloudflare Worker with a D1 database. It lets people keep their game history on every device, with a recovery key instead of an account.
The scorer works fully without it: nothing here is needed to score a game, and the page never depends on it.

**Status:** backend, tests and the sync section in the scorer are done. Not deployed yet. Live sessions
(Durable Objects) come after that. A click-by-click guide for the owner: `SETUP-IN-PLAIN-ENGLISH.md`.

## How sign-in works

There is no account, e-mail or third-party login. The scorer makes a random 160-bit **recovery key** on the device
(`XXXX-XXXX-...`, 8 groups of 4, Crockford base32) and shows it once. The server stores only a SHA-256 hash of it as the
user id, never the key. The key is forgiving about typing (case, spaces, dashes, O/0, I/L/1). Entering it on another device
gives the same history. Lose the key and the online copy is unreachable; the games on the devices stay.

## What it stores

The key's hash and the finished games in the scorer's own history format (`fs-history`): date, game, player names, scores,
optional location and duration. `DELETE /account` removes everything.

## API

| Call | What it does |
|---|---|
| `GET /` | health check |
| `POST /auth/key` `{key, create?}` | checks the key and returns `{token}` (30-day signed session token). An unknown key is refused (404) unless `create` is true. |
| `POST /sync` `{since?, games?, deletes?}` | uploads changes, returns everything that changed on the server since `since` |
| `DELETE /account` | deletes the account and all its games |

All calls except the first two need `Authorization: Bearer <token>`. Only origins listed in `ALLOWED_ORIGINS` may call it from a browser.
Conflicts: the newer `savedAt` wins. Deleted games leave a marker for 90 days so the deletion reaches other devices.
Limits: 200 games per request, 5000 per user, 12 players per game, 512 KB per request, 1000 accounts (`MAX_USERS`).
Not included: rate limiting per IP. Cloudflare's rate-limit setting can be added to the deployed Worker.

## Run the tests (no Cloudflare account needed)

```bash
cd worker && npm install && npm test
```

The tests run the Worker in a local copy of Cloudflare's runtime with a real D1 database.
`npm run test:e2e` additionally drives the built page in Chromium against the Worker (needs Playwright).

## Deploy

See `SETUP-IN-PLAIN-ENGLISH.md` (click route in the Cloudflare dashboard). With the command line instead:
`npx wrangler login`, `npx wrangler d1 migrations apply forest-shuffle --remote`, `npx wrangler secret put SESSION_SECRET`
(any long random string), `npx wrangler deploy`. The address will be `https://forest-shuffle-calculators.<your-subdomain>.workers.dev`.
These are the standard commands but could not be run from the build environment.
