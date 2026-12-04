import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleClientError, sanitizePath } from '../functions/client-errors.js';
import { percentile, recordSearchMetric, searchLatency, clampDuration } from '../functions/api-metrics.js';

function metricDB() {
  const rows = { client_errors: [], api_metrics: [] };
  return {
    rows,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async run() {
          if (/INSERT INTO client_errors/.test(sql)) rows.client_errors.push(this.args);
          if (/INSERT INTO api_metrics/.test(sql)) rows.api_metrics.push(this.args);
          return { success: true };
        },
        async first() {
          if (/COUNT\(\*\) AS samples/.test(sql)) {
            const values = rows.api_metrics.map((row) => ({ status: row[1], duration: row[2] }));
            return {
              samples: values.length,
              failures: values.filter((row) => row.status >= 400).length
            };
          }
          return { count: 0 };
        },
        async all() {
          // The latency query aggregates and ranks per endpoint inside SQLite;
          // stand in for it with the same nearest-rank definition.
          if (/WITH windowed AS/.test(sql)) {
            const groups = new Map();
            for (const row of rows.api_metrics) {
              if (!groups.has(row[0])) groups.set(row[0], []);
              groups.get(row[0]).push(row);
            }
            return {
              results: [...groups.entries()].map(([endpoint, group]) => {
                const durations = group.map((row) => row[2]).sort((a, b) => a - b);
                const rank = Math.max(1, Math.ceil(0.95 * durations.length));
                return {
                  endpoint,
                  samples: durations.length,
                  failures: group.filter((row) => row[1] >= 400).length,
                  max_ms: durations[durations.length - 1],
                  p95_ms: durations[rank - 1]
                };
              })
            };
          }
          if (/SELECT kind, path, created_at FROM client_errors/.test(sql)) {
            return {
              results: rows.client_errors.map((row) => ({
                kind: row[0], path: row[1], created_at: '2026-11-28 00:00:00'
              }))
            };
          }
          return { results: [] };
        }
      };
    }
  };
}

function post(body) {
  return new Request('https://tracker.test/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test("client errors accept only the fixed vocabulary (+2 more)", async () => {
  await (async () => {
  const env = { DB: metricDB() };
  const accepted = await handleClientError(post({ kind: 'script_error', path: '/help?q=private' }), env);
  assert.equal(accepted.status, 202);
  assert.deepEqual(env.DB.rows.client_errors, [['script_error', '/help']]);

  const rejected = await handleClientError(post({ kind: 'free text', path: '/help' }), env);
  assert.equal(rejected.status, 400);
  assert.equal(env.DB.rows.client_errors.length, 1);
})();
  await (async () => {
  assert.equal(sanitizePath('/reports/new-delhi/2026-11-24?utm=1'), '/reports/new-delhi/2026-11-24');
  assert.equal(sanitizePath('/<script>'), '/');
  assert.equal(sanitizePath('https://elsewhere.test/private'), '/');
})();
  await (async () => {
  assert.equal(percentile([100, 200, 900], 95), 900);
  assert.equal(percentile([], 95), null);
  assert.equal(clampDuration(-10), 0);
  assert.equal(clampDuration(999999), 60000);
})();
});

test('search latency reports samples, failures, p95 and the target', async () => {
  const env = { DB: metricDB() };
  await recordSearchMetric(env, { status: 200, durationMs: 100 });
  await recordSearchMetric(env, { status: 200, durationMs: 200 });
  await recordSearchMetric(env, { status: 500, durationMs: 900 });
  const result = await searchLatency(env, { targetMs: 800 });
  assert.equal(result.samples, 3);
  assert.equal(result.failures, 1);
  assert.equal(result.p95Ms, 900);
  assert.equal(result.withinTarget, false);
  assert.match(result.note, /without query strings/);
});
