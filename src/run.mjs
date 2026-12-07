// SPDX-License-Identifier: AGPL-3.0-or-later
import { parseFeed, selectNewItems, isAllowedLink, callArtifactPath } from './feed.mjs';
import { buildMessages, formatResults, pollQuestion, formatCountdown, callName } from './format.mjs';
import { activationKey, currentMilestone, planPolls } from './polls.mjs';

const MAX_SEEN = 5000;

export const DEFAULT_LINK_HOSTS = ['forkcast.org'];

const INCLUDE_KEYS = { calls: 'call', eipStageChanges: 'eip', networkActivations: 'activation' };

function includeMap(config) {
  const include = { call: true, eip: true, activation: true };
  for (const [configKey, kind] of Object.entries(INCLUDE_KEYS)) {
    if (config.include?.[configKey] === false) include[kind] = false;
  }
  return include;
}

/**
 * The scheduled job: post new feed items, then open or close readiness polls.
 * Mutates `state` as it goes, so whatever succeeded is recorded even if a
 * later step fails. Returns the problems it hit; the caller exits non-zero
 * on any, after saving state.
 */
export async function runScheduled({ config, state, now, fetchText, telegram, log, preview = 0 }) {
  const problems = [];

  try {
    problems.push(...(await postFeed({ config, state, now, fetchText, telegram, log, preview })));
  } catch (error) {
    problems.push(`feed: ${error.message}`);
    log(`Feed step failed: ${error.message}`);
  }

  for (const action of planPolls(config, (state.polls ??= {}), now)) {
    try {
      if (action.type === 'open') await openScheduledPoll({ config, state, now, telegram, action, log });
      else await closePoll({ state, telegram, key: action.key, reason: action.reason, log });
    } catch (error) {
      problems.push(`poll ${action.key}: ${error.message}`);
      log(`Poll step for ${action.key} failed: ${error.message}`);
    }
  }

  return { problems };
}

/** Posts new feed items. Returns problems worth failing the run over (it still posts what it can). */
async function postFeed({ config, state, now, fetchText, telegram, log, preview }) {
  const items = parseFeed(await fetchText(config.feedUrl));
  if (!items.length) throw new Error('the feed has no items, which Forkcast never publishes; check feedUrl');
  const allowedLinkHosts = config.allowedLinkHosts ?? DEFAULT_LINK_HOSTS;

  if (preview > 0) {
    const newest = [...items]
      .filter((item) => isAllowedLink(item.link, allowedLinkHosts))
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      .slice(0, preview);
    log(`Preview: formatting the ${newest.length} newest feed items as if they were new.`);
    for (const message of buildMessages(newest.reverse())) await telegram.sendMessage(message.text, message);
    return [];
  }

  const seen = new Set(state.seenGuids ?? []);
  const save = () => {
    state.seenGuids = [...seen].slice(-MAX_SEEN);
  };

  if (!state.feedSeededAt) {
    items.forEach((item) => seen.add(item.guid));
    state.feedSeededAt = now.toISOString();
    save();
    log(`First run: recorded ${items.length} existing feed items without posting. New items post from the next run.`);
    return [];
  }

  const { fresh, skipped, untrusted } = selectNewItems(items, seen, {
    now,
    maxItemAgeDays: config.maxItemAgeDays ?? 10,
    include: includeMap(config),
    callSeriesFilter: config.callSeries,
    allowedLinkHosts,
  });
  [...skipped, ...untrusted].forEach((item) => seen.add(item.guid));
  save();
  if (skipped.length) log(`Marked ${skipped.length} item(s) seen without posting (filtered out or too old).`);

  // Reported once (they're now marked seen), so the run goes red and someone looks.
  const problems = untrusted.map(
    (item) => `feed: did not post "${item.title}" because its link (${item.link}) is outside ${allowedLinkHosts.join(', ')}`,
  );
  problems.forEach((problem) => log(problem));

  const ready = await waitForCallReview({ fresh, config, state, now, fetchText, log });
  const messages = buildMessages(ready);
  for (const message of messages) {
    await telegram.sendMessage(message.text, message);
    message.guids.forEach((guid) => seen.add(guid));
    save();
  }
  log(ready.length ? `Posted ${ready.length} new item(s) in ${messages.length} message(s).` : 'No new feed items to post.');
  return problems;
}

const ARTIFACTS_URL = 'https://forkcast.org/artifacts';

/**
 * Forkcast publishes a call's page automatically, then a review round polishes
 * the transcript, fact-checks the summary and adds notes, usually within an
 * hour. notes.json only exists once that round is done, so a call waits until
 * it does, rather than pointing readers at an unchecked summary. A call still
 * without notes after callReviewMaxWaitHours posts anyway, so one odd call
 * can't block the channel. Held calls aren't marked seen, so every run checks
 * them again; state.callsAwaitingReview remembers when each started waiting.
 */
