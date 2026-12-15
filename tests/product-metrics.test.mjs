import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { bucketVariant, computeProductMetrics, sampleSessions, weekOverWeek } from '../functions/_lib/http/_product-metrics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function event(session, name, time, source = 'web') {
  return { session_id: session, event: name, created_at: time, source };
}

test('the funnel measures recovery, abandonment and time to result', () => {
  const rows = [
    event('s1', 'search_started', '2026-12-05 10:00:00'),
    event('s1', 'application_search', '2026-12-05 10:00:20'),
    event('s2', 'search_started', '2026-12-05 10:01:00'),
    event('s2', 'search_no_result', '2026-12-05 10:01:10'),
    event('s2', 'application_search', '2026-12-05 10:02:00'),
    event('s3', 'search_started', '2026-12-05 10:03:00'),
    event('s4', 'search_started', '2026-12-05 10:04:00'),
    event('s4', 'search_no_result', '2026-12-05 10:04:10'),
    event('s1', 'alert_prompt_view', '2026-12-05 10:00:30', 'lookup_empty_a'),
    event('s2', 'alert_prompt_view', '2026-12-05 10:02:10', 'watch_notify_b'),
  ];
  const report = computeProductMetrics(rows);
  assert.equal(report.status, 'ok');
  assert.equal(report.sessions, 4);
  assert.equal(report.abandoned, 1);
  assert.equal(report.no_result_sessions, 2);
  assert.equal(report.recovered_no_result, 1);
  assert.equal(report.recovery_rate, 50);
  assert.equal(report.time_to_result.samples, 1);
  assert.equal(report.time_to_result.p50_seconds, 20);
  assert.equal(report.alert_prompt_variant.a, 1);
  assert.equal(report.alert_prompt_variant.b, 1);
});

test('the variant is stable and sessions sample deterministically', () => {
  assert.equal(bucketVariant('same-session'), bucketVariant('same-session'));
  assert.ok(['a', 'b'].includes(bucketVariant('same-session')));
  const rows = [{ session_id: 'one' }, { session_id: 'two' }, { session_id: 'three' }];
  assert.equal(sampleSessions(rows, 1).length, 3);
  assert.equal(sampleSessions(rows, 0).length, 0);
  assert.deepEqual(sampleSessions(rows, 0.5), sampleSessions(rows, 0.5));
});

test('a week-over-week drop is flagged only on a real baseline', () => {
  const report = weekOverWeek(
    { counts: { search_started: 5, application_search: 30 } },
    { counts: { search_started: 20, application_search: 32 } }
  );
  assert.ok(report.drops.some((row) => row.event === 'search_started'));
  assert.ok(!report.drops.some((row) => row.event === 'application_search'));
});

test('the status page shows an explicit unmeasured state', () => {
  const html = fs.readFileSync(path.join(ROOT, 'status.html'), 'utf8');
  assert.match(html, /id="product-metrics"/);
  assert.match(html, /id="product-metrics-summary"/);
  assert.match(html, /scripts\/product-metrics\.js/);
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'product-metrics.json'), 'utf8'));
  assert.equal(data.status, 'insufficient');
});
