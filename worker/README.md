# Forest Shuffle sync backend (optional)

A small Cloudflare Worker with a D1 database. It lets signed-in people keep their game history on every device.
The scorer works fully without it: nothing here is needed to score a game, and the page never depends on it.

**Status:** backend, tests and the sign-in/sync section in the scorer are done. Not deployed yet. Live sessions
(Durable Objects) come after that. A click-by-click guide for the owner: `SETUP-IN-PLAIN-ENGLISH.md`.

## What it stores

Only Google's opaque user id and the finished games in the scorer's own history format (`fs-history`): date, game,
player names, scores, optional location and duration. No e-mail address, name or picture. "Delete my account"
(`DELETE /account`) removes everything.

## API

| Call | What it does |
|---|---|
| `GET /` | health check |
| `POST /auth/google` `{idToken}` | verifies a Google ID token, returns `{token}` (30-day signed session token) |
| `POST /sync` `{since?, games?, deletes?}` | uploads changes, returns everything that changed on the server since `since` |
| `DELETE /account` | deletes the account and all its games |

All calls except the first two need `Authorization: Bearer <token>`. Only origins listed in `ALLOWED_ORIGINS` may call it from a browser.
Conflicts: the newer `savedAt` wins. Deleted games leave a marker for 90 days so the deletion reaches other devices.
Limits: 200 games per request, 5000 per user, 12 players per game, 512 KB per request.

## Run the tests (no Cloudflare account needed)

```bash
cd worker && npm install && npm test
```

The tests run the Worker in a local copy of Cloudflare's runtime with a real D1 database and a fake Google key server.
`npm run test:e2e` additionally drives the built page in Chromium against the Worker (needs Playwright).

## Deploy (needs your Cloudflare account; not done yet)

1. `npx wrangler login`
2. `npx wrangler d1 create forest-shuffle`, then copy the printed `database_id` into `wrangler.toml`.
3. `npx wrangler d1 migrations apply forest-shuffle --remote`
4. `npx wrangler secret put SESSION_SECRET` and paste any long random string.
5. In `wrangler.toml` set `GOOGLE_CLIENT_ID` to the web client ID of your existing Google project. In Google Cloud
   Console add `https://dankerschen.github.io` as an authorised JavaScript origin of that client.
6. `npx wrangler deploy`. The address will be `https://forest-shuffle-sync.<your-subdomain>.workers.dev`.

These commands are the standard ones but I could not run them from the build environment.
