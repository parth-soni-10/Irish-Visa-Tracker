import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { buildWebhookPayload, sendAlert } from '../tools/alert-webhook.mjs';
import { getRequestId, logEvent, logRequest, withRequestId } from '../functions/monitoring.js';
import {
  formatMissingCompletedDay,
  stamp1gFinalAttemptReached,
  stamp1gIsStale,
  stamp1gLastVerified,
  stamp1gMissingCompletedDay,
  stamp1gMissingCompletedDays,
  stamp1gMissingDays
} from '../tools/dead-man.mjs';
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

test('Stamp 1G stays quiet for one carried day and alerts at two', () => {
  const rows = [
    { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-03', lag_days: 58 },
    { run_date: '2026-12-01', category: '1G', processing_date: '2026-10-03', lag_days: 59, carried_forward: true }
  ];
  const firstMissingDay = Date.parse('2026-12-01T18:10:00Z');
  const secondMissingDay = Date.parse('2026-12-02T18:10:00Z');
  const secondDayMidnight = Date.parse('2026-12-02T00:00:00Z');

  assert.equal(stamp1gLastVerified(rows), '2026-11-30');
  assert.equal(stamp1gMissingDays(rows, firstMissingDay), 1);
  assert.equal(stamp1gIsStale(rows, firstMissingDay), false);
  assert.equal(stamp1gMissingDays(rows, secondMissingDay), 2);
  assert.equal(stamp1gFinalAttemptReached(secondDayMidnight), false);
  assert.equal(stamp1gFinalAttemptReached(
    Date.parse('2026-12-02T18:09:00Z')), false);
  assert.equal(stamp1gIsStale(rows, secondDayMidnight), false);
  assert.equal(stamp1gFinalAttemptReached(secondMissingDay), true);
  assert.equal(stamp1gIsStale(rows, secondMissingDay), true);
});

test('Stamp 1G only trusts a real 1G row with a valid processing date', () => {
  const now = Date.parse('2026-12-02T18:10:00Z');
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
    { run_date: '2026-12-03', category: '1G', processing_date: '2026-10-04' }
  ];
  assert.equal(stamp1gLastVerified(future, now), '2026-11-30');
  assert.equal(stamp1gIsStale(future, now), true);
});

test('a completed UTC day with no observation is the day-level alert', () => {
  const rows = [
    { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-03' },
    { run_date: '2026-12-01', category: '1G', processing_date: '2026-10-03', carried_forward: true }
  ];
  const duringMissingDay = Date.parse('2026-12-01T23:59:00Z');
  const afterMissingDay = Date.parse('2026-12-02T00:17:00Z');
  const afterObservedYesterday = Date.parse('2026-12-03T00:17:00Z');

  // While the day is still running the workflow may yet observe it.
  assert.equal(stamp1gMissingCompletedDay(rows, duringMissingDay), null);
  // Once it has ended, the next probe names the missing day.
  assert.equal(stamp1gMissingCompletedDay(rows, afterMissingDay), '2026-12-01');
  assert.match(formatMissingCompletedDay(rows, afterMissingDay), /2026-12-01/);
  assert.equal(stamp1gMissingCompletedDay([], afterMissingDay), '2026-12-01');

  // A row for the new day must not hide the completed day that has none.
  const observedToday = [
    ...rows,
    { run_date: '2026-12-02', category: '1G', processing_date: '2026-10-04' }
  ];
  assert.equal(stamp1gMissingCompletedDay(observedToday, afterMissingDay), '2026-12-01');
  assert.match(formatMissingCompletedDay(observedToday, afterMissingDay), /2026-12-01/);

  // A later real day must not hide the earlier carried day. This is the
  // 2026-12-01 incident: 2026-12-02 was verified, but 12-01 still had only a
  // carried placeholder and must stay red.
  assert.deepEqual(stamp1gMissingCompletedDays(observedToday, afterObservedYesterday), ['2026-12-01']);
  assert.equal(stamp1gMissingCompletedDay(observedToday, afterObservedYesterday), '2026-12-01');
  assert.match(
    formatMissingCompletedDay(observedToday, afterObservedYesterday),
    /2026-12-01[\s\S]*later day does not clear/,
  );

  // The completed day itself needs a verified row; a carried row never does.
  const recovered = [
    ...observedToday,
    { run_date: '2026-12-01', category: '1G', processing_date: '2026-10-03' }
  ];
  for (const now of [afterMissingDay, afterObservedYesterday]) {
    assert.equal(stamp1gMissingCompletedDay(recovered, now), null);
    assert.equal(formatMissingCompletedDay(recovered, now), '');
  }
});

test("webhook payloads match the configured provider (+2 more)", async () => {
  await (async () => {
  assert.deepEqual(buildWebhookPayload('https://hooks.slack.com/services/x', 'down'), { text: 'down' });
  assert.deepEqual(buildWebhookPayload('https://discord.com/api/webhooks/x', 'down'), {
    content: 'down',
    username: 'Visa Decision Tracker'
  });
  assert.deepEqual(buildWebhookPayload('https://api.telegram.org/bot1/sendMessage?chat_id=42', 'down'), {
    chat_id: '42',
    text: 'down'
  });
  assert.deepEqual(buildWebhookPayload('https://alerts.example.test/hook', 'down'), { text: 'down' });
})();
  await (async () => {
  const result = await sendAlert('https://alerts.example.test/hook', 'down', {
    fetchImpl: async () => new Response('nope', { status: 500 })
  }).catch((error) => error);
  assert.match(String(result.message), /HTTP 500/);
})();
  await (async () => {
  // Scheduled work lives on GitHub: no Cloudflare Worker may come back without
  // a decision to spend cron, request and Logpush quota again.
  for (const file of ['monitoring/worker.js', 'monitoring/wrangler.toml']) {
    assert.equal(fs.existsSync(new URL('../' + file, import.meta.url)), false, file + ' must stay deleted');
  }
  const docs = await readFile(new URL('../docs/monitoring.md', import.meta.url), 'utf8');
  assert.doesNotMatch(docs, /npx wrangler deploy --config monitoring/);
  assert.match(docs, /There is no monitoring Worker/);
})();
});
