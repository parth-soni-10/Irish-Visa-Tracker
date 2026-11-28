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

test('a p95 above the target alerts', () => {
  const result = evaluateLatency(sample({ p95Ms: 1200 }), 1000);
  assert.equal(result.alert, true);
  assert.equal(result.reason, 'above-target');
  assert.match(formatLatencyAlert(result, 'https://example.test'), /p95: 1200 ms/);
  assert.match(formatLatencyAlert(result, 'https://example.test'), /target: 1000 ms/);
});

test('a p95 equal to or below the target does not alert', () => {
  assert.equal(evaluateLatency(sample({ p95Ms: 1000 }), 1000).alert, false);
  assert.equal(evaluateLatency(sample({ p95Ms: 999 }), 1000).alert, false);
  assert.equal(formatLatencyAlert(evaluateLatency(sample(), 1000)), '');
});

test('missing configuration or samples is a skip, not a latency failure', () => {
  assert.equal(evaluateLatency({ configured: false }, 1000).reason, 'not-configured');
  assert.equal(evaluateLatency({ configured: true, samples: 0, p95Ms: null }, 1000).reason, 'no-samples');
  assert.equal(evaluateLatency(null, 1000).alert, false);
});

test('the target is always a positive number', () => {
  assert.equal(evaluateLatency(sample({ p95Ms: 10 }), 0).targetMs, 1000);
  assert.equal(evaluateLatency(sample({ p95Ms: 10 }), 'nope').targetMs, 1000);
});
