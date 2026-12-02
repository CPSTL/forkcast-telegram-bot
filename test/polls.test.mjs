import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activationKey, currentMilestone, planPolls } from '../src/polls.mjs';

const time = new Date('2026-12-15T19:12:24Z');
const at = (iso) => new Date(iso);
const config = {
  polls: { defaultDaysBefore: [14, 3] },
  activations: [{ fork: 'Glamsterdam', network: 'Hoodi', time: time.toISOString(), daysBefore: [7, 1] }],
};

test('activation keys ignore case and accents', () => {
  assert.equal(activationKey({ fork: 'Hegotá', network: 'Mainnet' }), 'hegota:mainnet');
});

test('milestones follow the clock', () => {
  assert.equal(currentMilestone(time, at('2026-12-01T00:00:00Z'), [7, 1]), null);
  assert.equal(currentMilestone(time, at('2026-12-08T19:12:24Z'), [7, 1]), 7);
  assert.equal(currentMilestone(time, at('2026-12-14T20:00:00Z'), [7, 1]), 1);
  assert.equal(currentMilestone(time, at('2026-12-15T19:12:24Z'), [7, 1]), 'closed');
});

test('nothing happens before the first milestone', () => {
  assert.deepEqual(planPolls(config, {}, at('2026-12-01T17:00:00Z')), []);
});

test('opens a poll at the first milestone, once', () => {
  const now = at('2026-12-08T20:00:00Z');
  const [action] = planPolls(config, {}, now);
  assert.equal(action.type, 'open');
  assert.equal(action.milestone, 7);
  const state = { 'glamsterdam:hoodi': { open: true, milestone: 7, time: time.toISOString(), messageId: 1 } };
  assert.deepEqual(planPolls(config, state, now), []);
});

test('the next milestone replaces the open poll', () => {
  const state = { 'glamsterdam:hoodi': { open: true, milestone: 7, time: time.toISOString(), messageId: 1 } };
  const [action] = planPolls(config, state, at('2026-12-14T20:00:00Z'));
  assert.equal(action.type, 'open');
  assert.equal(action.milestone, 1);
  assert.equal(action.previous.messageId, 1);
});

test('a bot deployed late sends only the latest milestone', () => {
  const actions = planPolls(config, {}, at('2026-12-14T20:00:00Z'));
  assert.equal(actions.length, 1);
  assert.equal(actions[0].milestone, 1);
});

test('closes the open poll at activation time', () => {
  const state = { 'glamsterdam:hoodi': { open: true, milestone: 1, time: time.toISOString(), messageId: 2 } };
  const [action] = planPolls(config, state, at('2026-12-15T20:00:00Z'));
  assert.deepEqual([action.type, action.reason], ['close', 'activation']);
});

test('a rescheduled date sends a corrected poll', () => {
  const state = { 'glamsterdam:hoodi': { open: true, milestone: 7, time: '2026-12-14T00:00:00.000Z', messageId: 1 } };
  const [action] = planPolls(config, state, at('2026-12-09T00:00:00Z'));
  assert.equal(action.type, 'open');
  assert.equal(action.previous.messageId, 1);
});

test('clearing an activation time closes its scheduled poll but not a manual one', () => {
  const undated = { ...config, activations: [{ fork: 'Glamsterdam', network: 'Hoodi', time: null }] };
  const scheduled = { 'glamsterdam:hoodi': { open: true, milestone: 7, messageId: 1 } };
  assert.equal(planPolls(undated, scheduled, at('2026-12-09T00:00:00Z'))[0].reason, 'removed');
  const manual = { 'glamsterdam:hoodi': { open: true, manual: true, milestone: null, messageId: 1 } };
  assert.deepEqual(planPolls(undated, manual, at('2026-12-09T00:00:00Z')), []);
});
