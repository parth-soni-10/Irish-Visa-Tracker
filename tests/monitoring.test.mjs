import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { getRequestId, logEvent, logRequest, withRequestId } from '../functions/_lib/http/monitoring.js';
import {
  formatStaleOffice,
  formatStaleStamp1G,
  officePublicationOverdue,
  officeWaitingOnPublication,
  staleOffices,
  waitingOnPublication,
  stamp1gIsStale,
  stamp1gLastVerified,
  stamp1gMissingCompletedDays,
  stamp1gMissingDays
} from '../tools/lib/dead-man.mjs';
test("structured logs are JSON and omit query strings (+2 more)", async () => {
  await (async () => {
  const originalLog = console.log;
  const lines = [];
  console.log = (line) => lines.push(line);
  try {
    logEvent('info', 'test_event', { route: '/api/health' });
    logRequest({
      request: new Request('https://tracker.test/api/search?q=private-value', { method: 'GET' }),
      response: new Response('{}', { status: 200 }),
      requestId: 'req-12345678',
      startedAt: Date.now() - 5
    });
  } finally {
    console.log = originalLog;
  }
  assert.equal(lines.length, 2);
  const first = JSON.parse(lines[0]);
  const second = JSON.parse(lines[1]);
  assert.equal(first.event, 'test_event');
  assert.equal(first.service, 'irish-visa-tracker');
  assert.equal(second.path, '/api/search');
  assert.equal(second.request_id, 'req-12345678');
  assert.doesNotMatch(lines[1], /private-value/);
})();
  await (async () => {
  const withRay = new Request('https://tracker.test/', { headers: { 'cf-ray': '8a1b2c3d4e5f-SIN' } });
  assert.equal(getRequestId(withRay), '8a1b2c3d4e5f-SIN');
  const withoutRay = new Request('https://tracker.test/');
  assert.match(getRequestId(withoutRay), /^[0-9a-f-]{36}$/);
})();
  await (async () => {
  const privateResponse = withRequestId(
    new Response('{}'),
    'req-12345678',
    new Request('https://tracker.test/api/alerts/run')
  );
  assert.equal(privateResponse.headers.get('Cache-Control'), 'no-store');

  const publicResponse = withRequestId(
    new Response('{}', { headers: { 'Cache-Control': 'public, max-age=3600' } }),
    'req-12345678',
    new Request('https://tracker.test/api/search')
  );
  assert.equal(publicResponse.headers.get('Cache-Control'), 'public, max-age=3600');
})();
});

test('an overdue report fails freshness even after a successful source read', () => {
  const now = Date.parse('2026-12-06T16:50:59.193Z');
  const overdue = {
    slug: 'new-delhi',
    name: 'New Delhi',
    report_date: '2026-12-03',
    due_at: '2026-12-04',
    overdue: true,
    publication_status: 'overdue',
    last_success_at: '2026-12-06T16:00:00.000Z',
    cadence_days: 3,
  };
  assert.deepEqual(staleOffices({ offices: [overdue] }, now).map((office) => office.slug), ['new-delhi']);
  assert.match(
    formatStaleOffice(overdue, now),
    /New Delhi: report 2026-12-03 overdue since 2026-12-04 \(last success 2026-12-06T16:00:00\.000Z\)/,
  );

  // A build made before the due date can still carry published/false. The
  // probe time, not the build-time flag, decides whether it is now overdue.
  const buildTimePublished = {
    ...overdue,
    due_at: '2026-12-04',
    overdue: false,
    publication_status: 'published',
  };
  assert.equal(officePublicationOverdue(buildTimePublished, now), true);
  assert.deepEqual(staleOffices({ offices: [buildTimePublished] }, now).map((office) => office.slug), ['new-delhi']);

  const current = { ...overdue, report_date: '2026-12-04', due_at: '2026-12-07', overdue: false, publication_status: 'published' };
  assert.deepEqual(staleOffices({ offices: [current] }, now), []);

  // The canonical status is authoritative when due_at is absent; the raw bool
  // is only a fallback for older payloads.
  const canonicalOnly = { ...overdue, due_at: '', overdue: false, publication_status: 'overdue' };
  assert.equal(officePublicationOverdue(canonicalOnly, now), true);

  // A snapshot office may have an old report_date and a raw overdue flag, but
  // its live source is not a dated publication and must not be called overdue.
  const snapshot = { ...overdue, slug: 'dublin', name: 'Dublin', snapshot: true, publication_status: 'snapshot' };
  assert.deepEqual(staleOffices({ offices: [snapshot] }, now), []);

  // A source error is not a missing dated report; its read-age path decides.
  const sourceError = { ...overdue, status: 'error', publication_status: 'error', due_at: '2026-12-01' };
  assert.equal(officePublicationOverdue(sourceError, now), false);

  const lateRead = { ...current, last_success_at: '2026-11-30T00:00:00.000Z' };
  assert.deepEqual(staleOffices({ offices: [lateRead] }, now).map((office) => office.slug), ['new-delhi']);
});

