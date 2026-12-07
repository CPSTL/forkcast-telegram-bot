# Backlog

Phase 1 is a simple channel, Ethereum Upgrade News: Forkcast updates plus readiness polls. It went live on December 2, 2026. Everything below builds on it.

## Now: running phase 1

- [x] Setup, dry-run preview, go live
- [x] Poll test: send, close, results post
- [x] Make the repo public so GitHub runs the schedule, and ask every 15 minutes
- [x] Hold call posts until Forkcast's review round finishes (`notes.json`), per Forkcast's maintainer
- [ ] Watch whether scheduled runs become regular (about three a day on the hourly schedule)
- [ ] First readiness poll, Glamsterdam on Hoodi, 7 days out (Dec 8), then the 1-day poll (Dec 14) and the close at activation (Dec 15, 19:12 UTC)
- [ ] Add the Glamsterdam mainnet time and source to `config.json` once it's announced on blog.ethereum.org
- [ ] Add Hegotá to `activations` once its dates firm up
- [ ] After a few weeks of posts, decide whether to limit calls to AllCoreDevs (`"callSeries": ["acdc", "acde", "acdt"]`)
- [ ] Agree with Forkcast's maintainer who runs the channel long term

## Next: more of Forkcast in the channel

Forkcast publishes two hand-curated pieces that only live on its pages, so the bot can't see them:

1. **The Whether Report** (homepage brief, `src/data/whether-report.ts`): a human-written read on where each fork stands, with actions like "Check your contracts" and "Report a break".
2. **PQAI decisions** (`/pqai/`, `src/data/pqai.ts`): post-quantum decisions moving from open to decided, each tied to the call that settled it.

Best route: ask Forkcast to add both to `feed.xml`, so the bot posts them with no code changes. Fallback: have the bot read those files directly, which breaks whenever Forkcast restructures them.

## Next: call reminders

Post a heads-up before each call, e.g. "ACDE #251 starts tomorrow at 14:00 UTC", with links to the agenda and the stream.

- **Source:** the open issues in [ethereum/pm](https://github.com/ethereum/pm/issues), one per call with its start time and agenda. Forkcast's own upcoming-calls list reads the same issues (`src/domain/calls/upcomingCalls.ts`), and the stream link is in the issue comments. Inside GitHub Actions the built-in token covers the API rate limit.
- **What to post:** title, start time in UTC, and links to the agenda issue and the stream. Link to the agenda rather than copying it, since agendas change up to the last minute.
- **Which calls:** AllCoreDevs (`acde`, `acdc`, `acdt`) by default, with breakouts switchable in `config.json`, like `callSeries`.
- **Timing:** GitHub's schedule can run hours late, so "1 hour before" reminders aren't reliable yet. Start with one reminder the day before (anything from 6 to 30 hours out), and skip any call that has already started. Closer reminders need timely posting (below).
- **Safety:** extend `allowedLinkHosts` only as far as needed (`github.com/ethereum/pm` and YouTube), and keep agenda text out of posts.
- **State:** record each reminded issue in `state.json` so a call is announced once, even if its issue is edited.

## Next: timely posting

GitHub runs schedules best effort, so posts can land hours late. Fix by triggering `run` when Forkcast deploys (see Handing over in the README), keeping a slower schedule only for polls. That needs either Forkcast's cooperation or proper hosting.

## Next: app-impact alerts

The aim is to stop app developers learning about breaking EIPs at the last minute, as happened with EIP-8037 and EIP-8038 ([context](https://blog.ethereum.org/2026/11/06/glamsterdam-8037-8038)). The channel already pushes fork progress to people who don't follow ACD, so these add a call to action aimed at app developers.

1. **"Check your contracts" alerts.** When an execution-layer EIP moves to Considered or Scheduled, post it on its own, addressed to app developers, instead of as a line in the digest. Get the EIP's layer from `https://forkcast.org/api/eips/{id}.json`. Considered matters most, because that's when there's still time to change the spec.
2. **Curated notes per EIP.** A list in `config.json` that attaches a checking resource and a contact to an EIP, added to every post about it. First entries: EIP-8037 and EIP-8038, pointing to `github.com/ethereum/glamsterdam-gas-invariants` and `glamsterdam@ethereum.org`. Next candidate: EIP-8151, the ecrecover restriction proposed for Hegotá, which would stop contracts that check signatures with plain `ecrecover` from accepting signatures by accounts that have migrated to post-quantum wallet code.

Forkcast's per-EIP "impact on app developers" notes aren't a substitute for a specific check: for 8037 and 8038 they mention higher deployment costs and gas estimates but not the broken invariants, so curated notes should carry the call to action.
