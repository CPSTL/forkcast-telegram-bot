import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseFeed, selectNewItems, decodeXml, callSeries } from '../src/feed.mjs';

const xml = await readFile(new URL('./fixtures/feed.xml', import.meta.url), 'utf8');
const ALL = { call: true, eip: true, activation: true };

test('parses every item with kind, date, series and decoded text', () => {
  const items = parseFeed(xml);
  assert.equal(items.length, 7);
  const acdc = items.find((i) => i.guid === 'call-acdc-192-2026-11-26');
  assert.equal(acdc.kind, 'call');
  assert.equal(acdc.series, 'acdc');
  assert.equal(acdc.date, '2026-11-26');
  assert.equal(acdc.link, 'https://forkcast.org/calls/acdc/192/');
  const eip = items.find((i) => i.guid === 'eip-8483-proposed-2026-11-12');
  assert.equal(eip.kind, 'eip');
  assert.match(eip.title, /Hegotá$/);
  assert.equal(eip.description, 'Fixture description with an & ampersand and <angle brackets> to test escaping.');
  assert.equal(items.find((i) => i.guid.startsWith('event-fusaka')).kind, 'activation');
});

test('rejects a response that is not RSS', () => {
  assert.throws(() => parseFeed('<html><body>Not found</body></html>'), /not an RSS feed/);
});

test('decodes named and numeric entities', () => {
  assert.equal(decodeXml('a &amp; b &apos;c&apos; &#233; &#x1F43B;'), "a & b 'c' é 🐻");
});

test('callSeries reads the series from a call link', () => {
  assert.equal(callSeries('https://forkcast.org/calls/acdt-breakouts/003/'), 'acdt-breakouts');
  assert.equal(callSeries('https://forkcast.org/eips/1/'), undefined);
});

test('selects unseen recent items oldest first, skips old ones', () => {
  const items = parseFeed(xml);
  const seen = new Set(['call-acdt-105-2026-11-30']);
  const { fresh, skipped } = selectNewItems(items, seen, {
    now: new Date('2026-12-01T18:00:00Z'),
    maxItemAgeDays: 10,
    include: ALL,
  });
  assert.deepEqual(
    fresh.map((i) => i.guid),
    ['call-acdc-192-2026-11-26', 'call-focil-048-2026-12-01'],
  );
  // Nov 12 stage changes and the activations are older than 10 days.
  assert.equal(skipped.length, 4);
});

test('kind switches and the call series filter skip items', () => {
  const items = parseFeed(xml);
  const now = new Date('2026-12-01T18:00:00Z');
  const noCalls = selectNewItems(items, new Set(), { now, maxItemAgeDays: 400, include: { ...ALL, call: false } });
  assert.ok(noCalls.fresh.every((i) => i.kind !== 'call'));
  const acdOnly = selectNewItems(items, new Set(), {
    now,
    maxItemAgeDays: 400,
    include: ALL,
    callSeriesFilter: ['acdc', 'acde', 'acdt'],
  });
  assert.deepEqual(
    acdOnly.fresh.filter((i) => i.kind === 'call').map((i) => i.series),
    ['acdc', 'acdt'],
  );
});

test('only https links on allowed hosts pass the link check', async () => {
  const { isAllowedLink } = await import('../src/feed.mjs');
  const hosts = ['forkcast.org'];
  assert.equal(isAllowedLink('https://forkcast.org/calls/acdc/192/', hosts), true);
  assert.equal(isAllowedLink('https://www.forkcast.org/eips/8037/', hosts), true);
  assert.equal(isAllowedLink(undefined, hosts), true);
  assert.equal(isAllowedLink('http://forkcast.org/calls/acdc/192/', hosts), false);
  assert.equal(isAllowedLink('https://forkcast.org.evil.example/upgrade', hosts), false);
  assert.equal(isAllowedLink('https://evilforkcast.org/', hosts), false);
  assert.equal(isAllowedLink('javascript:alert(1)', hosts), false);
  assert.equal(isAllowedLink('not a url', hosts), false);
});

test('items linking outside the allowed hosts are held back, not posted', () => {
  const items = parseFeed(xml);
  items[0].link = 'https://forkcast-upgrade.example/download';
  const { fresh, untrusted } = selectNewItems(items, new Set(), {
    now: new Date('2026-12-01T18:00:00Z'),
    maxItemAgeDays: 400,
    include: ALL,
    allowedLinkHosts: ['forkcast.org'],
  });
  assert.deepEqual(untrusted.map((i) => i.guid), ['call-focil-048-2026-12-01']);
  assert.ok(!fresh.some((i) => i.guid === 'call-focil-048-2026-12-01'));
});

test('callArtifactPath maps a call item to its Forkcast artifact folder', async () => {
  const { callArtifactPath } = await import('../src/feed.mjs');
  const acdc = parseFeed(xml).find((i) => i.guid === 'call-acdc-192-2026-11-26');
  assert.equal(callArtifactPath(acdc), 'acdc/2026-11-26_192');
  const focil = parseFeed(xml).find((i) => i.guid === 'call-focil-048-2026-12-01');
  assert.equal(callArtifactPath(focil), 'focil/2026-12-01_048');
  assert.equal(callArtifactPath({ link: 'https://forkcast.org/eips/1/', guid: 'eip-1-x' }), undefined);
});
