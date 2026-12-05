import assert from 'node:assert/strict';
import { test } from 'node:test';

import { gateFailures, isAuthorizationError, metricStatusFor } from '../tools/cloudflare-analytics.mjs';

const good = {
  samples: 100,
  lcp_ms: 1000,
  lcp_p95_ms: 2000,
  inp_ms: 100,
  inp_p95_ms: 150,
  cls: 0,
  cls_p95: 0.05,
};

test('the field gate passes only when p75 and p95 are both Good', () => {
  assert.deepEqual(gateFailures([good], [good]), []);
  assert.equal(metricStatusFor(good, 'lcp_ms', 'p95'), 'good');
  assert.equal(metricStatusFor(good, 'cls', 'p95'), 'good');

  const tail = { ...good, lcp_p95_ms: 3000, inp_p95_ms: 300, cls_p95: 0.2 };
  const failures = gateFailures([tail], []);
  assert.equal(failures.length, 3);
  assert.deepEqual(failures.map((failure) => failure.metric).sort(), ['cls', 'inp_ms', 'lcp_ms']);
  assert.ok(failures.every((failure) => failure.percentile === 'p95' && failure.status !== 'good'));
});

test('a path tail fails even when its device p75 is green', () => {
  const path = { ...good, path: '/new-delhi-visa-decisions', device: 'mobile', lcp_p95_ms: 3200 };
  const failures = gateFailures([good], [path]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].scope, 'path');
  assert.equal(failures[0].path, '/new-delhi-visa-decisions');
  assert.equal(failures[0].metric, 'lcp_ms');
  assert.equal(failures[0].percentile, 'p95');
});

test('a missing tail quantile is unknown and fails, while a small sample is skipped', () => {
  const missing = { samples: 100, lcp_ms: 1000, inp_ms: 100, cls: 0 };
  const failures = gateFailures([missing], []);
  assert.equal(failures.length, 3);
  assert.ok(failures.every((failure) => failure.status === 'unknown' && failure.percentile === 'p95'));

  assert.deepEqual(gateFailures([{ ...missing, samples: 10 }], []), []);
});

test('the gated run fails when no path has enough sessions to judge', () => {
  const failures = gateFailures([good], [], { requirePaths: true });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].scope, 'path');
  assert.equal(failures[0].status, 'unknown');
  assert.match(failures[0].path, /enough sessions/);
  assert.deepEqual(gateFailures([good], [good], { requirePaths: true }), []);
});


test('an authorization error is a skip, not a gate failure', () => {
  assert.equal(isAuthorizationError('not authorized for that account'), true);
  assert.equal(isAuthorizationError('HTTP 403'), true);
  assert.equal(isAuthorizationError('network timeout'), false);
});
