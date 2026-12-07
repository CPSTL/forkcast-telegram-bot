// SPDX-License-Identifier: AGPL-3.0-or-later
// Telegram message text, in Telegram's HTML parse mode.

export const TELEGRAM_TEXT_LIMIT = 4096;
const PACK_LIMIT = 3800; // headroom under the limit for headers

export const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeAttr = (value) => escapeHtml(value).replace(/"/g, '&quot;');

export const link = (text, href) =>
  href ? `<a href="${escapeAttr(href)}">${escapeHtml(text)}</a>` : escapeHtml(text);

export function truncate(text, max) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const atWord = cut.replace(/\s+\S*$/, '');
  return `${atWord.length > max * 0.6 ? atWord : cut}…`;
}

/** "AllCoreDevs - Consensus #192 call published" -> "AllCoreDevs - Consensus #192" */
export const callName = (item) => item.title.replace(/\s+call published$/i, '');

export function formatItem(item) {
  switch (item.kind) {
    case 'call':
      return [
        `<b>${escapeHtml(callName(item))}</b>`,
        'Recording and call notes are up on Forkcast.',
        link('Open the call page', item.link),
      ].join('\n');
    case 'activation':
      return [`<b>${escapeHtml(item.title)}</b>`, link('Network details on Forkcast', item.link)].join('\n');
    default: {
      const lines = ['<b>EIP stage change</b>', link(item.title, item.link)];
      if (item.description) lines.push('', escapeHtml(truncate(item.description, 400)));
      return lines.join('\n');
    }
  }
}

const SECTIONS = [
  ['eip', 'EIP stage changes'],
  ['call', 'Calls published'],
];

function bulletFor(item) {
  return `• ${link(item.kind === 'call' ? callName(item) : item.title, item.link)}`;
}

/**
 * Turns one run's new items into messages. Activations always post on their
 * own. Everything else posts as a single message when it's alone, or as one
 * digest when several arrived together (an ACD call often lands with a handful
 * of stage changes), split only if it would pass Telegram's length limit.
 * Each message carries the GUIDs it covers, so only items that actually went
 * out get marked seen.
 */
export function buildMessages(items) {
  const messages = [];
  const activations = items.filter((item) => item.kind === 'activation');
  const rest = items.filter((item) => item.kind !== 'activation');

  for (const item of activations) {
    messages.push({ text: formatItem(item), guids: [item.guid], preview: false });
  }

  if (rest.length === 1) {
    const [item] = rest;
    messages.push({ text: formatItem(item), guids: [item.guid], preview: item.kind === 'call' });
  } else if (rest.length > 1) {
    // A section heading travels with its first bullet so a split never strands it.
    const units = [];
    for (const [kind, heading] of SECTIONS) {
      const group = rest.filter((item) => item.kind === kind);
      group.forEach((item, i) => {
        const bullet = bulletFor(item);
        units.push({ text: i === 0 ? `\n<b>${heading}</b>\n${bullet}` : bullet, guid: item.guid });
      });
    }
    messages.push(...packDigest('<b>New on Forkcast</b>', units));
  }
  return messages;
}

function packDigest(header, units) {
  const out = [];
  let current = { text: header, guids: [], preview: false };
  for (const unit of units) {
    if (current.text.length + unit.text.length + 1 > PACK_LIMIT && current.guids.length) {
      out.push(current);
      current = { text: `${header} (continued)`, guids: [], preview: false };
    }
    current.text += `\n${unit.text}`;
    current.guids.push(unit.guid);
  }
  if (current.guids.length) out.push(current);
  return out;
}

// ---- polls ----

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

/** "Dec 15, 19:12 UTC" */
export function formatWhen(date) {
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

export function formatCountdown(ms) {
  const hours = ms / 3_600_000;
  if (hours >= 36) return `${Math.round(hours / 24)} days`;
  if (hours >= 2) return `${Math.round(hours)} hours`;
  return 'under 2 hours';
}

export const POLL_QUESTION_LIMIT = 300;
export const POLL_OPTION_LIMIT = 100;

export function fillTemplate(template, values) {
  return template.replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
}

export function pollQuestion(pollConfig, { fork, network, time, now }) {
  const text = time
    ? fillTemplate(pollConfig.question, {
        fork,
        network,
        countdown: formatCountdown(time.getTime() - now.getTime()),
        when: formatWhen(time),
      })
    : fillTemplate(pollConfig.questionNoDate, { fork, network });
  return truncate(text, POLL_QUESTION_LIMIT);
}

/** Results of a stopped poll (Telegram's Poll object), or null in a dry run. */
export function formatResults(heading, poll, note) {
  const lines = [`<b>${escapeHtml(heading)}</b>`];
  if (!poll) {
    lines.push('(Results show here on a live run.)');
  } else if (!poll.total_voter_count) {
    lines.push('No votes were cast.');
  } else {
    const total = poll.total_voter_count;
    lines.push(`${total} vote${total === 1 ? '' : 's'}`);
    for (const option of poll.options) {
      const pct = Math.round((option.voter_count * 100) / total);
      lines.push(`${escapeHtml(option.text)}: ${pct}% (${option.voter_count})`);
    }
  }
  if (note) lines.push('', `<i>${escapeHtml(note)}</i>`);
  return lines.join('\n');
}
