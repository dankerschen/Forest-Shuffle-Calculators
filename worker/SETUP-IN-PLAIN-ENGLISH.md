# Setting up sync, in plain English

**What you are doing.** The scorer page lives on GitHub. To keep your game history on several devices, it needs a small
helper on the internet that remembers your games for you. Cloudflare runs that helper for free. You set it up once,
mostly with clicks in Cloudflare's website. No typing of commands is needed on this route.

There is no account and no e-mail address: the scorer makes you a long **recovery key**, and the key is how you get your
history onto another device.

I could not look at Cloudflare's website from my side, so button names below are from memory. If a name differs a
little, look for the closest one, or send me a screenshot.

## Step 1. Make a Cloudflare account (5 minutes)

1. Go to **dash.cloudflare.com/sign-up**.
2. Enter your e-mail and a password. Cloudflare sends you an e-mail; click the link in it.
3. When it asks what you want to do, choose the **free** plan. You should not need a credit card.

You will see the Cloudflare dashboard, a page with a menu on the left.

## Step 2. Make the database (2 minutes)

The database is the "notebook" where your games are kept.

1. In the left menu open **Storage & databases**, then **D1 SQL Database**.
2. Click **Create database**.
3. Name it `forest-shuffle` and click **Create**.
4. You are now on the database's page. Find the **Database ID**, a long code made of letters, numbers and dashes.
   (I already have yours.)

## Step 3. Create the two tables inside it (2 minutes)

Tables are the "pages" of the notebook. You paste in a ready-made text; it does the rest.

1. On the database page open the tab called **Console**.
2. Copy everything in the grey box below and paste it into the console's text field.
3. Click **Execute**. You should see a green success message. Under **Tables** you should now see `users` and `games`.

```sql
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL
);
CREATE TABLE games (
  user_id     TEXT    NOT NULL,
  game        TEXT    NOT NULL CHECK (game IN ('forest','moor','smoky')),
  id          TEXT    NOT NULL,
  saved_at    INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  data        TEXT    NOT NULL,
  PRIMARY KEY (user_id, game, id)
);
CREATE INDEX games_by_update ON games (user_id, updated_at);
```

If the console only accepts one statement at a time, paste and run the three blocks one after the other.

## Step 4. Tell me the address of your scorer page

I already have your database ID. I only need the **exact address your scorer page is published at**, for example
`https://dankerschen.github.io/Forest-Shuffle-Calculators/`. I use it so that only your page, and nobody else's, may talk
to the helper. Wait for my message that everything is ready before step 5, because step 5 reads those settings.

## Step 5. Let Cloudflare take the helper from GitHub (5 minutes)

1. In the left menu open **Workers & Pages** and click **Create**.
2. Choose **Import a repository** (it may be called **Connect to Git**).
3. Click to connect your GitHub account. GitHub asks whether Cloudflare may see your repositories.
   Allow it for the **Forest-Shuffle-Calculators** repository only.
4. Pick the repository **Forest-Shuffle-Calculators**.
5. Find the setting **Root directory** (maybe under "Advanced" or "Build settings") and type `worker`.
6. Leave everything else as it is and click **Save and Deploy**.

After a minute you should see "Success". The page shows your helper's address, like
`https://forest-shuffle-calculators.something.workers.dev`. **Send me that address.**

## Step 6. Optional: give the helper its own secret password (2 minutes)

You can skip this step. If no secret is set, the helper makes a random one itself and keeps it in its database, and sign-in works. (In practice a secret added in the dashboard was not picked up on the first try, so this is the safer default.)

The helper signs your logins with a secret password only it knows. It is not a password you will ever type.

1. Open your new Worker (`forest-shuffle-calculators`), then **Settings**, then **Variables and Secrets**.
2. Click **Add**. Type: **Secret**. Name: `SESSION_SECRET` (exactly like that, capitals and underscore).
3. Value: at least 40 random characters. The easiest way is your password manager's "generate password" with the
   longest setting. Do not use a word or sentence you could remember, and do not send this one to anyone, not even me.
4. Click **Deploy** (or **Save**).

## Step 7. I connect the page to the helper

With the address from step 5 I switch the sync section on in the scorer and tell you when it is ready.

## Step 8. Try it

When I tell you it is ready: open the scorer on your phone, tap **Check for update** on the first screen, open
**History**, and look for **Sync across devices**.

1. Tap **Create my sync key**. A long key appears, like `3PWS-6KKB-W2PJ-6K05-JMRZ-N2NV-S8CZ-TGDA`.
2. **Save it**: copy it into your password manager, save it as a file, or write it down. It is the only way onto another
   device. Nobody can recover it for you, not even me.
3. Tick "I have saved my key" and tap **Continue**.
4. On another device open the scorer, then **History**, tap **I already have a key**, type or paste the key and tap
   **Sign in**. Your games should appear.

Family and friends do the same, each with their own key. Two people never share a history unless they share a key.

## If something goes wrong

- Nothing you do here can break the scorer. Without the helper it works exactly as before.
- If you lose your key, the games on your devices are still there. Only the online copy is out of reach, and you can
  start again with a new key.
- Send me a screenshot of whatever Cloudflare shows, and I will tell you what to click.
- To remove everything later: delete the Worker and the database in Cloudflare. The scorer then simply hides the sync section.
