# Setting up your own copy

About 15 minutes, most of it in Telegram and GitHub's settings. You need Git, a terminal and a GitHub account. Node 20 or later is only needed to run things locally.

## 1. Create the channel and bot

1. In Telegram, tap the pencil / new message icon, then **New Channel**.
2. Name it, tap **Next**, choose **Public**, set a link like `t.me/forkcast_updates`, tap **Next** and skip adding members.
3. Open a chat with **@BotFather** (the one with the blue check mark) and send `/newbot`.
4. Send a display name (e.g. `Forkcast Updates`), then a username ending in `bot` (e.g. `forkcast_updates_bot`).
5. Copy the token BotFather replies with (looks like `123456789:AA...`). Treat it like a password.
6. Open your channel, tap its name to open channel info, then **Edit** (pencil icon, or **Manage Channel** on desktop).
7. Tap **Administrators**, then **Add Admin**, search for your bot's username and select it.
8. Turn on **Post Messages** and turn everything else off, so a leaked token can't take over the channel. Tap **Done** / **Save**.

Your chat ID is the channel's public handle with an `@`, e.g. `@forkcast_updates`.

<details>
<summary>Private channel instead?</summary>

Private channels need the numeric ID. After step 8, post any message in the channel, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser (with your token in place of `<TOKEN>`). Find `"chat":{"id":-100...` and use that number, minus sign included.
</details>

## 2. Put the bot on GitHub

1. Go to [github.com/new](https://github.com/new), name the repo (e.g. `forkcast-telegram-bot`), choose **Public**, and click **Create repository**. On free accounts GitHub doesn't run scheduled workflows in private repositories. Nothing secret lives in the repo: the token is a GitHub secret.
2. In a terminal, from this folder:

   ```sh
   git init -b main
   git add .
   git commit -m "Forkcast Telegram bot"
   git remote add origin https://github.com/<you>/forkcast-telegram-bot.git
   git push -u origin main
   ```

   GitHub doesn't accept account passwords for `git push`. Sign in with `gh auth login -s workflow`, or use a fine-grained token with **Contents** and **Workflows** set to Read and write. The workflow permission matters because the repo contains a workflow file.

3. In the repo, click **Settings**, then **Secrets and variables**, then **Actions**.
4. Click **New repository secret**, name it `TELEGRAM_BOT_TOKEN`, paste the BotFather token, click **Add secret**.
5. Click **New repository secret** again, name it `TELEGRAM_CHAT_ID`, enter `@yourchannel` (or the numeric ID), click **Add secret**.
6. Still in **Settings**, open **Actions**, then **General**, set **Workflow permissions** to **Read and write permissions**, and click **Save**. The bot saves its memory, `state.json`, back to the repo.

## 3. Test, preview, go live

1. Click the **Actions** tab, then **Forkcast Telegram bot** in the left sidebar.
2. Click **Run workflow**, set **What to do** to `announce`, type a test message in **announce: the message to post**, and click the green **Run workflow**. The message should appear in your channel within a minute or two.
3. Click **Run workflow** again, leave **What to do** on `run`, tick **Dry run**, set the preview field to `5`, and click **Run workflow**.
4. Open that run, click the **bot** job, expand **Run bot**. You'll see the five newest Forkcast items formatted as they'd post if they arrived together. Check one link opens the right page.
5. Click **Run workflow** once more with `run` and **Dry run** unticked. This first live run records everything already in the feed without posting it (so the channel doesn't get months of backlog), and commits `state.json` to the repo.
6. Optional: test the poll cycle. Run `poll` with a fork and network from `config.json`, vote, then run `close-poll` with the same fork and network. A results message should follow. Delete the test posts afterwards.

From here it runs on its own. Within a few hours, runs labelled **Scheduled** should appear in the Actions tab.

## Troubleshooting

| What you see in the **Run bot** log | Fix |
| --- | --- |
| `Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID` | Add both secrets, named exactly like that |
| `failed: Unauthorized` | The token is wrong or was revoked: paste it again |
| `failed: Bad Request: chat not found` | `TELEGRAM_CHAT_ID` must be `@` plus exactly what follows `t.me/` |
| `bot is not a member` or `need administrator rights` | Make the bot a channel admin with **Post Messages** on |
| **Save state** fails with `403` | Set **Workflow permissions** to **Read and write** (step 2.6) |
| `config.json problems:` | Each line names the problem, e.g. a time missing its `Z` |
| No **Scheduled** runs after several hours | Make sure the repo is public. GitHub can take a while to start a new schedule |
