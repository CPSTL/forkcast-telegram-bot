import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMessages,
  escapeHtml,
  formatCountdown,
  formatResults,
  formatWhen,
  pollQuestion,
  truncate,
  TELEGRAM_TEXT_LIMIT,
} from '../src/format.mjs';

const call = (n, series = 'acdc') => ({
  kind: 'call',
  title: `AllCoreDevs - Consensus #${n} call published`,
  link: `https://forkcast.org/calls/${series}/${n}/`,
  guid: `call-${series}-${n}`,
  series,
});
const eip = (n) => ({
  kind: 'eip',
  title: `EIP-${n} (Thing <${n}> & more) is now Scheduled for Glamsterdam`,
  link: `https://forkcast.org/eips/${n}/`,
  guid: `eip-${n}-scheduled`,
});
const activation = { kind: 'activation', title: 'Glamsterdam Live on Hoodi Testnet', link: 'https://forkcast.org/networks/hoodi/', guid: 'event-x' };

test('escapes HTML special characters', () => {
  assert.equal(escapeHtml('<b>&</b>'), '&lt;b&gt;&amp;&lt;/b&gt;');
});

test('a single call posts on its own with a link preview', () => {
  const [message] = buildMessages([call(192)]);
  assert.match(message.text, /<b>AllCoreDevs - Consensus #192<\/b>/);
  assert.match(message.text, /href="https:\/\/forkcast.org\/calls\/acdc\/192\/"/);
  assert.equal(message.preview, true);
  assert.deepEqual(message.guids, ['call-acdc-192']);
});

test('several items become one digest, stage changes first, text escaped', () => {
  const messages = buildMessages([call(192), eip(8037), eip(7732)]);
  assert.equal(messages.length, 1);
  const { text, guids } = messages[0];
  assert.ok(text.startsWith('<b>New on Forkcast</b>'));
  assert.ok(text.indexOf('EIP stage changes') < text.indexOf('Calls published'));
  assert.match(text, /Thing &lt;8037&gt; &amp; more/);
  assert.equal(guids.length, 3);
});

test('activations always post on their own', () => {
  const messages = buildMessages([call(192), activation, call(193)]);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0].guids, ['event-x']);
  assert.deepEqual(messages[1].guids.sort(), ['call-acdc-192', 'call-acdc-193']);
});

test('a huge digest splits under the Telegram limit and keeps every item', () => {
  const items = Array.from({ length: 120 }, (_, i) => eip(8000 + i));
  const messages = buildMessages(items);
  assert.ok(messages.length > 1);
  for (const m of messages) assert.ok(m.text.length < TELEGRAM_TEXT_LIMIT);
  assert.equal(messages.flatMap((m) => m.guids).length, 120);
  assert.match(messages[1].text, /^<b>New on Forkcast<\/b> \(continued\)/);
});

test('truncate cuts at a word and adds an ellipsis', () => {
  assert.equal(truncate('short', 10), 'short');
  assert.equal(truncate('one two three four five six seven', 20), 'one two three four…');
  // Won't drop more than 40% of the text just to land on a word boundary.
  assert.equal(truncate('one supercalifragilistic', 12), 'one superca…');
});

test('poll question fills in countdown and UTC time', () => {
  const polls = { question: '{fork} activates on {network} in {countdown} ({when}). Are you ready?', questionNoDate: '{fork} on {network}?' };
  const q = pollQuestion(polls, {
    fork: 'Glamsterdam',
    network: 'Hoodi',
    time: new Date('2026-12-15T19:12:24Z'),
    now: new Date('2026-12-08T19:17:00Z'),
  });
  assert.equal(q, 'Glamsterdam activates on Hoodi in 7 days (Dec 15, 19:12 UTC). Are you ready?');
  assert.equal(pollQuestion(polls, { fork: 'Glamsterdam', network: 'Mainnet', time: null, now: new Date() }), 'Glamsterdam on Mainnet?');
});

test('countdown wording', () => {
  assert.equal(formatCountdown(7 * 86_400_000 - 300_000), '7 days');
  assert.equal(formatCountdown(24 * 3_600_000), '24 hours');
  assert.equal(formatCountdown(3_600_000), 'under 2 hours');
  assert.equal(formatWhen(new Date('2027-01-05T03:04:00Z')), 'Jan 5, 03:04 UTC');
});

test('results show percentages, handle zero votes and dry runs', () => {
  const text = formatResults('Final check', {
    total_voter_count: 8,
    options: [
      { text: 'Ready', voter_count: 6 },
      { text: 'Working on it', voter_count: 2 },
    ],
  });
  assert.match(text, /8 votes/);
  assert.match(text, /Ready: 75% \(6\)/);
  assert.match(formatResults('x', { total_voter_count: 0, options: [] }), /No votes were cast/);
  assert.match(formatResults('x', null), /live run/);
});
