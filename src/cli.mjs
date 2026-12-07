#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Entry point. Commands:
//   run                                   post new Forkcast items, send or close scheduled polls (default)
//   announce --text "..."                 post your own message to the channel
//   poll --fork Glamsterdam --network Hoodi
//                                         send a readiness poll now for an activation in config.json
//   poll --question "..." --options "A|B|C"
//                                         send any poll (not tracked or auto-closed)
//   close-poll --fork Glamsterdam --network Hoodi
//                                         close a readiness poll now and post its results
// Flags: --dry-run (print instead of sending, never saves state)
//        --preview N (with run --dry-run: format the N newest feed items as if new)
//        --config path, --state path, --feed url-or-file
// Every flag can also come from an env var (BOT_COMMAND, BOT_TEXT, BOT_FORK, BOT_NETWORK,
// BOT_QUESTION, BOT_OPTIONS, BOT_DRY_RUN, BOT_PREVIEW), which is how the GitHub
// workflow passes its inputs without putting them through a shell.

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTelegram } from './telegram.mjs';
import { runScheduled, openManualPoll, closePoll } from './run.mjs';
import { activationKey } from './polls.mjs';
import { POLL_OPTION_LIMIT, POLL_QUESTION_LIMIT, TELEGRAM_TEXT_LIMIT } from './format.mjs';

const COMMANDS = new Set(['run', 'announce', 'poll', 'close-poll']);

