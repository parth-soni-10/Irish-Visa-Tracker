import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import monitor from '../monitoring/worker.js';
import { buildWebhookPayload, sendAlert } from '../tools/alert-webhook.mjs';
import { getRequestId, logEvent, logRequest, withRequestId } from '../functions/monitoring.js';
import {
  officeLimitDays,
  staleOffices,
  stamp1gFinalAttemptReached,
  stamp1gIsStale,
  stamp1gLastVerified,
  stamp1gMissingDays
} from '../tools/dead-man.mjs';

function stamp1GRowsAgo(days) {
  const runDate = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  return [{ run_date: runDate, category: '1G', processing_date: '2026-10-01', lag_days: 1 }];
}

test('the scrape workflow is the only scheduled retention trigger', async () => {
  const [config, worker, docs, heartbeat] = await Promise.all([
    readFile(new URL('../monitoring/wrangler.toml', import.meta.url), 'utf8'),
    readFile(new URL('../monitoring/worker.js', import.meta.url), 'utf8'),
    readFile(new URL('../docs/monitoring.md', import.meta.url), 'utf8'),
    readFile(new URL('../tools/dispatch-heartbeat.mjs', import.meta.url), 'utf8')
  ]);
  assert.doesNotMatch(config, /^\s*"0 7 \* \* \*"\s*,?/m);
  assert.doesNotMatch(config, /retention purge/i);
  assert.doesNotMatch(worker, /RETENTION_CRON|\/api\/admin\/retention|retention purge/);
  assert.doesNotMatch(heartbeat, /\/api\/admin\/retention/);
  assert.match(worker, /const ALERTS_CRON = '15 \* \* \* \*';/);
  assert.match(config, /"15 \* \* \* \*"\s*,?\s+#/);
  assert.match(docs, /configured but not deployed/);
});

test('the Worker does not dispatch the 1G workflow', async () => {
  const [config, worker, heartbeat] = await Promise.all([
    readFile(new URL('../monitoring/wrangler.toml', import.meta.url), 'utf8'),
    readFile(new URL('../monitoring/worker.js', import.meta.url), 'utf8'),
    readFile(new URL('../tools/dispatch-heartbeat.mjs', import.meta.url), 'utf8')
  ]);
  assert.doesNotMatch(config, /^\s*"30 17 \* \* \*"\s*,?/m);
  assert.doesNotMatch(worker, /TRACK_1G_CRON|track_1g\.yml/);
  assert.doesNotMatch(heartbeat, /track_1g\.yml/);
});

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

test('monitor alerts when two consecutive Stamp 1G days have no verified read', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T18:10:00Z') });
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url) === 'https://tracker.test/api/health') {
      return new Response(JSON.stringify({
        status: 'healthy',
        services: { database: 'healthy', storage: 'healthy' }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url) === 'https://tracker.test/data/freshness.json') {
      return new Response(JSON.stringify({
        generated_at: new Date().toISOString(),
        offices: [{
          slug: 'new-delhi',
          name: 'New Delhi',
          cadence_days: 3,
          last_success_at: new Date().toISOString()
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url) === 'https://tracker.test/data/stamp_1g.json') {
      return new Response(JSON.stringify(stamp1GRowsAgo(2)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (String(url) === 'https://tracker.test/data/stream-freshness.json') {
      return new Response(JSON.stringify({ generated_at: new Date().toISOString(), streams: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('{}', { status: 200 });
  };
  try {
    const result = await monitor.scheduled({ cron: '*/10 * * * *' }, {
      APP_BASE_URL: 'https://tracker.test',
      ALERT_WEBHOOK_URL: 'https://alerts.example.test/hook'
    });
    assert.equal(result.ok, false);
    assert.equal(result.stamp_1g.ok, false);
    assert.match(result.stamp_1g.message, /Stamp 1G: last verified/);
    assert.ok(urls.includes('https://alerts.example.test/hook'));
  } finally {
    globalThis.fetch = originalFetch;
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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url) === 'https://tracker.test/api/health') {
      return new Response(JSON.stringify({
        status: 'healthy',
        services: { database: 'healthy', storage: 'healthy' },
        commit: 'abc123'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url) === 'https://tracker.test/data/freshness.json') {
      return new Response(JSON.stringify({
        generated_at: new Date().toISOString(),
        offices: [{
          slug: 'new-delhi',
          name: 'New Delhi',
          cadence_days: 3,
          last_success_at: new Date(Date.now() - 86400000).toISOString()
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url) === 'https://tracker.test/data/stamp_1g.json') {
      return new Response(JSON.stringify(stamp1GRowsAgo(0)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (String(url) === 'https://tracker.test/data/stream-freshness.json') {
      return new Response(JSON.stringify({ generated_at: new Date().toISOString(), streams: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  try {
    const result = await monitor.scheduled({ cron: '*/10 * * * *' }, {
      APP_BASE_URL: 'https://tracker.test'
    });
    assert.equal(result.ok, true);
    assert.equal(result.status_code, 200);
    assert.equal(result.commit, 'abc123');
  } finally {
    globalThis.fetch = originalFetch;
  }
})();
  await (async () => {
  const now = Date.now();
  const stale = staleOffices({
    offices: [
      { slug: 'old', cadence_days: 3, last_success_at: new Date(now - 5 * 86400000).toISOString() },
      { slug: 'fresh', cadence_days: 3, last_success_at: new Date(now - 2 * 86400000).toISOString() },
      { slug: 'unknown', cadence_days: 7 }
    ]
  }, now);
  assert.deepEqual(stale.map((office) => office.slug), ['old', 'unknown']);
  assert.equal(officeLimitDays({ cadence_days: 3 }), 4);
  assert.equal(officeLimitDays({}), 8);
})();
  await (async () => {
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url) === 'https://tracker.test/data/freshness.json') {
      return new Response(JSON.stringify({
        generated_at: new Date().toISOString(),
        offices: [{
          slug: 'new-delhi',
          name: 'New Delhi',
          cadence_days: 3,
          last_success_at: new Date(Date.now() - 7 * 86400000).toISOString()
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url) === 'https://tracker.test/api/health') {
      return new Response(JSON.stringify({
        status: 'healthy',
        services: { database: 'healthy', storage: 'healthy' }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url) === 'https://tracker.test/data/stamp_1g.json') {
      return new Response(JSON.stringify(stamp1GRowsAgo(0)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (String(url) === 'https://tracker.test/data/stream-freshness.json') {
      return new Response(JSON.stringify({ generated_at: new Date().toISOString(), streams: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('{}', { status: 200 });
  };
  try {
    const result = await monitor.scheduled({ cron: '*/10 * * * *' }, {
      APP_BASE_URL: 'https://tracker.test',
      ALERT_WEBHOOK_URL: 'https://alerts.example.test/hook'
    });
    assert.equal(result.ok, false);
    assert.equal(result.freshness.stale.length, 1);
    assert.ok(urls.includes('https://alerts.example.test/hook'));
  } finally {
    globalThis.fetch = originalFetch;
  }
})();
  await (async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(null, { status: 204 });
  };
  try {
    const result = await monitor.scheduled({ cron: '30 6 * * 1-5' }, {
      GITHUB_DISPATCH_TOKEN: 'fixture-token',
      GITHUB_REPO: 'owner/repo'
    });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /actions\/workflows\/scrape\.yml\/dispatches$/);
    assert.equal(calls[0].options.method, 'POST');
    assert.match(calls[0].options.headers.Authorization, /fixture-token/);
    assert.deepEqual(JSON.parse(calls[0].options.body), { ref: 'main', inputs: { confirm: 'run' } });
  } finally {
    globalThis.fetch = originalFetch;
  }
})();
});