test('a readable source still serving its newest report waits on official publication', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const office = {
    slug: 'new-delhi',
    name: 'New Delhi',
    status: 'official',
    report_date: '2026-12-23',
    due_at: '2026-12-24',
    overdue: true,
    publication_status: 'overdue',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: '2026-12-28T08:49:00.000Z',
    cadence_days: 3,
  };
  const attempt = {
    stream: 'embassy-ingest',
    office: 'new-delhi',
    outcome: 'success',
    report_date: '2026-12-23',
    attempted_at: '2026-12-28T08:49:00.000Z',
  };
  const attempts = { offices: { 'embassy-ingest:new-delhi': attempt } };
  assert.equal(officeWaitingOnPublication(office, { attempt, now }), true);
  assert.deepEqual(waitingOnPublication({ offices: [office] }, now, { attempts }).map((o) => o.slug), ['new-delhi']);
  assert.deepEqual(staleOffices({ offices: [office] }, now, { attempts }), []);
  assert.match(formatStaleOffice(office, now, { attempt }), /waiting for the next official file/);

  // A failed ingest, a missing or different report file, an old read, and a
  // source error are real failures, not a wait on official publication.
  assert.equal(officeWaitingOnPublication(office, { attempt: { ...attempt, outcome: 'source_unavailable' }, now }), false);
  assert.deepEqual(staleOffices({ offices: [office] }, now, { attempts: { offices: { 'embassy-ingest:new-delhi': { ...attempt, outcome: 'source_unavailable' } } } }).map((o) => o.slug), ['new-delhi']);
  assert.equal(officeWaitingOnPublication(office, { attempt: { ...attempt, report_date: '2026-12-22' }, now }), false);
  assert.deepEqual(staleOffices({ offices: [office] }, now, { attempts: { offices: { 'embassy-ingest:new-delhi': { ...attempt, report_date: '2026-12-22' } } } }).map((o) => o.slug), ['new-delhi']);
  assert.equal(officeWaitingOnPublication({ ...office, last_read_at: '2026-12-22T00:00:00.000Z' }, { attempt, now }), false);
  assert.deepEqual(staleOffices({ offices: [{ ...office, last_read_at: '2026-12-22T00:00:00.000Z' }] }, now, { attempts }).map((o) => o.slug), ['new-delhi']);
  // A source error uses the existing read-age rule: an unreadable source older
  // than its cadence limit still fails, while a recent read is not called down.
  const errorOffice = {
    ...office,
    status: 'error',
    publication_status: 'error',
    operational_status: 'down',
    last_read_at: '2026-12-22T00:00:00.000Z',
  };
  assert.equal(officeWaitingOnPublication(errorOffice, { attempt, now }), false);
  assert.deepEqual(staleOffices({ offices: [errorOffice] }, now, { attempts }).map((o) => o.slug), ['new-delhi']);
});

