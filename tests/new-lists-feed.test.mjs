import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildNewListsFeed, buildNewListsRss } from '../functions/_lib/content/new-lists-feed.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const freshness = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'freshness.json'), 'utf8'));

test('the feed has one item per office, newest first', () => {
  const feed = buildNewListsFeed(freshness, { baseUrl: 'https://example.test' });
  assert.equal(feed.entries.length, freshness.offices.length);
  const dates = feed.entries.map((entry) => entry.report_date);
  assert.deepEqual(dates, [...dates].sort().reverse());
  assert.equal(feed.newest_report_date, dates[0]);
});

test('each item carries the office, its report date, its count and a link to the office page', () => {
  const feed = buildNewListsFeed(freshness, { baseUrl: 'https://example.test' });
  for (const entry of feed.entries) {
    assert.ok(entry.office);
    assert.match(entry.report_date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Number.isFinite(entry.decisions) && entry.decisions > 0);
    assert.equal(entry.url, `https://example.test/${entry.slug}-visa-decisions`);
    assert.ok(fs.existsSync(path.join(ROOT, `${entry.slug}-visa-decisions.html`)),
      `${entry.slug} links to a page that exists`);
  }
});

test('the RSS document is well formed and lists the same items in the same order', () => {
  const feed = buildNewListsFeed(freshness, { baseUrl: 'https://example.test' });
  const rss = buildNewListsRss(feed);
  assert.match(rss, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(rss, /<rss version="2.0"/);
  assert.equal((rss.match(/<item>/g) || []).length, feed.entries.length);
  assert.match(rss, /<atom:link href="https:\/\/example\.test\/feed" rel="self"/);
  const titles = [...rss.matchAll(/<title>([^<]+)<\/title>/g)].map((match) => match[1])
    .slice(1); // drop the channel title
  assert.deepEqual(titles, feed.entries.map((entry) => `${entry.office}: ${entry.decisions.toLocaleString('en-IE')} decisions, report dated ${new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${entry.report_date}T00:00:00Z`))}`));
  for (const entry of feed.entries) {
    assert.ok(rss.includes(`<link>https://example.test/${entry.slug}-visa-decisions</link>`));
    assert.ok(rss.includes(`<category>${entry.office}</category>`));
  }
  assert.doesNotMatch(rss, /&(?!amp;|lt;|gt;|quot;|apos;|#)/);
});
