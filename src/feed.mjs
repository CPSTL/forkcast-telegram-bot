// SPDX-License-Identifier: AGPL-3.0-or-later
// Reads the RSS feed Forkcast publishes at https://forkcast.org/feed.xml.
//
// Forkcast builds that feed itself (src/domain/feed/feed.ts in ethereum/forkcast)
// with three kinds of item, each with a GUID that stays stable across rebuilds:
//   call-<series>-<number>-<date>   a call's page went live (recording + notes)
//   event-<slug>-<date>             a network activation that has happened
//   <eip prefix>-<id>-<stage>-<date> an EIP moved inclusion stage
// The feed deliberately carries no AI summary text, since summaries get a QA
// round after they publish, so nothing this bot posts can need retracting.

const DAY_MS = 86_400_000;

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1] === 'x' || entity[1] === 'X';
      const codePoint = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function readTag(block, name) {
  const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  if (!match) return undefined;
  const raw = match[1].trim();
  const cdata = raw.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
  return cdata ? cdata[1] : decodeXml(raw);
}

export function classify(guid) {
  if (guid.startsWith('call-')) return 'call';
  if (guid.startsWith('event-')) return 'activation';
  return 'eip';
}

/**
 * Where Forkcast keeps a call's files, relative to forkcast.org/artifacts:
 * link /calls/acdc/192/ + guid ending 2026-11-26 -> "acdc/2026-11-26_192".
 */
export function callArtifactPath(item) {
  const call = (item.link ?? '').match(/\/calls\/([^/]+)\/([^/]+)\/?$/);
  const date = (item.guid ?? '').match(/(\d{4}-\d{2}-\d{2})$/);
  return call && date ? `${call[1]}/${date[1]}_${call[2]}` : undefined;
}

/** "https://forkcast.org/calls/acdc/192/" -> "acdc" */
export function callSeries(link) {
  const match = (link ?? '').match(/\/calls\/([^/]+)\//);
  return match ? match[1] : undefined;
}

export function parseFeed(xml) {
  if (!/<rss[\s>]/.test(xml) || !/<channel[\s>]/.test(xml)) {
    throw new Error('response is not an RSS feed');
  }
  const items = [];
  for (const [, block] of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)) {
    const title = readTag(block, 'title');
    const link = readTag(block, 'link');
    const guid = readTag(block, 'guid') ?? link;
    if (!title || !guid) continue;
    const pubDate = readTag(block, 'pubDate');
    const parsed = pubDate ? new Date(pubDate) : null;
    const date = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : undefined;
    const kind = classify(guid);
    items.push({
      kind,
      title,
      link,
      guid,
      date,
      description: readTag(block, 'description'),
      series: kind === 'call' ? callSeries(link) : undefined,
    });
  }
  return items;
}

/**
 * True when `link` is an https address on one of `hosts` or a subdomain of one.
 * The channel only ever sends readers to Forkcast, so a feed item pointing
 * anywhere else (a tampered feed, a phishing link) is never posted.
 */
export function isAllowedLink(link, hosts) {
  if (!link) return true; // nothing to click
  let url;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return url.protocol === 'https:' && hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

/**
 * Splits unseen items into ones to post, ones to mark seen silently (kinds or
 * call series switched off in config, and items older than maxItemAgeDays:
 * backfilled calls, old stage changes newly added to the data), and ones whose
 * link points outside the allowed hosts, which are never posted and get reported.
 */
export function selectNewItems(items, seen, { now, maxItemAgeDays, include, callSeriesFilter, allowedLinkHosts }) {
  const cutoff = new Date(now.getTime() - maxItemAgeDays * DAY_MS).toISOString().slice(0, 10);
  const series = callSeriesFilter?.length ? new Set(callSeriesFilter) : null;
  const fresh = [];
  const skipped = [];
  const untrusted = [];
  for (const item of items) {
    if (seen.has(item.guid)) continue;
    if (allowedLinkHosts && !isAllowedLink(item.link, allowedLinkHosts)) {
      untrusted.push(item);
      continue;
    }
    const off =
      !include[item.kind] ||
      (item.kind === 'call' && series && !series.has(item.series)) ||
      (item.date && item.date < cutoff);
    (off ? skipped : fresh).push(item);
  }
  fresh.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.guid.localeCompare(b.guid));
  return { fresh, skipped, untrusted };
}
