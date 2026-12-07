// SPDX-License-Identifier: AGPL-3.0-or-later
// Minimal Telegram Bot API client. In a dry run nothing is sent: each call is
// printed and a stand-in result returned, so the rest of the bot runs as usual.

export class TelegramError extends Error {
  constructor(method, data) {
    super(`Telegram ${method} failed: ${data.description ?? `error ${data.error_code}`}`);
    this.code = data.error_code;
    this.description = data.description ?? '';
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createTelegram({ token, chatId, dryRun = false, log = console.log, fetchImpl = fetch, sleep = wait }) {
  let fakeMessageId = 900_000;

  async function call(method, payload) {
    if (dryRun) return dryRunCall(method, payload);
    for (let attempt = 1; ; attempt++) {
      const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, ...payload }),
      });
      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error(`Telegram ${method} failed: HTTP ${response.status}`);
      }
      if (data.ok) return data.result;
      const retryAfter = data.parameters?.retry_after;
      if (data.error_code === 429 && retryAfter && attempt < 3) {
        await sleep((retryAfter + 1) * 1000);
        continue;
      }
      throw new TelegramError(method, data);
    }
  }

  function dryRunCall(method, payload) {
    const id = ++fakeMessageId;
    if (method === 'sendMessage') {
      log(`\n--- [dry run] message #${id} ---\n${payload.text}\n`);
      return { message_id: id };
    }
    if (method === 'sendPoll') {
      const options = payload.options.map((o) => `  ( ) ${o.text}`).join('\n');
      log(`\n--- [dry run] poll #${id} ---\n${payload.question}\n${options}\n`);
      return { message_id: id };
    }
    if (method === 'stopPoll') {
      log(`\n--- [dry run] would close poll #${payload.message_id} ---\n`);
      return null;
    }
    return {};
  }

  return {
    /** HTML-formatted message from the bot's own templates. */
    sendMessage: (text, { preview = false } = {}) =>
      call('sendMessage', { text, parse_mode: 'HTML', link_preview_options: { is_disabled: !preview } }),
    /** Hand-written announcement, sent as plain text so stray < or & can't break it. */
    sendPlain: (text) => call('sendMessage', { text }),
    /** Channels only allow anonymous polls. */
    sendPoll: (question, options) =>
      call('sendPoll', { question, options: options.map((text) => ({ text })), is_anonymous: true }),
    /** Returns the final Poll object (null in a dry run). */
    stopPoll: (messageId) => call('stopPoll', { message_id: messageId }),
  };
}
