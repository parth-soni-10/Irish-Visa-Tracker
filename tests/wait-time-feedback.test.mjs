import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { calculateStats, MIN_SHARES, SHARE_LIMIT_PER_DAY, summarise } from '../functions/_lib/http/_wait-stats.js';

const read = (file) => fs.readFileSync(file, 'utf8');
const shares = [7, 7, 14, 21, 28, 35, 42, 49, 56, 63];

test('the median is the true middle for odd and even counts', () => {
  const odd = calculateStats([42, 7, 14, 21, 28]);
  assert.equal(odd.count, 5);
  assert.equal(odd.median, 21);
  assert.equal(odd.min, 7);
  assert.equal(odd.max, 42);

  const even = calculateStats([10, 20, 30, 40]);
  assert.equal(even.count, 4);
  assert.equal(even.median, 25);
  assert.equal(even.min, 10);
  assert.equal(even.max, 40);

  assert.equal(calculateStats([7, 8]).median, 7.5);
  assert.equal(calculateStats([]).median, null);
});

test('a group below the named minimum publishes no middle or range', () => {
  assert.equal(MIN_SHARES, 10);

  const few = summarise(shares.slice(0, MIN_SHARES - 1));
  assert.equal(few.status, 'few');
  assert.equal(few.count, 9);
  assert.equal(few.minimum, MIN_SHARES);
  assert.equal(few.median, null);
  assert.equal(few.min, null);
  assert.equal(few.max, null);

  const empty = summarise([]);
  assert.equal(empty.status, 'empty');
  assert.equal(empty.count, 0);
  assert.equal(empty.median, null);

  const enough = summarise(shares);
  assert.equal(enough.status, 'ok');
  assert.equal(enough.count, 10);
  assert.equal(enough.median, 31.5);
  assert.equal(enough.min, 7);
  assert.equal(enough.max, 63);
  assert.equal(enough.position, null);
});

test('the position counts below, same and above without losing a share', () => {
  const middle = summarise(shares, 14);
  assert.deepEqual(middle.position, { below: 2, same: 1, above: 7 });
  assert.equal(middle.position.below + middle.position.same + middle.position.above, middle.count);

  const fastest = summarise(shares, 7);
  assert.deepEqual(fastest.position, { below: 0, same: 2, above: 8 });

  const lowest = summarise(shares, 1);
  assert.deepEqual(lowest.position, { below: 0, same: 0, above: 10 });
});

test('the form panel and an office page return the same published figures', () => {
  const officeView = summarise(shares);
  const formView = summarise(shares, 35);
  for (const field of ['status', 'count', 'minimum', 'median', 'min', 'max']) {
    assert.deepEqual(formView[field], officeView[field], field);
  }
  assert.deepEqual(formView.position, { below: 5, same: 1, above: 4 });
});

