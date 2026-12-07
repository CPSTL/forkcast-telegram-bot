# Forkcast Telegram bot

A small bot that turns [Forkcast](https://forkcast.org) into a Telegram channel. It posts new protocol calls, EIP stage changes and network activations as Forkcast publishes them, and asks the channel whether they're ready before each hardfork. It runs the **Ethereum Upgrade News** channel.

No server and no dependencies: it's about 800 lines of plain Node, run by GitHub Actions on a schedule, free in a public repository.

## What it posts

A call's page goes live on Forkcast:

> **AllCoreDevs - Consensus #192**
> Recording and call notes are up on Forkcast.
> [Open the call page](https://forkcast.org/calls/acdc/192/)

Several updates land together, so they go out as one digest:

> **New on Forkcast**
>
> **EIP stage changes**
> • [EIP-8198 (Quick Slots) is now Declined for Hegotá](https://forkcast.org/eips/8198/)
>
> **Calls published**
> • [AllCoreDevs - Testing #105](https://forkcast.org/calls/acdt/105/)

A fork is a week away (an anonymous Telegram poll):

> Glamsterdam activates on Hoodi in 7 days (Dec 15, 19:12 UTC). Are you ready?
> ◯ Ready: clients upgraded / app tested · ◯ Working on it · ◯ Haven't started · ◯ Doesn't affect me · ◯ Just here for the results

When the next poll for that fork goes out, the previous one closes and its results post first. The last one closes at the activation time with a final tally. Network activations ("Glamsterdam Live on Sepolia Testnet") also get their own post once Forkcast records them.

## How it works

```mermaid
flowchart LR
  F["forkcast.org/feed.xml<br/>calls, EIP stage changes, activations"] --> B
  C["config.json<br/>poll dates, settings"] --> B
  S[("state.json<br/>what's posted, open polls")] <--> B
  M["Maintainer<br/>Run workflow: announce, poll"] --> B
  B["Bot run<br/>GitHub Actions"] --> T["Telegram channel"]
```

Each run:

1. Reads Forkcast's RSS feed and compares it with `state.json`. Anything new is posted once, and recorded so it never posts again. Calls wait until Forkcast has finished reviewing them (see below).
2. Checks the poll schedule in `config.json`, sending or closing polls whose time has come.
3. Commits `state.json` back to the repo if anything changed.

The same workflow has a **Run workflow** form on GitHub for posting by hand: an announcement, a readiness poll, any custom poll, or closing a poll early.

## Design choices

- **The feed, not the website.** Forkcast publishes `feed.xml` with stable IDs for every item, so the bot never scrapes pages and never double-posts.
- **Calls wait for Forkcast's review.** A call's page publishes automatically, then a review round polishes the transcript, fact-checks the summary and adds notes, usually within an hour. That round writes `notes.json`, so the bot holds each call until `forkcast.org/artifacts/<series>/<date>_<number>/notes.json` exists, posting anyway after `callReviewMaxWaitHours` so one odd call can't block the channel. If Forkcast starts adding calls to the feed only after review, this check simply passes straight away.
- **Links, never summaries.** Forkcast keeps its AI-generated call summaries out of the feed because they get a QA pass after publishing. A Telegram post can't be un-sent from people's notifications, so the bot follows the same rule and links to the call page instead.
- **Poll dates are entered by hand.** Forkcast's upgrade dates are projections ("never an announced date", in its own code), and newly announced dates reach it days after the EF blog. Each activation in `config.json` carries the `source` it came from.
- **Only forkcast.org links.** An item linking anywhere else (a tampered feed, a phishing link) is held back and the run fails, so a person looks.
- **No backlog on day one.** The first run records the whole feed without posting, and items older than `maxItemAgeDays` are never posted, so backfilled old calls stay quiet.
- **State lives in git.** `state.json` is small and readable, and every change to it is a commit, which doubles as a log of what the bot did.

## Code

| Path | What's in it |
| --- | --- |
| `src/cli.mjs` | Entry point: commands, settings validation, loading and saving `state.json` |
| `src/run.mjs` | One scheduled run: post new feed items (holding calls until reviewed), then send or close polls |
| `src/feed.mjs` | Reads the RSS feed and picks which items are new, allowed and recent |
| `src/polls.mjs` | Works out which poll is due for each activation |
| `src/format.mjs` | Message, digest, poll and results text |
| `src/telegram.mjs` | Minimal Telegram Bot API client, with a dry-run mode |
| `config.json` | Settings and the poll schedule (edited by hand) |
| `state.json` | The bot's memory (written by the bot, don't edit) |
| `.github/workflows/forkcast-bot.yml` | The schedule, the Run workflow form, and the step that saves state |
| `test/` | Tests for all of the above, using a sample feed |

## Running it

### Add or change an activation date

When a date is announced (usually on [blog.ethereum.org](https://blog.ethereum.org)), edit `config.json` on GitHub (pencil icon, then **Commit changes** twice):

```json
{
  "fork": "Glamsterdam",
  "network": "Mainnet",
  "time": "2027-01-27T12:00:00Z",
  "source": "https://blog.ethereum.org/..."
}
```

Times are UTC and end in `Z`. If a date moves, edit `time`, and the bot sends a poll with the corrected date at the next milestone. If a fork is postponed with no new date, set `time` to `null` and the open poll closes with its results.

### Post by hand

**Actions** tab, **Forkcast Telegram bot**, **Run workflow**:

| To do this | What to do | Fill in |
| --- | --- | --- |
| Post an announcement | `announce` | the message (one line, sent as plain text) |
| Send a readiness poll now | `poll` | fork and network as written in `config.json` |
| Send any poll | `poll` | a custom question, and answers separated by `\|` |
| Close a readiness poll early | `close-poll` | fork and network |

Tick **Dry run** to see the result in the run's log without sending anything. For longer posts or images, post from the Telegram app.

### Settings in `config.json`

| Setting | What it does |
| --- | --- |
| `feedUrl` | The feed to read |
| `allowedLinkHosts` | Sites the bot may link to |
| `waitForCallReview` | Hold each call until Forkcast's review notes exist (`true` by default) |
| `callReviewMaxWaitHours` | Post a held call anyway after this many hours (24 by default) |
| `include` | Turn off a whole type: `calls`, `eipStageChanges`, `networkActivations` |
| `callSeries` | Only post these call series, e.g. `["acdc", "acde", "acdt"]`. Empty means all |
| `maxItemAgeDays` | Items older than this are never posted |
| `polls.defaultDaysBefore` | Poll milestones in days, for activations that don't set their own `daysBefore` |
| `polls.question` | Poll wording. `{fork}`, `{network}`, `{countdown}`, `{when}` get filled in |
| `polls.options` | Poll answers, 2 to 10, each up to 100 characters |
| `activations` | The poll schedule: fork, network, `time` (or `null`), `source`, optional `daysBefore` |

Call series names match Forkcast's call URLs (`acdc`, `acde`, `acdt`, `epbs`, `focil` and so on, see [forkcast.org/api/calls.json](https://forkcast.org/api/calls.json)).

## Known limitations

- **Timing.** The workflow asks to run every 15 minutes, but GitHub treats schedules as best effort and skips many runs, especially on new repositories. At first it ran about three times a day, so posts and polls can land hours late. Poll wording stays correct because it's worked out at send time.
- **Only what's in the feed.** Forkcast's hand-written pieces, the homepage's Whether Report and the PQAI decisions page, aren't in `feed.xml`, so the bot can't post them.
- **Activation posts depend on Forkcast's data.** A "Live on Hoodi" post only appears once Forkcast records that activation.
- **Anonymous polls.** Telegram only allows anonymous polls in channels, so results are totals, not who voted.

Planned work is in [BACKLOG.md](BACKLOG.md).

## Handing over

Three things move: the channel, the bot and the repository.

- **Channel.** The current owner adds the new owner as an admin: channel info, **Edit**, **Administrators**, **Add Admin**. Turning on **Add New Admins** for them reveals **Transfer Channel Ownership**. Telegram only allows it once the current owner has had Two-Step Verification on for more than 7 days and has been logged in on that device for more than 24 hours, so turn it on well ahead.
- **Bot.** Either transfer it (@BotFather, `/mybots`, the bot, **Transfer Ownership**, with the same Two-Step Verification rule), or the new owner creates their own bot, makes it a channel admin with only **Post Messages**, replaces `TELEGRAM_BOT_TOKEN`, and removes the old bot from the channel. A fresh bot is cleaner: the old token then posts nowhere.
- **Repository.** **Settings**, **General**, **Transfer ownership**, to a person or an organization. Afterwards, check both secrets and the **Read and write** workflow permission exist in the new home, and re-add them if not.

`state.json` must travel with the code. Without it nothing reposts (the first run records the feed silently), but any open poll is never closed or reported.

**Running it from Forkcast instead.** The timing problem disappears if Forkcast triggers the bot itself, for example a job that runs `node src/cli.mjs run` after each production deploy (a `deployment_status` event or a deploy hook), so new items post as soon as they're live. Polls still need a schedule, since they fire on dates rather than deploys, and `state.json` needs somewhere to persist, such as its own branch.

## Setting up your own copy

Step by step, including Telegram and GitHub settings: [SETUP.md](SETUP.md).

## Development

```sh
node --test                                          # run the tests
node src/cli.mjs run --dry-run --preview 5           # format the 5 newest live feed items, send nothing
BOT_NOW=2026-12-08T19:30:00Z node src/cli.mjs run --dry-run   # what a run would do at a given time
TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=@yourchannel node src/cli.mjs run
```

Requires Node 20 or later. No `npm install` needed.

## License

Free software under the [GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later), the same license as Forkcast. You can use, study, change and share it, and anyone who runs a modified version for others, including as a network service, must share their source under the same terms.
