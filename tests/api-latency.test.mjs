import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  apiLatency,
  percentile,
  recordApiMetric,
  trackedApiEndpoint,
} from '../functions/api-metrics.js';
import { latencyWindowDays } from '../functions/admin-api.js';

/** Stand-in for the SQL aggregate: counts and the nearest-rank p95 per
 *  endpoint, computed independently of the module under test. */
function aggregates(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.endpoint)) groups.set(row.endpoint, []);
    groups.get(row.endpoint).push(row);
  }
  return [...groups.entries()].map(([endpoint, group]) => {
    const durations = group.map((entry) => Number(entry.duration_ms)).sort((a, b) => a - b);
    const rank = Math.max(1, Math.ceil(0.95 * durations.length));
    return {
      endpoint,
      samples: durations.length,
      failures: group.filter((entry) => Number(entry.status) >= 400).length,
      max_ms: durations[durations.length - 1],
      p95_ms: durations[rank - 1],
    };
  });
}

function dbWithRows(rows) {
  const inserts = [];
  return {
    inserts,
    prepare(sql) {
      const statement = {
        args: [],
        bind(...values) {
          statement.args = values;
          return statement;
        },
        async run() {
          if (/INSERT INTO api_metrics/.test(sql)) inserts.push(statement.args);
          return { success: true, meta: { changes: 1 } };
        },
        async all() {
          if (/WITH windowed AS/.test(sql)) return { results: aggregates(rows) };
          return { results: [] };
        },
        async first() {
          return null;
        },
      };
      return statement;
    },
  };
}

test('only fixed /api paths are measured', () => {
  assert.equal(trackedApiEndpoint('/api/search/'), '/api/search');
  assert.equal(trackedApiEndpoint('/api/ADMIN/latency'), '/api/admin/latency');
  assert.equal(trackedApiEndpoint('/api/search?query=123'), '');
  assert.equal(trackedApiEndpoint('/data/embassy-new-delhi.json'), '');
  assert.equal(trackedApiEndpoint('/api/../../etc'), '');
});

test('every measured route gets a p95 and the worst route is named', async () => {
  const db = dbWithRows([
    { endpoint: '/api/search', status: 200, duration_ms: 100 },
    { endpoint: '/api/search', status: 200, duration_ms: 200 },
    { endpoint: '/api/search', status: 200, duration_ms: 300 },
    { endpoint: '/api/search', status: 500, duration_ms: 4000 },
    { endpoint: '/api/alerts/run', status: 200, duration_ms: 50 },
    { endpoint: '/api/alerts/run', status: 200, duration_ms: 60 },
  ]);
  const result = await apiLatency({ DB: db }, { windowDays: 7, targetMs: 1000 });

  assert.equal(result.configured, true);
  assert.equal(result.samples, 6);
  assert.equal(result.failures, 1);
  assert.equal(result.endpoints['/api/search'].samples, 4);
  assert.equal(result.endpoints['/api/search'].p95Ms, 4000);
  assert.equal(result.endpoints['/api/search'].withinTarget, false);
  assert.equal(result.endpoints['/api/alerts/run'].withinTarget, true);
  assert.equal(result.worst.endpoint, '/api/search');
});

test('a metric write rejects 404/405 and stores the fixed endpoint', async () => {
  const db = dbWithRows([]);
  const skipped = await recordApiMetric({ DB: db }, { endpoint: '/api/unknown', status: 404, durationMs: 5 });
  assert.equal(skipped.recorded, false);
  assert.equal(db.inserts.length, 0);

  const stored = await recordApiMetric({ DB: db }, { endpoint: '/api/search', status: 200, durationMs: 12 });
  assert.equal(stored.recorded, true);
  assert.deepEqual(db.inserts[0], ['/api/search', 200, 12]);
});

test('percentile keeps the nearest-rank definition', () => {
  assert.equal(percentile([1, 2, 3, 4], 95), 4);
  assert.equal(percentile([], 95), null);
});

test('the latency window is caller-bounded and defaults to seven days', () => {
  assert.equal(latencyWindowDays(null), 7);
  assert.equal(latencyWindowDays(''), 7);
  assert.equal(latencyWindowDays('0'), 7);
  assert.equal(latencyWindowDays('abc'), 7);
  assert.equal(latencyWindowDays('1'), 1);
  assert.equal(latencyWindowDays('3.6'), 4);
  assert.equal(latencyWindowDays('365'), 90);
});

test('a since window is echoed so the gate can judge one deploy', async () => {
  const db = dbWithRows([
    { endpoint: '/api/search', status: 200, duration_ms: 100 },
    { endpoint: '/api/search', status: 200, duration_ms: 200 },
  ]);
  const result = await apiLatency({ DB: db }, { since: '2026-12-04T00:00:00.000Z', targetMs: 1000 });
  assert.equal(result.since, '2026-12-04T00:00:00.000Z');
  assert.equal(result.samples, 2);
});