async function waitForCallReview({ fresh, config, state, now, fetchText, log }) {
  if (config.waitForCallReview === false) {
    delete state.callsAwaitingReview;
    return fresh;
  }
  const maxWaitHours = config.callReviewMaxWaitHours ?? 24;
  const waitingSince = state.callsAwaitingReview ?? {};
  const ready = [];
  const stillWaiting = {};

  for (const item of fresh) {
    if (item.kind !== 'call') {
      ready.push(item);
      continue;
    }
    const path = callArtifactPath(item);
    if (path && (await hasReviewNotes(`${ARTIFACTS_URL}/${path}/notes.json`, fetchText))) {
      ready.push(item);
      continue;
    }
    const since = waitingSince[item.guid] ?? now.toISOString();
    if (now.getTime() - new Date(since).getTime() >= maxWaitHours * 3_600_000) {
      log(`Posting ${callName(item)} without Forkcast's review signal: still no notes.json after ${maxWaitHours} hours.`);
      ready.push(item);
    } else {
      stillWaiting[item.guid] = since;
    }
  }

  const held = Object.keys(stillWaiting);
  if (held.length) {
    state.callsAwaitingReview = stillWaiting;
    log(`Holding ${held.length} call(s) until Forkcast finishes reviewing them: ${held.join(', ')}`);
  } else {
    delete state.callsAwaitingReview;
  }
  return ready;
}

/** True once the review notes exist and are real JSON (a placeholder page would not parse). */
async function hasReviewNotes(url, fetchText) {
  try {
    JSON.parse(await fetchText(url));
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops a poll. Returns { poll } (poll is null in a dry run), or { gone: true }
 * when it was deleted in the channel or already closed. Other errors (network,
 * bad token) throw, so the poll stays tracked and the next run retries.
 */
async function stopPoll(telegram, messageId) {
  try {
    return { poll: await telegram.stopPoll(messageId) };
  } catch (error) {
    if (/not found|already been closed|can't be stopped/i.test(error.description ?? '')) {
      return { gone: true, reason: error.description };
    }
    throw error;
  }
}

/** Stops a tracked poll and posts its results. */
export async function closePoll({ state, telegram, key, reason, log }) {
  const entry = state.polls?.[key];
  if (!entry?.open) {
    log(`No open poll for ${key}.`);
    return false;
  }
  const stopped = await stopPoll(telegram, entry.messageId);
  if (stopped.gone) {
    entry.open = false;
    log(`Poll for ${key} was already gone (${stopped.reason}); marked closed.`);
    return false;
  }
  const notes = {
    activation: 'Poll closed at the scheduled activation time.',
    removed: 'Poll closed: this activation was taken off the schedule.',
    manual: 'Poll closed.',
  };
  await telegram.sendMessage(
    formatResults(`Final readiness check: ${entry.fork} on ${entry.network}`, stopped.poll, notes[reason] ?? notes.manual),
  );
  entry.open = false;
  const poll = stopped.poll;
  if (poll) entry.results = poll.options.map((o) => ({ text: o.text, votes: o.voter_count }));
  log(`Closed poll for ${key}.`);
  return true;
}

async function sendReadinessPoll({ config, state, now, telegram, activation, time, milestone, previous, manual, log }) {
  const key = activationKey(activation);
  if (previous) {
    // Close the last milestone's poll and share where readiness stood.
    const stopped = await stopPoll(telegram, previous.messageId);
    if (!stopped.gone) {
      const sentAt =
        previous.time && previous.openedAt
          ? ` ${formatCountdown(new Date(previous.time) - new Date(previous.openedAt))} out`
          : '';
      await telegram.sendMessage(
        formatResults(
          `Readiness so far: ${previous.fork} on ${previous.network}`,
          stopped.poll,
          `From the poll sent${sentAt}. A fresh poll follows.`,
        ),
      );
    }
  }
  const question = pollQuestion(config.polls, { fork: activation.fork, network: activation.network, time, now });
  const sent = await telegram.sendPoll(question, config.polls.options);
  state.polls[key] = {
    fork: activation.fork,
    network: activation.network,
    time: time ? time.toISOString() : null,
    milestone,
    messageId: sent.message_id,
    open: true,
    openedAt: now.toISOString(),
    ...(manual ? { manual: true } : {}),
  };
  log(`Sent readiness poll for ${key}${milestone ? ` (${milestone}-day milestone)` : ''}.`);
}

async function openScheduledPoll({ config, state, now, telegram, action, log }) {
  await sendReadinessPoll({
    config,
    state,
    now,
    telegram,
    activation: action.activation,
    time: action.time,
    milestone: action.milestone,
    previous: action.previous,
    log,
  });
}

/** `poll --fork X --network Y`: send a readiness poll now, outside the schedule. */
export async function openManualPoll({ config, state, now, telegram, activation, log }) {
  state.polls ??= {};
  const key = activationKey(activation);
  const time = activation.time ? new Date(activation.time) : null;
  if (time && now >= time) throw new Error(`${activation.fork} on ${activation.network} is past its activation time`);
  const milestone = time
    ? currentMilestone(time, now, activation.daysBefore ?? config.polls.defaultDaysBefore)
    : null;
  const existing = state.polls[key];
  await sendReadinessPoll({
    config,
    state,
    now,
    telegram,
    activation,
    time,
    milestone,
    previous: existing?.open ? existing : undefined,
    manual: !time,
    log,
  });
}
