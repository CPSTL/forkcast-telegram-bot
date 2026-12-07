import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runScheduled, openManualPoll, closePoll } from '../src/run.mjs';
import { validateConfig, parseArgs } from '../src/cli.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const xml = await readFile(new URL('./fixtures/feed.xml', import.meta.url), 'utf8');
const baseConfig = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8'));
const quiet = () => {};

function fakeTelegram({ failMessages = 0 } = {}) {
  let id = 100;
  let failures = failMessages;
  const sent = [];
  return {
    sent,
    async sendMessage(text) {
      if (failures > 0) {
        failures--;
        throw new Error('Telegram sendMessage failed: Bad Gateway');
      }
      sent.push({ type: 'message', text });
      return { message_id: ++id };
    },
    async sendPlain(text) {
      sent.push({ type: 'plain', text });
      return { message_id: ++id };
    },
    async sendPoll(question, options) {
      sent.push({ type: 'poll', question, options, id: id + 1 });
      return { message_id: ++id };
    },
    async stopPoll(messageId) {
      sent.push({ type: 'stop', messageId });
      return {
        total_voter_count: 4,
        options: [
          { text: 'Ready', voter_count: 3 },
          { text: 'Working on it', voter_count: 1 },
        ],
      };
    },
  };
}

/** A fake forkcast.org: the feed, plus notes.json for calls whose review is done. */
function site(feed, { reviewed = () => true } = {}) {
  return async (url) => {
    if (url.endsWith('/notes.json')) {
      if (reviewed(url)) return '{"notes": []}';
      throw new Error(`GET ${url} returned HTTP 404`);
    }
    return feed;
  };
}

const withNewCall = xml.replace(
  '<item>',
  `<item>
      <title>AllCoreDevs - Execution #230 call published</title>
      <link>https://forkcast.org/calls/acde/230/</link>
      <guid isPermaLink="false">call-acde-230-2026-12-03</guid>
      <pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate>
    </item>
    <item>`,
);

test('the shipped config.json is valid', () => {
  assert.deepEqual(validateConfig(baseConfig), []);
});

test('config validation catches bad times and options', () => {
  const bad = structuredClone(baseConfig);
  bad.activations[0].time = '2026-12-15 19:12';
  bad.polls.options = ['only one'];
  const errors = validateConfig(bad);
  assert.ok(errors.some((e) => e.includes('timezone')));
  assert.ok(errors.some((e) => e.includes('2 to 10')));
});

