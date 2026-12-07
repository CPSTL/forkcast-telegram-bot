// SPDX-License-Identifier: AGPL-3.0-or-later
// Readiness polls, driven by the confirmed activation schedule in config.json.
//
// Forkcast's own data is not used for this on purpose: its upgrade dates are
// projections ("never an announced date", per its source), and newly announced
// testnet dates reach it days after the EF blog. A poll that tells the channel
// the wrong date is worse than no poll, so dates go in by hand, with a source.
//
// For each activation with a time set, the bot sends a poll at each
// "daysBefore" milestone. Sending a newer milestone's poll first closes the
// previous one and posts its results, and the last poll closes at the
// scheduled activation time.

const DAY_MS = 86_400_000;

const slug = (value) =>
  String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const activationKey = (activation) => `${slug(activation.fork)}:${slug(activation.network)}`;

/**
 * The milestone (in days) whose window `now` is in, 'closed' once the
 * activation time has passed, or null before the earliest milestone.
 */
export function currentMilestone(time, now, daysBefore) {
  if (now.getTime() >= time.getTime()) return 'closed';
  const ascending = [...daysBefore].sort((a, b) => a - b);
  for (const days of ascending) {
    if (now.getTime() >= time.getTime() - days * DAY_MS) return days;
  }
  return null;
}

/**
 * Works out what to do this run. Returns actions; the caller performs them
 * and updates state.polls only for the ones that succeed.
 *   { type: 'open',  key, activation, time, milestone, previous? }
 *   { type: 'close', key, entry, reason: 'activation' | 'removed' }
 */
export function planPolls(config, pollState, now) {
  const actions = [];
  const scheduled = new Set();

  for (const activation of config.activations ?? []) {
    if (!activation.time) continue;
    const key = activationKey(activation);
    const time = new Date(activation.time);
    scheduled.add(key);
    const entry = pollState[key];
    const daysBefore = activation.daysBefore ?? config.polls.defaultDaysBefore;
    const milestone = currentMilestone(time, now, daysBefore);

    if (milestone === 'closed') {
      if (entry?.open) actions.push({ type: 'close', key, entry, reason: 'activation' });
      continue;
    }
    if (milestone === null) continue;

    const alreadySent = entry?.milestone === milestone && entry?.time === time.toISOString();
    if (alreadySent) continue;

    actions.push({
      type: 'open',
      key,
      activation,
      time,
      milestone,
      previous: entry?.open ? entry : undefined,
    });
  }

  // A scheduled poll whose activation was deleted or had its time cleared
  // (postponed with no new date) gets closed rather than left open forever.
  // Polls opened by hand for an undated activation stay open until close-poll.
  for (const [key, entry] of Object.entries(pollState)) {
    if (entry.open && !entry.manual && !scheduled.has(key)) {
      actions.push({ type: 'close', key, entry, reason: 'removed' });
    }
  }
  return actions;
}
