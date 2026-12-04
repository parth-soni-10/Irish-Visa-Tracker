/**
 * Search latency alert tests.
 *
 *   node --test tests/latency-alert.test.mjs
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { evaluateLatency, formatLatencyAlert } from '../tools/latency-alert.mjs';

const sample = (overrides = {}) => ({
  configured: true,
  samples: 100,
  failures: 1,
  p95Ms: 750,
  targetMs: 1000,
  ...overrides,
});

test("a p95 above the target alerts (+2 more)", async () => {
  await (async () => {
  const result = evaluateLatency(sample({ p95Ms: 1200 }), 1000);
  assert.equal(result.alert, true);
  assert.equal(result.reason, 'above-target');
  assert.match(formatLatencyAlert(result, 'https://example.test'), /p95: 1200 ms/);
  assert.match(formatLatencyAlert(result, 'https://example.test'), /target: 1000 ms/);
})();
  await (async () => {
  assert.equal(evaluateLatency(sample({ p95Ms: 1000 }), 1000).alert, false);
  assert.equal(evaluateLatency(sample({ p95Ms: 999 }), 1000).alert, false);
  assert.equal(formatLatencyAlert(evaluateLatency(sample(), 1000)), '');
})();
  await (async () => {
  assert.equal(evaluateLatency({ configured: false }, 1000).reason, 'not-configured');
  assert.equal(evaluateLatency({ configured: true, samples: 0, p95Ms: null }, 1000).reason, 'no-samples');
  assert.equal(evaluateLatency(null, 1000).alert, false);
})();
});

test('the target is always a positive number', () => {
  assert.equal(evaluateLatency(sample({ p95Ms: 10 }), 0).targetMs, 1000);
  assert.equal(evaluateLatency(sample({ p95Ms: 10 }), 'nope').targetMs, 1000);
});

test('the alert names the slowest route when search is not it', () => {
  const other = evaluateLatency(sample({
    p95Ms: 1200,
    worst: { endpoint: '/api/alerts/run', p95Ms: 9000 },
  }), 1000);
  assert.match(
    formatLatencyAlert(other, 'https://example.test'),
    /slowest measured route: \/api\/alerts\/run p95 9000 ms/
  );

  const search = evaluateLatency(sample({
    p95Ms: 1200,
    worst: { endpoint: '/api/search', p95Ms: 1200 },
  }), 1000);
  assert.doesNotMatch(formatLatencyAlert(search, 'https://example.test'), /slowest measured route/);
});

test('a deploy window with too few samples is insufficient, not a breach', () => {
  const result = evaluateLatency({ configured: true, samples: 20, p95Ms: 4000, p99Ms: 6000, failures: 0, since: '2026-12-04T00:00:00.000Z' }, 1000);
  assert.equal(result.alert, false);
  assert.equal(result.reason, 'insufficient-samples');
});

test('the alert reports p99 and the deploy window', () => {
  const result = evaluateLatency({ configured: true, samples: 120, p95Ms: 1500, p99Ms: 4000, failures: 0, since: '2026-12-04T00:00:00.000Z' }, 1000);
  const message = formatLatencyAlert(result, 'https://example.test');
  assert.match(message, /p99: 4000 ms/);
  assert.match(message, /this deploy, from 2026-12-04T00:00:00.000Z/);
});
