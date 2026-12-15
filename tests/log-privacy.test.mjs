import assert from 'node:assert/strict';
import { test } from 'node:test';

import { logRequest } from '../functions/_lib/http/monitoring.js';

function capture(run) {
  const lines = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (line) => { lines.push(String(line)); };
  console.error = (line) => { lines.push(String(line)); };
  return Promise.resolve()
    .then(run)
    .finally(() => {
      console.log = originalLog;
      console.error = originalError;
    })
    .then(() => lines);
}

test('request logs carry the path, never the query string, client IP or body', async () => {
  const lines = await capture(() => logRequest({
    request: new Request('https://tracker.test/api/search?q=87153462&secret=top-secret', {
      method: 'POST',
      headers: {
        'CF-Connecting-IP': '203.0.113.9',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: '87153462', note: 'private note' }),
    }),
    response: new Response('server error', { status: 500 }),
    requestId: 'req-12345678',
    startedAt: Date.now(),
  }));

  const logged = lines.join('\n');
  assert.match(logged, /\/api\/search/);
  assert.ok(!logged.includes('87153462'), 'the query value must not be logged');
  assert.ok(!logged.includes('top-secret'), 'the query parameters must not be logged');
  assert.ok(!logged.includes('203.0.113.9'), 'the client IP must not be logged');
  assert.ok(!logged.includes('private note'), 'the request body must not be logged');
});

test('an error message keeps the URL but drops its query string', async () => {
  const lines = await capture(() => logRequest({
    request: new Request('https://tracker.test/api/search?q=87153462', { method: 'GET' }),
    response: new Response('error', { status: 500 }),
    requestId: 'req-87654321',
    startedAt: Date.now(),
    error: new Error('fetch failed for https://example.test/file?token=abc123'),
  }));
  const logged = lines.join('\n');
  assert.match(logged, /example\.test\/file/);
  assert.ok(!logged.includes('abc123'), 'the error log must not keep the query string');
});