test('an overdue report waits for the day\'s scrape before it fails', () => {
  // The 23 December 2026 06:17 probe: the 22 December New Delhi file was not on
  // the page during any 22 December scrape and had arrived overnight. The last
  // scrape attempt is still 22 December, so the probe must not call the
  // 21 December report overdue before the day's scrape has run.
  const waiting = {
    slug: 'new-delhi',
    name: 'New Delhi',
    report_date: '2026-12-21',
    due_at: '2026-12-22',
    overdue: true,
    publication_status: 'overdue',
    last_success_at: '2026-12-22T08:46:33.767Z',
    last_attempt_at: '2026-12-22T15:39:26.900Z',
    cadence_days: 3,
  };
  const beforeScrape = Date.parse('2026-12-23T06:17:00Z');
  assert.equal(officePublicationOverdue(waiting, beforeScrape), false);
  assert.deepEqual(staleOffices({ offices: [waiting] }, beforeScrape), []);

  // Once the 23 December scrape has run and still found no newer report, the
  // same record is really overdue and the monitor fails as before.
  const afterScrape = { ...waiting, last_attempt_at: '2026-12-23T08:49:16.874Z' };
  const later = Date.parse('2026-12-23T12:17:00Z');
  assert.equal(officePublicationOverdue(afterScrape, later), true);
  assert.deepEqual(staleOffices({ offices: [afterScrape] }, later).map((office) => office.slug), ['new-delhi']);

  // The scrape found the 22 December file: the due date moved to 24 December.
  const ingested = {
    ...afterScrape,
    report_date: '2026-12-22',
    due_at: '2026-12-24',
    overdue: false,
    publication_status: 'published',
  };
  assert.equal(officePublicationOverdue(ingested, later), false);

  // A report that was already overdue at the last scrape still fails at once;
  // only a report that became overdue since that scrape waits.
  const alreadyOverdue = { ...waiting, due_at: '2026-12-15' };
  assert.equal(officePublicationOverdue(alreadyOverdue, beforeScrape), true);
});

