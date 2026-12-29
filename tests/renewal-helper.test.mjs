import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  buildRenewalHelper,
  renderRenewalHelperBlock,
  addDays,
  daysBetween,
  RENEWAL_RULE_DAYS,
  RENEWAL_RULE_URL,
  RENEWAL_TIMELINES_URL,
} from '../tools/build/renewal-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', name), 'utf8'));

const normalInput = () => ({
  stampRows: [{
    run_date: '2026-12-26', run_time: '08:27:05', category: '1G',
    processing_date: '2026-10-16', lag_days: 71,
  }],
  permitRows: [{
    run_date: '2026-12-27', run_time: '08:55:15', category: 'Renewals',
    processing_date: '2026-12-01', lag_days: 26,
  }],
  irpQueue: { as_of: '2026-12-14', fetched_at: '2026-12-14T16:37:27.376Z' },
  streamFreshness: {
    streams: [{
      id: 'stamp-1g', last_attempt_at: '2026-12-27T11:55:49.101Z',
      last_success_at: '2026-12-26T08:27:05.000Z', last_outcome: 'skipped',
      last_reason: 'the live page answered HTTP 403 Cloudflare challenge',
    }],
  },
  now: new Date('2026-12-27T12:00:00Z'),
});

test('renewal helper adds the 12-week rule to the newest real queue dates', () => {
  const result = buildRenewalHelper(normalInput());
  assert.equal(RENEWAL_RULE_DAYS, 84);
  assert.equal(addDays('2026-12-01', 84), '2027-02-23');
  assert.equal(addDays('2026-10-16', 84), '2027-01-08');
  assert.equal(daysBetween('2026-12-27', '2026-12-27'), 0);
  assert.equal(result.status, 'ok');
  assert.equal(result.submitBy, '2027-02-23');
  assert.equal(result.newestQueueDate, '2026-12-01');
  assert.equal(result.newestCheck, '2026-12-27');
  assert.equal(result.queues.find((queue) => queue.key === 'stamp1g').submitBy, '2027-01-08');
  assert.equal(result.sourceBlocked, true);
  const html = renderRenewalHelperBlock(result);
  assert.match(html, /Estimated submit-by date:/);
  assert.match(html, /23 February 2027/);
  assert.match(html, /8 January 2027/);
  assert.match(html, /not an official/);
  assert.match(html, /HTTP 403/);
  assert.match(html, /last really saw the page on <strong>26 December 2026/);
  assert.match(html, /full queue snapshot is from 14 December 2026/);
  assert.match(html, /not an approval rate/);
});

test('renewal helper matches the real committed queue data', () => {
  const stampRows = readJson('stamp_1g.json');
  const permitRows = readJson('work_permits.json');
  const streamFreshness = readJson('stream-freshness.json');
  const latestReal = (rows, match) => rows
    .filter((row) => row && !row.carried_forward && match(row.category))
    .sort((a, b) => `${a.run_date}T${a.run_time || '00:00:00'}`.localeCompare(`${b.run_date}T${b.run_time || '00:00:00'}`))
    .pop();
  const stamp = latestReal(stampRows, (category) => String(category || '').trim().toUpperCase() === '1G');
  const permit = latestReal(permitRows, (category) => String(category || '').trim().toLowerCase() === 'renewals');
  assert.ok(stamp && permit, 'real queue rows must exist');
  const stampQueue = String(stamp.processing_date).slice(0, 10);
  const permitQueue = String(permit.processing_date).slice(0, 10);
  const newestCheck = [stamp.run_date, permit.run_date].sort().pop();
  const newestQueue = [stampQueue, permitQueue].sort().pop();
  const stampStream = (streamFreshness.streams || []).find((stream) => stream && stream.id === 'stamp-1g');
  const expectedBlocked = /HTTP 403|HTTP status=403|Cloudflare challenge|cf-mitigated: challenge/i.test(
    String((stampStream && (stampStream.last_reason || stampStream.failure_reason)) || ''),
  );
  const result = buildRenewalHelper({
    stampRows,
    permitRows,
    irpQueue: readJson('irp_queues.json'),
    streamFreshness,
    now: new Date(`${newestCheck}T12:00:00Z`),
  });
  assert.equal(result.status, 'ok');
  assert.equal(result.stamp1g.queueDate, stampQueue);
  assert.equal(result.permitRenewals.queueDate, permitQueue);
  assert.equal(result.submitBy, addDays(newestQueue, RENEWAL_RULE_DAYS));
  assert.equal(result.newestCheck, newestCheck);
  assert.equal(result.sourceBlocked, expectedBlocked);
});

test('renewal helper invents no date when there is no fresh source', () => {
  const result = buildRenewalHelper({
    stampRows: [],
    permitRows: [],
    irpQueue: null,
    streamFreshness: { streams: [{ id: 'stamp-1g', last_outcome: 'skipped', last_reason: 'HTTP 403' }] },
    now: new Date('2026-12-27T12:00:00Z'),
  });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.submitBy, '');
  assert.equal(result.newestQueueDate, '');
  const html = renderRenewalHelperBlock(result);
  assert.match(html, /No submit-by date is shown/);
  assert.match(html, /does not invent a date/);
  assert.match(html, /HTTP 403/);
  assert.doesNotMatch(html, /Estimated submit-by date:/);
  assert.doesNotMatch(html, /<time datetime=/);
});

test('renewal helper flags an old source date and shows no current estimate', () => {
  const input = normalInput();
  input.stampRows[0].run_date = '2026-11-01';
  input.permitRows[0].run_date = '2026-11-02';
  const result = buildRenewalHelper(input);
  assert.equal(result.status, 'stale');
  assert.equal(result.submitBy, '');
  assert.equal(result.ageDays, 55);
  assert.equal(result.newestCheck, '2026-11-02');
  const html = renderRenewalHelperBlock(result);
  assert.match(html, /No current submit-by date is shown/);
  assert.match(html, /55 days old/);
  assert.match(html, /2 November 2026/);
  assert.match(html, /will not invent a newer date/);
  assert.doesNotMatch(html, /Estimated submit-by date:/);
  assert.doesNotMatch(html, /<time datetime=/);
});

test('the Stamp 1G page carries the rule and official source links in page text', () => {
  const html = fs.readFileSync(path.join(ROOT, 'stamp-1g-processing-dates.html'), 'utf8');
  assert.ok(html.includes('up to 12 weeks before its expiry date'));
  assert.ok(html.includes('up to 12 weeks after expiry'));
  assert.ok(html.includes(`href="${RENEWAL_RULE_URL}"`));
  assert.ok(html.includes(`href="${RENEWAL_TIMELINES_URL}"`));
  assert.match(html, /id="renewal-helper"[^>]*data-renewal-helper/);
  assert.match(html, /not an approval rate/);
  assert.doesNotMatch(html, /queue\.as_of \|\| new Date\(\)/);
});
