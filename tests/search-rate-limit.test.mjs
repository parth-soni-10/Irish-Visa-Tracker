import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequestPost } from '../functions/api/search.js';

function dbReturning(count) {
  return {
    prepare() {
      return {
        async run() { return { success: true }; },
        bind() { return this; },
        async first() { return { count }; },
        async all() { return { results: [] }; },
      };
    },
  };
}

test('search returns 429 with a retry hint when the client budget is exhausted', async () => {
  const request = new Request('https://tracker.test/api/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.9',
    },
    body: JSON.stringify({ query: '87153462', mode: 'fuzzy', limit: 5 }),
  });
  const response = await onRequestPost({
    request,
    env: { DB: dbReturning(500) },
  });
  assert.equal(response.status, 429);
  assert.match(response.headers.get('Cache-Control') || '', /no-store/);
  assert.ok(Number(response.headers.get('Retry-After')) >= 1);
  const body = await response.json();
  assert.match(body.error, /Too many searches/);
});
