# Forkcast Telegram bot

Posts Ethereum protocol updates from [Forkcast](https://forkcast.org) to a Telegram channel, and asks the channel whether they're ready before each hardfork activation.

It runs as a GitHub Action every hour, has no dependencies beyond Node, and costs nothing to host.

## What it does

**Pushes updates.** Each hour it reads Forkcast's own RSS feed (`https://forkcast.org/feed.xml`) and posts anything new:

- **Calls published:** a call's page went live on Forkcast with its recording and notes (ACD calls and breakouts)
- **EIP stage changes:** e.g. "EIP-8198 (Quick Slots) is now Declined for Hegotá"
- **Network activations:** e.g. "Glamsterdam Live on Sepolia Testnet", once it has happened

One new item posts on its own, several at once post as a single digest, and activations always get their own post. Every item posts exactly once.

The bot posts links, never Forkcast's AI-generated call summaries. Forkcast keeps those out of its feed on purpose because summaries get a QA pass after publishing, and a Telegram post can't be un-sent from people's notifications. Readers get the summary by tapping through.

**Runs readiness polls.** For each activation listed in `config.json` with a confirmed time, it sends an anonymous poll at set milestones (by default 14 and 3 days before mainnet, 7 and 1 day before testnets):

> Glamsterdam activates on Hoodi in 7 days (Dec 15, 19:12 UTC). Are you ready?

When the next milestone's poll goes out, the previous one closes and its results post first ("Readiness so far: 75% ready"), and the last poll closes at the activation time with a final tally.

Poll dates come from `config.json` and not from Forkcast, on purpose: Forkcast's upgrade dates are projections (its own code describes them as "never an announced date") and newly announced dates reach it a few days after the EF blog. A poll with the wrong date in a public channel is worse than no poll, so you enter dates by hand with their source.

**Lets you post by hand.** From the GitHub Actions page you can post an announcement, send a readiness poll on demand, send any custom poll, or close a poll early.

## Setup (about 15 minutes)

### 1. Create the channel and bot

1. In Telegram, tap the pencil / new message icon, then **New Channel**.
2. Name it, tap **Next**, choose **Public**, set a link like `t.me/forkcast_updates`, tap **Next** and skip adding members.
3. Open a chat with **@BotFather**, send `/newbot`.
4. Send a display name (e.g. `Forkcast Updates`), then a username ending in `bot` (e.g. `forkcast_updates_bot`).
5. Copy the token BotFather replies with (looks like `123456789:AA...`). Treat it like a password.
6. Open your channel, tap its name to open channel info, then **Edit** (pencil icon, or **Manage Channel** on desktop).
7. Tap **Administrators**, then **Add Admin**, search for your bot's username and select it.
8. Make sure **Post Messages** is on, then tap **Done** / **Save**.

Your chat ID is the channel's public handle with an `@`, e.g. `@forkcast_updates`.

<details>
<summary>Private channel instead?</summary>

Private channels need the numeric ID. After step 8, post any message in the channel, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser (with your token in place of `<TOKEN>`). Find `"chat":{"id":-100...` and use that number, minus sign included.
</details>

### 2. Put the bot on GitHub

1. Go to [github.com/new](https://github.com/new), name the repo (e.g. `forkcast-telegram-bot`), pick Public or Private, click **Create repository**.
2. In a terminal, from this folder:

   ```sh
   git init -b main
   git add .
   git commit -m "Forkcast Telegram bot"
   git remote add origin https://github.com/<you>/forkcast-telegram-bot.git
   git push -u origin main
   ```

   Uploading through the browser works too, but macOS hides the `.github` folder, so check that `.github/workflows/forkcast-bot.yml` made it into the repo afterwards.

3. In the repo, click **Settings**, then **Secrets and variables**, then **Actions**.
4. Click **New repository secret**, name it `TELEGRAM_BOT_TOKEN`, paste the BotFather token, click **Add secret**.
5. Click **New repository secret** again, name it `TELEGRAM_CHAT_ID`, enter `@yourchannel` (or the numeric ID), click **Add secret**.

### 3. Test, preview, go live

1. Click the **Actions** tab, then **Forkcast Telegram bot** in the left sidebar.
2. Click **Run workflow** (right side), set **command** to `announce`, type a test message in **text**, click the green **Run workflow**. The message should appear in your channel within a minute.
3. Click **Run workflow** again, leave **command** on `run`, tick **Dry run**, set **preview** to `5`, click **Run workflow**.
4. Open that run, click the **bot** job, expand **Run bot**. You'll see the five newest Forkcast items formatted as they'd post if they arrived together. Check one link opens the right page.
5. Click **Run workflow** once more with **command** `run` and **Dry run** unticked. This first live run records everything already in the feed without posting it (so the channel doesn't get months of backlog), and commits a `state.json` file to the repo.

From here it runs every hour on its own. The first scheduled poll is Glamsterdam on Hoodi, 7 days out, on **Dec 8 around 19:15 UTC**.

## Day to day

### Add or change an activation date

When a date is announced (usually on [blog.ethereum.org](https://blog.ethereum.org)):

1. In the repo, click `config.json`, then the pencil icon.
2. Under `activations`, set `time` (UTC, with the `Z`) and `source`, e.g.

   ```json
   {
     "fork": "Glamsterdam",
     "network": "Mainnet",
     "time": "2027-01-27T12:00:00Z",
     "source": "https://blog.ethereum.org/..."
   }
   ```

3. Click **Commit changes**.

If a date moves, edit `time` and the bot sends a poll with the corrected date at the next milestone. If a fork is postponed with no new date, set `time` back to `null` and the open poll closes with its results.

For the next fork, add a new entry, e.g. `{ "fork": "Hegotá", "network": "Mainnet", "time": null, "source": "" }`.

### Post something by hand

**Actions** tab, then **Forkcast Telegram bot**, then **Run workflow**, and set:

| To do this | command | Fill in |
| --- | --- | --- |
| Post an announcement | `announce` | **text** |
| Send a readiness poll now | `poll` | **fork** and **network** as written in `config.json` |
| Send any poll | `poll` | **question**, and **options** separated by `\|` (e.g. `Yes\|No\|Not sure`) |
| Close a readiness poll early | `close-poll` | **fork** and **network** |

Announcements go out as plain text, links become clickable automatically. Tick **Dry run** first if you want to see it before it sends.

A readiness poll sent by hand for an activation with no date yet stays open until you close it.

## Settings in `config.json`

| Setting | What it does |
| --- | --- |
| `include` | Turn off a whole type: `calls`, `eipStageChanges`, `networkActivations` |
| `callSeries` | Only post these call series, e.g. `["acdc", "acde", "acdt"]` for just AllCoreDevs. Empty means all |
| `maxItemAgeDays` | Items older than this are never posted (stops backfilled old calls from posting) |
| `polls.defaultDaysBefore` | Poll milestones for activations that don't set their own `daysBefore` |
| `polls.question` | Poll wording. `{fork}`, `{network}`, `{countdown}`, `{when}` get filled in |
| `polls.options` | Poll answers, 2 to 10, each up to 100 characters |

Series names match Forkcast's call URLs: `acdc`, `acde`, `acdt`, `epbs`, `focil`, `bal`, `rpc`, `zkevm` and so on (see [forkcast.org/api/calls.json](https://forkcast.org/api/calls.json)).

## Good to know

- **Timing:** GitHub's hourly schedule can run late when GitHub is busy, so a poll can go out, or close, up to roughly an hour after its exact milestone.
- **Polls are anonymous** because Telegram only allows anonymous polls in channels. You see totals, not who voted.
- **If something fails** (Forkcast down, Telegram error), the run turns red and GitHub emails you. Anything that already posted is saved, so nothing double-posts on the retry.
- **If GitHub pauses the schedule** after a long quiet stretch, the Actions tab shows a banner with a button to re-enable it.
- **If the Save state step fails with a 403**, go to **Settings**, then **Actions**, then **General**, set **Workflow permissions** to **Read and write permissions**, and click **Save**. Some organizations block this, in which case run it from a personal account.

## Running locally

```sh
node --test                                          # run the tests
node src/cli.mjs run --dry-run --preview 5           # preview against the live feed
TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=@yourchannel node src/cli.mjs run
BOT_NOW=2026-12-08T19:20:00Z node src/cli.mjs run --dry-run   # see what would happen at a given time
```

Requires Node 20 or later.