test('first run records the feed without posting, later runs post only new items', async () => {
  const state = {};
  const telegram = fakeTelegram();
  const fetchText = site(xml);
  const now = new Date('2026-12-01T18:00:00Z');
  await runScheduled({ config: baseConfig, state, now, fetchText, telegram, log: quiet });
  assert.equal(telegram.sent.length, 0);
  assert.equal(state.seenGuids.length, 7);

  await runScheduled({ config: baseConfig, state, now, fetchText, telegram, log: quiet });
  assert.equal(telegram.sent.length, 0, 'no repeats');

  const later = new Date('2026-12-03T18:00:00Z');
  await runScheduled({ config: baseConfig, state, now: later, fetchText: site(withNewCall), telegram, log: quiet });
  assert.equal(telegram.sent.length, 1);
  assert.match(telegram.sent[0].text, /AllCoreDevs - Execution #230/);
});

test('a failed send leaves the item unseen so the next run retries it', async () => {
  const state = {};
  const now = new Date('2026-12-03T18:00:00Z');
  await runScheduled({ config: baseConfig, state, now, fetchText: site(xml), telegram: fakeTelegram(), log: quiet });

  const flaky = fakeTelegram({ failMessages: 1 });
  const first = await runScheduled({ config: baseConfig, state, now, fetchText: site(withNewCall), telegram: flaky, log: quiet });
  assert.equal(first.problems.length, 1);
  assert.ok(!state.seenGuids.includes('call-acde-230-2026-12-03'));

  const retry = await runScheduled({ config: baseConfig, state, now, fetchText: site(withNewCall), telegram: flaky, log: quiet });
  assert.deepEqual(retry.problems, []);
  assert.equal(flaky.sent.length, 1);
  assert.ok(state.seenGuids.includes('call-acde-230-2026-12-03'));
});

test('a feed outage does not stop polls', async () => {
  const state = { feedSeededAt: 'x', seenGuids: [] };
  const telegram = fakeTelegram();
  const { problems } = await runScheduled({
    config: baseConfig,
    state,
    now: new Date('2026-12-08T20:00:00Z'),
    fetchText: async () => {
      throw new Error('GET https://forkcast.org/feed.xml returned HTTP 503');
    },
    telegram,
    log: quiet,
  });
  assert.equal(problems.length, 1);
  assert.equal(telegram.sent.filter((s) => s.type === 'poll').length, 1);
});

test('poll lifecycle for Glamsterdam on Hoodi: 7 days, 1 day, close at activation', async () => {
  const state = { feedSeededAt: 'x', seenGuids: [] };
  const telegram = fakeTelegram();
  const fetchText = site(xml);
  const run = (iso) => runScheduled({ config: baseConfig, state, now: new Date(iso), fetchText, telegram, log: quiet });

  await run('2026-12-08T19:17:00Z');
  const firstPoll = telegram.sent.find((s) => s.type === 'poll');
  assert.equal(firstPoll.question, 'Glamsterdam activates on Hoodi in 7 days (Dec 15, 19:12 UTC). Are you ready?');
  assert.equal(firstPoll.options.length, 5);

  await run('2026-12-09T19:17:00Z');
  assert.equal(telegram.sent.filter((s) => s.type === 'poll').length, 1, 'no duplicate in the same window');

  await run('2026-12-14T19:17:00Z');
  const types = telegram.sent.map((s) => s.type);
  assert.deepEqual(types.slice(-3), ['stop', 'message', 'poll']);
  assert.match(telegram.sent.at(-2).text, /Readiness so far: Glamsterdam on Hoodi[\s\S]*Ready: 75% \(3\)[\s\S]*sent 7 days out/);
  assert.match(telegram.sent.at(-1).question, /in 24 hours/);

  await run('2026-12-15T20:17:00Z');
  assert.deepEqual(telegram.sent.slice(-2).map((s) => s.type), ['stop', 'message']);
  assert.match(telegram.sent.at(-1).text, /Final readiness check: Glamsterdam on Hoodi/);
  assert.equal(state.polls['glamsterdam:hoodi'].open, false);
  assert.equal(state.polls['glamsterdam:hoodi'].results[0].votes, 3);

  const count = telegram.sent.length;
  await run('2026-12-16T20:17:00Z');
  assert.equal(telegram.sent.length, count, 'quiet after activation');
});

test('manual poll for an undated activation stays open until close-poll', async () => {
  const state = { feedSeededAt: 'x', seenGuids: [] };
  const telegram = fakeTelegram();
  const mainnet = baseConfig.activations.find((a) => a.network === 'Mainnet');
  const now = new Date('2026-12-02T10:00:00Z');
  await openManualPoll({ config: baseConfig, state, now, telegram, activation: mainnet, log: quiet });
  assert.equal(telegram.sent[0].question, 'Glamsterdam is coming to Mainnet. Are you ready?');
  assert.equal(state.polls['glamsterdam:mainnet'].manual, true);

  await runScheduled({ config: baseConfig, state, now, fetchText: site(xml), telegram, log: quiet });
  assert.equal(state.polls['glamsterdam:mainnet'].open, true);

  await closePoll({ state, telegram, key: 'glamsterdam:mainnet', reason: 'manual', log: quiet });
  assert.equal(state.polls['glamsterdam:mainnet'].open, false);
  assert.match(telegram.sent.at(-1).text, /Final readiness check: Glamsterdam on Mainnet/);
});

test('env vars stand in for flags (how the workflow passes inputs)', () => {
  const opts = parseArgs([], { BOT_COMMAND: 'announce', BOT_TEXT: 'hello', BOT_DRY_RUN: 'true', BOT_PREVIEW: '' });
  assert.deepEqual([opts.command, opts.text, opts.dryRun, opts.preview], ['announce', 'hello', true, 0]);
  assert.equal(parseArgs([], {}).command, 'run');
});

const execFileAsync = promisify(execFile);
const cli = (args, env = {}) =>
  execFileAsync(process.execPath, ['src/cli.mjs', ...args], { cwd: root, env: { PATH: process.env.PATH, ...env } });

test('CLI dry-run preview prints formatted messages and writes no state', async () => {
  const { stdout } = await cli(['run', '--dry-run', '--preview', '3', '--feed', 'test/fixtures/feed.xml', '--state', 'test/fixtures/does-not-exist.json']);
  assert.match(stdout, /\[dry run\] message/);
  assert.match(stdout, /AllCoreDevs - Consensus #192/);
  assert.match(stdout, /nothing was sent/);
});

test('CLI refuses to send without credentials', async () => {
  await assert.rejects(cli(['announce', '--text', 'hi']), (error) => /TELEGRAM_BOT_TOKEN/.test(error.stderr));
});

test('a feed item with an outside link is never posted and fails the run once', async () => {
  const state = {};
  const now = new Date('2026-12-03T18:00:00Z');
  await runScheduled({ config: baseConfig, state, now, fetchText: site(xml), telegram: fakeTelegram(), log: quiet });
  const evil = withNewCall.replace('https://forkcast.org/calls/acde/230/', 'https://forkcast-upgrade.example/acde/230/');
  const telegram = fakeTelegram();
  const first = await runScheduled({ config: baseConfig, state, now, fetchText: site(evil), telegram, log: quiet });
  assert.equal(telegram.sent.length, 0);
  assert.equal(first.problems.length, 1);
  assert.match(first.problems[0], /outside forkcast\.org/);
  const again = await runScheduled({ config: baseConfig, state, now, fetchText: site(evil), telegram, log: quiet });
  assert.deepEqual(again.problems, [], 'reported once, then marked seen');
});

test('config validation rejects a malformed allowedLinkHosts', () => {
  const bad = structuredClone(baseConfig);
  bad.allowedLinkHosts = ['https://forkcast.org/'];
  assert.ok(validateConfig(bad).some((e) => e.includes('allowedLinkHosts')));
});

test('a call waits for Forkcast review notes, then posts', async () => {
  const state = {};
  const telegram = fakeTelegram();
  let reviewed = false;
  const fetchText = site(withNewCall, { reviewed: () => reviewed });
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T10:00:00Z'), fetchText: site(xml), telegram, log: quiet });

  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T15:00:00Z'), fetchText, telegram, log: quiet });
  assert.equal(telegram.sent.length, 0, 'held while notes.json is missing');
  assert.equal(state.callsAwaitingReview['call-acde-230-2026-12-03'], '2026-12-03T15:00:00.000Z');
  assert.ok(!state.seenGuids.includes('call-acde-230-2026-12-03'));

  reviewed = true;
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T16:00:00Z'), fetchText, telegram, log: quiet });
  assert.equal(telegram.sent.length, 1);
  assert.match(telegram.sent[0].text, /AllCoreDevs - Execution #230/);
  assert.equal(state.callsAwaitingReview, undefined);
});

test('the review check asks for the right notes.json address', async () => {
  const asked = [];
  const state = {};
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T10:00:00Z'), fetchText: site(xml), telegram: fakeTelegram(), log: quiet });
  const fetchText = site(withNewCall, { reviewed: (url) => (asked.push(url), true) });
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T16:00:00Z'), fetchText, telegram: fakeTelegram(), log: quiet });
  assert.deepEqual(asked, ['https://forkcast.org/artifacts/acde/2026-12-03_230/notes.json']);
});

test('a call with no review notes posts anyway after the maximum wait', async () => {
  const state = {};
  const telegram = fakeTelegram();
  const never = site(withNewCall, { reviewed: () => false });
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T10:00:00Z'), fetchText: site(xml), telegram, log: quiet });
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T15:00:00Z'), fetchText: never, telegram, log: quiet });
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-04T14:59:00Z'), fetchText: never, telegram, log: quiet });
  assert.equal(telegram.sent.length, 0, 'still inside 24 hours');
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-04T15:00:00Z'), fetchText: never, telegram, log: quiet });
  assert.equal(telegram.sent.length, 1);
});

test('a placeholder page instead of real notes does not count as reviewed', async () => {
  const state = {};
  const telegram = fakeTelegram();
  const fakePage = async (url) => (url.endsWith('/notes.json') ? '<!doctype html><title>Forkcast</title>' : withNewCall);
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T10:00:00Z'), fetchText: site(xml), telegram, log: quiet });
  await runScheduled({ config: baseConfig, state, now: new Date('2026-12-03T15:00:00Z'), fetchText: fakePage, telegram, log: quiet });
  assert.equal(telegram.sent.length, 0);
});

test('turning the review wait off posts calls straight away', async () => {
  const state = {};
  const telegram = fakeTelegram();
  const config = { ...baseConfig, waitForCallReview: false };
  await runScheduled({ config, state, now: new Date('2026-12-03T10:00:00Z'), fetchText: site(xml), telegram, log: quiet });
  await runScheduled({ config, state, now: new Date('2026-12-03T15:00:00Z'), fetchText: site(withNewCall, { reviewed: () => false }), telegram, log: quiet });
  assert.equal(telegram.sent.length, 1);
});