test('Stamp 1G tolerates the weekly gap between source updates', () => {
  const rows = [
    { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-03', lag_days: 58 },
    { run_date: '2026-12-01', category: '1G', processing_date: '2026-10-03', lag_days: 59, carried_forward: true }
  ];
  const firstMissingDay = Date.parse('2026-12-01T18:10:00Z');
  const weekend = Date.parse('2026-12-06T00:17:00Z');
  const eighthDay = Date.parse('2026-12-08T18:10:00Z');
  const ninthDay = Date.parse('2026-12-09T00:17:00Z');

  assert.equal(stamp1gLastVerified(rows), '2026-11-30');
  assert.equal(stamp1gMissingDays(rows, firstMissingDay), 1);
  assert.equal(stamp1gIsStale(rows, firstMissingDay), false);
  assert.equal(stamp1gMissingDays(rows, weekend), 6);
  assert.equal(stamp1gIsStale(rows, weekend), false);
  assert.equal(stamp1gMissingDays(rows, eighthDay), 8);
  assert.equal(stamp1gIsStale(rows, eighthDay), false);
  assert.equal(stamp1gMissingDays(rows, ninthDay), 9);
  assert.equal(stamp1gIsStale(rows, ninthDay), true);
});

test('Stamp 1G only trusts a real 1G row with a valid processing date', () => {
  const now = Date.parse('2026-12-09T18:10:00Z');
  const otherCategoryOnly = [
    { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-03' },
    { run_date: '2026-12-02', category: '4', processing_date: '2026-10-01' }
  ];
  assert.equal(stamp1gLastVerified(otherCategoryOnly, now), '2026-11-30');
  assert.equal(stamp1gIsStale(otherCategoryOnly, now), true);

  const malformed = [
    { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-03' },
    { run_date: '2026-12-02', category: '1G', processing_date: 'not-a-date' }
  ];
  assert.equal(stamp1gLastVerified(malformed, now), '2026-11-30');
  assert.equal(stamp1gIsStale(malformed, now), true);

  const future = [
    { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-03' },
    { run_date: '2026-12-10', category: '1G', processing_date: '2026-10-04' }
  ];
  assert.equal(stamp1gLastVerified(future, now), '2026-11-30');
  assert.equal(stamp1gIsStale(future, now), true);
});

test('carried-forward days are not a daily failure between weekly updates', () => {
  const rows = [
    { run_date: '2026-12-04', category: '1G', processing_date: '2026-10-03' },
    { run_date: '2026-12-05', category: '1G', processing_date: '2026-10-03', carried_forward: true },
    { run_date: '2026-12-06', category: '1G', processing_date: '2026-10-03', carried_forward: true }
  ];
  const weekendProbe = Date.parse('2026-12-06T07:46:00Z');
  const nextMonday = Date.parse('2026-12-07T18:10:00Z');
  const eighthDay = Date.parse('2026-12-12T18:10:00Z');
  const ninthDay = Date.parse('2026-12-13T00:17:00Z');

  assert.equal(stamp1gLastVerified(rows, weekendProbe), '2026-12-04');
  assert.equal(stamp1gMissingDays(rows, weekendProbe), 2);
  assert.equal(stamp1gIsStale(rows, weekendProbe), false);
  assert.equal(stamp1gIsStale(rows, nextMonday), false);
  assert.equal(stamp1gIsStale(rows, eighthDay), false);
  assert.equal(stamp1gIsStale(rows, ninthDay), true);
});

test('a ledger cannot excuse a history with no verified 1G read', () => {
  // Every row is an estimate copied from an older read, so the source was
  // never verified in this window.
  const rows = [
    { run_date: '2026-12-02', category: '1G', processing_date: '2026-10-03', carried_forward: true },
    { run_date: '2026-12-03', category: '1G', processing_date: '2026-10-03', carried_forward: true }
  ];
  const now = Date.parse('2026-12-20T18:10:00Z');
  const overdue = stamp1gMissingCompletedDays(rows, now);
  assert.ok(overdue.length > 0);
  // Reviewing every one of those days leaves no individual day missing...
  assert.deepEqual(stamp1gMissingCompletedDays(rows, now, { knownGaps: new Set(overdue) }), []);
  // ...but the stream never proved a read, so it still fails.
  assert.equal(stamp1gIsStale(rows, now, { knownGaps: new Set(overdue) }), true);

  // With one real read on record the same reviewed ledger stays quiet.
  const withRead = [
    { run_date: '2026-12-04', category: '1G', processing_date: '2026-10-03' },
    ...rows
  ];
  const daysWithRead = stamp1gMissingCompletedDays(withRead, now);
  assert.ok(daysWithRead.length > 0);
  assert.equal(stamp1gIsStale(withRead, now, { knownGaps: new Set(daysWithRead) }), false);
});

test('a failing source line names the readable office file and the blocked 1G attempt', () => {
  const now = Date.parse('2026-12-26T06:09:42Z');
  const newDelhiAttempt = JSON.parse(fs.readFileSync(
    new URL('./fixtures/monitor/new-delhi-ingest-attempt.json', import.meta.url), 'utf8'
  ));
  const stampAttempt = JSON.parse(fs.readFileSync(
    new URL('./fixtures/monitor/stamp-1g-ingest-attempt.json', import.meta.url), 'utf8'
  ));
  const office = {
    slug: 'new-delhi',
    name: 'New Delhi',
    report_date: '2026-12-23',
    due_at: '2026-12-24',
    overdue: true,
    publication_status: 'overdue',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_attempt_at: '2026-12-25T15:31:26.050Z',
    cadence_days: 3,
  };
  const officeLine = formatStaleOffice(office, now, { attempt: newDelhiAttempt });
  assert.match(officeLine, /New Delhi: report 2026-12-23 overdue since 2026-12-24/);
  assert.match(officeLine, /the source was readable at 2026-12-25T15:31:26\.109Z and still returned report 2026-12-23/);
  assert.match(officeLine, /waiting for the next official file/);
  assert.match(officeLine, /20261223_NDVO_Visa_Decisions\.ods/);

  // Keep the date check stable as the live Stamp 1G file grows.
  const rows = [{ run_date: '2026-12-15', category: '1G', processing_date: '2026-10-01' }];
  const stampLine = formatStaleStamp1G(rows, now, { attempt: stampAttempt });
  assert.match(stampLine, /Stamp 1G: last verified 2026-12-15, 11 day\(s\) without a verified observation/);
  assert.match(stampLine, /last attempt 2026-12-25T22:46:11\.031Z: skipped/);
  assert.match(stampLine, /HTTP 403 Cloudflare challenge/);
  assert.match(stampLine, /Save Page Now/);
  assert.match(stampLine, /check the page manually/);
});

test("scheduled work stays on GitHub (no monitoring Worker)", async () => {
  // Scheduled work lives on GitHub: no Cloudflare Worker may come back without
  // a decision to spend cron, request and Logpush quota again.
  for (const file of ['monitoring/worker.js', 'monitoring/wrangler.toml']) {
    assert.equal(fs.existsSync(new URL('../' + file, import.meta.url)), false, file + ' must stay deleted');
  }
  const docs = await readFile(new URL('../docs/monitoring.md', import.meta.url), 'utf8');
  assert.doesNotMatch(docs, /npx wrangler deploy --config monitoring/);
  assert.match(docs, /There is no monitoring Worker/);
});
