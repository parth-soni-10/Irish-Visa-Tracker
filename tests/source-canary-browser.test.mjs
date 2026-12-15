import test from 'node:test';
import assert from 'node:assert/strict';

import { browserFailures } from '../tools/qa/source-canary.mjs';

const office = (overrides = {}) => ({
  office: 'dublin',
  url: 'https://www.irishimmigration.ie/visa-decisions/',
  browser: { ok: true, status: 200 },
  ...overrides,
});

test('a browser check that loads the official page reports no failure', () => {
  assert.deepEqual(browserFailures({ results: [office()] }), []);
});

test('a browser check names the office, link and HTTP status when a page stops loading', () => {
  const failures = browserFailures({ results: [office({ browser: { ok: false, status: 503 } })] });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /dublin/);
  assert.match(failures[0], /https:\/\/www\.irishimmigration\.ie\/visa-decisions\//);
  assert.match(failures[0], /HTTP 503/);
});

test('a browser check names the error when no response arrives', () => {
  const failures = browserFailures({
    results: [office({ browser: { ok: false, error: 'net::ERR_NAME_NOT_RESOLVED' } })],
  });
  assert.match(failures[0], /net::ERR_NAME_NOT_RESOLVED/);
});

test('a run without a browser result does not report a browser failure', () => {
  assert.deepEqual(browserFailures({ results: [office({ browser: null })] }), []);
});