export function parseArgs(argv, env) {
  const args = { command: undefined, flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') args.flags.dryRun = true;
    else if (arg.startsWith('--')) {
      const name = arg.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`);
      args.flags[name] = value;
      i++;
    } else if (!args.command) args.command = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  const pick = (flag, envName) => args.flags[flag] ?? (env[envName] || undefined);
  return {
    command: args.command ?? (env.BOT_COMMAND || 'run'),
    dryRun: args.flags.dryRun ?? env.BOT_DRY_RUN === 'true',
    preview: Number(pick('preview', 'BOT_PREVIEW') ?? 0),
    text: pick('text', 'BOT_TEXT'),
    fork: pick('fork', 'BOT_FORK'),
    network: pick('network', 'BOT_NETWORK'),
    question: pick('question', 'BOT_QUESTION'),
    options: pick('options', 'BOT_OPTIONS'),
    configPath: args.flags.config ?? 'config.json',
    statePath: args.flags.state ?? 'state.json',
    feed: args.flags.feed,
  };
}

export function validateConfig(config) {
  const errors = [];
  if (typeof config.feedUrl !== 'string') errors.push('feedUrl must be a URL');
  const hosts = config.allowedLinkHosts;
  if (
    hosts !== undefined &&
    (!Array.isArray(hosts) || !hosts.length || hosts.some((h) => typeof h !== 'string' || !/^[a-z0-9.-]+\.[a-z]+$/i.test(h)))
  ) {
    errors.push('allowedLinkHosts must be a list of domain names, e.g. ["forkcast.org"]');
  }
  if (config.waitForCallReview !== undefined && typeof config.waitForCallReview !== 'boolean') {
    errors.push('waitForCallReview must be true or false');
  }
  const maxWait = config.callReviewMaxWaitHours;
  if (maxWait !== undefined && !(typeof maxWait === 'number' && maxWait > 0)) {
    errors.push('callReviewMaxWaitHours must be a positive number of hours');
  }
  const polls = config.polls ?? {};
  if (!Array.isArray(polls.options) || polls.options.length < 2 || polls.options.length > 10) {
    errors.push('polls.options needs 2 to 10 options');
  } else {
    polls.options.forEach((o) => {
      if (typeof o !== 'string' || !o.trim() || o.length > POLL_OPTION_LIMIT) {
        errors.push(`poll option "${o}" must be 1-${POLL_OPTION_LIMIT} characters`);
      }
    });
  }
  if (typeof polls.question !== 'string' || typeof polls.questionNoDate !== 'string') {
    errors.push('polls.question and polls.questionNoDate are required');
  }
  const validDays = (days) => Array.isArray(days) && days.length > 0 && days.every((d) => typeof d === 'number' && d > 0);
  if (!validDays(polls.defaultDaysBefore)) errors.push('polls.defaultDaysBefore must be a list of positive numbers');

  const keys = new Set();
  (config.activations ?? []).forEach((a, i) => {
    const where = `activations[${i}]`;
    if (!a.fork || !a.network) errors.push(`${where} needs fork and network`);
    const key = activationKey(a);
    if (keys.has(key)) errors.push(`${where} duplicates ${a.fork} on ${a.network}`);
    keys.add(key);
    if (a.time !== null && a.time !== undefined) {
      if (!/Z$|[+-]\d\d:\d\d$/.test(a.time) || Number.isNaN(new Date(a.time).getTime())) {
        errors.push(`${where}.time must be an ISO time with a timezone, e.g. 2026-12-15T19:12:24Z`);
      }
    }
    if (a.daysBefore !== undefined && !validDays(a.daysBefore)) errors.push(`${where}.daysBefore must be positive numbers`);
  });
  return errors;
}

function findActivation(config, fork, network) {
  if (!fork || !network) throw new Error('--fork and --network are required');
  const key = activationKey({ fork, network });
  const activation = (config.activations ?? []).find((a) => activationKey(a) === key);
  if (!activation) throw new Error(`No activation for ${fork} on ${network} in config.json. Add it there first.`);
  return activation;
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw new Error(`Could not read ${path}: ${error.message}`);
  }
}

async function fetchText(source) {
  if (!/^https?:\/\//.test(source)) return readFile(source, 'utf8');
  const response = await fetch(source, { headers: { 'user-agent': 'forkcast-telegram-bot' } });
  if (!response.ok) throw new Error(`GET ${source} returned HTTP ${response.status}`);
  return response.text();
}

export async function main(argv = process.argv.slice(2), env = process.env, log = console.log) {
  const opts = parseArgs(argv, env);
  if (!COMMANDS.has(opts.command)) throw new Error(`Unknown command "${opts.command}"`);
  if (opts.preview && !opts.dryRun) throw new Error('--preview only works with --dry-run');

  const configPath = resolve(opts.configPath);
  const statePath = resolve(opts.statePath);
  const config = await readJson(configPath);
  if (opts.feed) config.feedUrl = opts.feed;
  const configErrors = validateConfig(config);
  if (configErrors.length) throw new Error(`config.json problems:\n- ${configErrors.join('\n- ')}`);
  const state = await readJson(statePath, {});

  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!opts.dryRun && (!token || !chatId)) {
    throw new Error('Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID, or use --dry-run');
  }
  const telegram = createTelegram({ token, chatId, dryRun: opts.dryRun, log });
  const now = env.BOT_NOW ? new Date(env.BOT_NOW) : new Date(); // BOT_NOW: for testing schedules
  let problems = [];

  if (opts.command === 'run') {
    ({ problems } = await runScheduled({ config, state, now, fetchText, telegram, log, preview: opts.preview }));
  } else if (opts.command === 'announce') {
    const text = opts.text?.trim();
    if (!text) throw new Error('announce needs --text');
    if (text.length > TELEGRAM_TEXT_LIMIT) throw new Error(`Message is over Telegram's ${TELEGRAM_TEXT_LIMIT} character limit`);
    await telegram.sendPlain(text);
    log('Announcement sent.');
  } else if (opts.command === 'poll' && opts.question) {
    const options = (opts.options ?? '').split('|').map((o) => o.trim()).filter(Boolean);
    if (opts.question.length > POLL_QUESTION_LIMIT) throw new Error(`Question is over ${POLL_QUESTION_LIMIT} characters`);
    if (options.length < 2 || options.length > 10) throw new Error('--options needs 2 to 10 choices separated by |');
    const long = options.find((o) => o.length > POLL_OPTION_LIMIT);
    if (long) throw new Error(`Option over ${POLL_OPTION_LIMIT} characters: ${long}`);
    await telegram.sendPoll(opts.question, options);
    log('Custom poll sent.');
  } else if (opts.command === 'poll') {
    const activation = findActivation(config, opts.fork, opts.network);
    await openManualPoll({ config, state, now, telegram, activation, log });
  } else if (opts.command === 'close-poll') {
    const activation = findActivation(config, opts.fork, opts.network);
    await closePoll({ state, telegram, key: activationKey(activation), reason: 'manual', log });
  }

  if (opts.dryRun) log('Dry run: nothing was sent and state.json was not changed.');
  else await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);

  if (problems.length) {
    const error = new Error(`Finished with problems:\n- ${problems.join('\n- ')}`);
    error.stateSaved = true;
    throw error;
  }
}

const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isEntryPoint) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