test('the share wait is posted in the body and never put in a URL or title', () => {
  const client = read('scripts/wait-times.js');
  const server = read('functions/_lib/http/_wait-times.js');

  assert.match(client, /const COMPARE = API \+ '\/compare'/);
  assert.match(client, /method: 'POST'/);
  assert.match(client, /body: JSON\.stringify\(\{[\s\S]*?daysWaited: share\.daysWaited/);
  assert.doesNotMatch(client, /\?[^'"`\n]*daysWaited/);
  assert.doesNotMatch(client, /document\.title\s*=/);
  assert.doesNotMatch(client, /history\.(push|replace)State/);
  assert.doesNotMatch(client, /\b(location\.(href|assign|replace)|gtag|dataLayer|sendBeacon)\b/);
  assert.doesNotMatch(server, /searchParams\.get\(['"]daysWaited/);
  assert.match(server, /const body = parsed\.body \|\| \{\};/);
  assert.match(read('wait-times.html'), /<title>Community visa wait times/);
});

test('the page has loading, empty, few and failed states with a retry and remove', () => {
  const html = read('wait-times.html');
  const client = read('scripts/wait-times.js');

  assert.match(html, /id="wt-result"/);
  assert.match(html, /id="wt-retry"/);
  assert.match(html, /id="wt-remove"/);
  assert.match(html, /id="wt-result-body" aria-live="polite"/);
  assert.match(client, /Checking what other people shared/);
  assert.match(client, /No one has shared/);
  assert.match(client, /A small group cannot describe an office/);
  assert.match(client, /We could not load the shared numbers/);
  assert.match(client, /localStorage\.removeItem\(STORE_KEY\)/);
});

test('the office pages ask for and label community shares without mixing them', () => {
  const slugs = ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'];
  const officeScript = read('scripts/when-will-i-hear.js');
  for (const slug of slugs) {
    const html = read(`when-will-i-hear-${slug}.html`);
    assert.match(html, /data-community-wait/, `${slug} has no shared block`);
    assert.match(html, /What people shared/, `${slug} has no shared heading`);
    assert.match(html, /data-community-body/, `${slug} has no shared state container`);
    assert.match(html, /data-community-retry/, `${slug} has no retry`);
    assert.match(html, /official/i, `${slug} does not name the official figure`);
  }
  assert.match(officeScript, /office\.reference/, 'the shared block must keep the official figure separate');
  assert.match(officeScript, /not official/);
  assert.match(officeScript, /status !== 'ok'/, 'the office pages must use the same minimum gate');
  assert.match(officeScript, /summary\.median|picked\.median/);
  assert.match(read('functions/_lib/core/_router.js'), /WAIT_TIMES_COMPARE_PATH/);
});

test('one share per office per day is kept in the browser and checked on the server', () => {
  assert.equal(SHARE_LIMIT_PER_DAY, 1);
  const client = read('scripts/wait-times.js');
  const server = read('functions/_lib/http/_wait-times.js');

  assert.match(client, /const DAY_KEY = 'ivt-wait-share-day-v1'/);
  assert.match(client, /function sharedToday\(office\)/);
  assert.match(client, /if \(sharedToday\(data\.office\)\)/);
  assert.match(client, /markSharedToday\(data\.office\)/);
  assert.match(client, /The limit is one share per office per day\./);
  assert.match(client, /result\.code === 'already-shared-today'/);

  assert.match(server, /bucket: "wait-share-" \+ data\.office/);
  assert.match(server, /limit: SHARE_LIMIT_PER_DAY/);
  assert.match(server, /windowSeconds: 86400/);
  assert.match(server, /code: "already-shared-today"/);
  assert.match(server, /Try again tomorrow/);

  const page = read('wait-times.html');
  assert.match(page, /One share per office per day/);
  assert.match(page, /server checks the same rule/);
  assert.match(page, /The daily limit is per connection, not per person\./);
  const formAt = page.indexOf('id="wait-time-form"');
  const limitAt = page.indexOf('The daily limit is per connection, not per person.');
  assert.ok(formAt > -1 && limitAt > -1 && limitAt < formAt, 'the per-connection note sits above the share form');
});

test('the remove control says it clears the browser copy, not the total', () => {
  const client = read('scripts/wait-times.js');
  const page = read('wait-times.html');

  assert.match(client, /localStorage\.removeItem\(STORE_KEY\)/);
  assert.match(client, /Removed the saved copy from this browser\./);
  assert.match(client, /stays in the totals and cannot be taken back\./);
  assert.match(page, /“Remove saved share” deletes that browser copy, not the anonymous report already sent\./);
  assert.match(page, /The anonymous report already stored stays in the totals and cannot be taken back\./);
});

test('the minimum gate is named once and no page hard-codes its value', () => {
  const server = read('functions/_lib/http/_wait-stats.js');
  const form = read('scripts/wait-times.js');
  const office = read('scripts/when-will-i-hear.js');
  assert.match(server, /export const MIN_SHARES = 10;/);
  for (const source of [form, office]) {
    assert.doesNotMatch(source, /count\s*<\s*10|10\s+shares|minimum\s*=\s*10/);
    assert.match(source, /minimum/);
  }
});
