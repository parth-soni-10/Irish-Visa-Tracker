import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runCanary } from '../tools/build/deploy-canary.mjs';

function fakeFetch(routes) {
  return async (url) => {
    const path = new URL(url).pathname;
    if (!(path in routes)) return new Response('missing', { status: 404 });
    const value = routes[path];
    if (value instanceof Response) return value;
    return new Response(typeof value === 'string' ? value : JSON.stringify(value), { status: 200 });
  };
}

const GOOD = {
  '/api/health': { build: { commit: 'abcdef1234567890' } },
  '/': '<!doctype html><title>Tracker</title><main><script src="/scripts/index-bundle.js?v=1"></script></main>',
  '/api/search': { modes: ['hybrid'] },
  '/data/data_manifest.json': { offices: [{ slug: 'dublin' }] },
  '/scripts/index-bundle.js': 'console.log(1)',
};

test('the canary passes a complete tree', async () => {
  const result = await runCanary({ baseUrl: 'https://test.example', expectCommit: 'abcdef123456', fetchImpl: fakeFetch(GOOD) });
  assert.equal(result.ok, true);
  assert.ok(result.checks.every((check) => check.ok));
});

test('the canary fails when a referenced asset is missing (half-built tree)', async () => {
  const routes = { ...GOOD };
  delete routes['/scripts/index-bundle.js'];
  const result = await runCanary({ baseUrl: 'https://test.example', fetchImpl: fakeFetch(routes) });
  assert.equal(result.ok, false);
  const asset = result.checks.find((check) => check.name === 'referenced asset');
  assert.equal(asset.ok, false);
  assert.match(asset.detail, /HTTP 404/);
});

test('the canary fails on the wrong build marker', async () => {
  const result = await runCanary({
    baseUrl: 'https://test.example',
    expectCommit: 'ffffffffffff',
    fetchImpl: fakeFetch(GOOD),
  });
  assert.equal(result.ok, false);
  assert.equal(result.checks.find((check) => check.name === 'build marker').ok, false);
});
