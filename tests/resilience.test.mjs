import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { onRequestPost as askPost } from '../functions/api/ask.js';
import { onRequestPost as searchPost, __searchInternals } from '../functions/api/search.js';
import { checkRateLimit } from '../functions/_lib/data/rate-limit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function indexedEnv() {
  return {
    DB: { prepare() { return { bind() { return this; }, async run() {}, async first() { return { count: 1 }; } }; } },
    ASSETS: {
      async fetch(request) {
        const relative = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ''));
        if (['data/search_index.json', 'data/data_manifest.json', 'data/freshness.json', 'data/reports/index.json'].includes(relative)) {
          return new Response(fs.readFileSync(path.join(ROOT, relative)), { status: 200 });
        }
        return new Response('missing', { status: 404 });
      },
    },
  };
}

function post(pathname, body, headers = {}) {
  return new Request(`https://tracker.test${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('an unavailable data layer returns JSON quickly, not a hang or HTML', async () => {
  __searchInternals.resetCache();
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const ask = await askPost({
      request: post('/api/ask', { question: 'approved decisions in Dublin' }),
      env: { ASSETS: { async fetch() { throw new Error('assets down'); } } },
    });
    assert.equal(ask.status, 503);
    assert.match(ask.headers.get('Content-Type') || '', /application\/json/);
    const body = await ask.json();
    assert.equal(body.error, 'Search data unavailable');

    const search = await searchPost({
      request: post('/api/search', { query: '86826162' }),
      env: { ASSETS: { async fetch() { throw new Error('assets down'); } } },
    });
    assert.equal(search.status, 200);
    assert.match(search.headers.get('Content-Type') || '', /application\/json/);
    const searchBody = await search.json();
    assert.equal(searchBody.success, true);
    assert.ok(Array.isArray(searchBody.results));
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('the number-lookup cache key ignores transport headers', async () => {
  __searchInternals.resetCache();
  const keys = [];
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put(key) { keys.push(key.url || String(key)); },
      async delete() {},
    },
  };
  try {
    const env = indexedEnv();
    const body = { query: '86826162', limit: 5 };
    for (const headers of [
      { 'X-Forwarded-Host': 'evil.example', Origin: 'https://evil.example', Cookie: 'a=b' },
      { 'X-Forwarded-Host': 'other.example', Origin: 'https://other.example', 'CF-Connecting-IP': '203.0.113.9' },
    ]) {
      const response = await searchPost({ request: post('/api/search', body, headers), env });
      assert.equal(response.status, 200);
      await response.text();
    }
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1], 'transport headers must not change the cache key');

    await searchPost({ request: post('/api/search', { query: '86826163', limit: 5 }), env }).then((response) => response.text());
    assert.notEqual(keys[2], keys[0], 'a different number gets its own key');
  } finally {
    delete globalThis.caches;
  }
});

test('a D1 outage degrades the rate limiter instead of blocking search', async () => {
  const outageDb = {
    prepare() { throw new Error('D1 unavailable'); },
  };
  const rate = await checkRateLimit({ DB: outageDb }, { bucket: 'search', subject: 'test', limit: 10 });
  assert.equal(rate.allowed, true);
  assert.equal(rate.durable, false);

  __searchInternals.resetCache();
  const response = await searchPost({
    request: post('/api/search', { query: '86826162' }),
    env: indexedEnv(),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
});
