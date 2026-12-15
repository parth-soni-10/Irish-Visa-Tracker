import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clsElementRows, deployAttribution, deployGateOutcome, deployWindow, fieldSnapshotName, gateFailures, isAuthorizationError, metricStatusFor, readErrorOutcome } from '../tools/ops/cloudflare-analytics.mjs';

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

test('a path with no interaction is not gated for INP but a path with one is', () => {
  // A content page with sessions but no interaction has no INP observation.
  const contentPage = { ...good, path: '/dublin-visa-decisions', device: 'mobile', inp_ms: null, inp_p95_ms: null };
  const noInteractions = new Set();
  assert.deepEqual(
    gateFailures([good], [contentPage], { interactionPaths: noInteractions }),
    []
  );

  // The same row still fails when an interaction was recorded, or when the
  // interaction breakdown is unavailable and the strict rule applies.
  const withInteraction = new Set(['/dublin-visa-decisions|mobile']);
  const failures = gateFailures([good], [contentPage], { interactionPaths: withInteraction });
  assert.equal(failures.length, 2);
  assert.ok(failures.every((failure) => failure.metric === 'inp_ms' && failure.status === 'unknown'));
  assert.equal(gateFailures([good], [contentPage]).length, 2);

  // LCP and CLS on the same path are still gated.
  const shifted = { ...contentPage, cls_p95: 0.3 };
  const clsFailure = gateFailures([good], [shifted], { interactionPaths: noInteractions });
  assert.equal(clsFailure.length, 1);
  assert.equal(clsFailure[0].metric, 'cls');
});

test('the gated run fails when no path has enough sessions to judge', () => {
  const failures = gateFailures([good], [], { requirePaths: true });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].scope, 'path');
  assert.equal(failures[0].status, 'unknown');
  assert.match(failures[0].path, /enough sessions/);
  assert.deepEqual(gateFailures([good], [good], { requirePaths: true }), []);
});


test('an authorization error fails the read instead of reading as Good', () => {
  assert.equal(isAuthorizationError('not authorized for that account'), true);
  assert.equal(isAuthorizationError('HTTP 403'), true);
  assert.equal(isAuthorizationError('network timeout'), false);

  // A present token that cannot read the dataset must fail the run: a skipped
  // or exit-0 read is indistinguishable from a deploy that passed the gate.
  const unauthorized = readErrorOutcome(new Error('not authorized for that account'));
  assert.equal(unauthorized.auth, true);
  assert.equal(unauthorized.skipped, false);
  assert.equal(unauthorized.exitCode, 1);
  assert.match(unauthorized.summary, /credential error fails the gate/);
  assert.equal(readErrorOutcome(new Error('HTTP 403')).exitCode, 1);

  const network = readErrorOutcome(new Error('network timeout'));
  assert.equal(network.auth, false);
  assert.equal(network.exitCode, 1);
});

test('the CLS element table names the culprit element, device and quantiles', () => {
  const rows = clsElementRows([
    {
      count: 53,
      dimensions: { cumulativeLayoutShiftElement: '#tab-body', deviceType: 'mobile' },
      quantiles: { cumulativeLayoutShiftP75: 0.2164, cumulativeLayoutShiftP95: 0.229, cumulativeLayoutShiftP99: 0.506 },
    },
    { count: 2, dimensions: null, quantiles: null },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    element: '#tab-body',
    device: 'mobile',
    samples: 53,
    cls: 0.216,
    cls_p95: 0.229,
    cls_p99: 0.506,
  });
  assert.deepEqual(rows[1], { element: 'unknown', device: 'unknown', samples: 2, cls: null, cls_p95: null, cls_p99: null });
  assert.deepEqual(clsElementRows(), []);
  assert.deepEqual(clsElementRows(null), []);
});

test('the field snapshot name is portable for Windows and artifact uploads', () => {
  assert.equal(fieldSnapshotName('2026-12-03'), 'field-2026-12-03.json');
  const fromTimestamp = fieldSnapshotName('2026-12-05T20:44:45.854Z');
  assert.equal(fromTimestamp, 'field-2026-12-05T20-44-45.854Z.json');
  assert.equal(fromTimestamp.includes(':'), false);
  assert.equal(fieldSnapshotName(undefined), 'field-window.json');
  assert.equal(fieldSnapshotName('2026-12-03', 'deploy'), 'field-deploy-2026-12-03.json');
});

test('the deploy window starts at the live build and stops at the RUM lag', () => {
  const onDeployDay = deployWindow({
    builtAt: '2026-12-05T22:48:38.820Z',
    commit: '92d145edd43370065797ae501e916af667d103a6',
    today: new Date('2026-12-06T06:17:00Z'),
  });
  assert.deepEqual(onDeployDay, {
    since: '2026-12-05',
    until: '2026-12-05',
    // The gate stops at today - 2 days, so 7 December (deploy + 2) still has an
    // empty window and 8 December is the first day that can judge the build.
    readyOn: '2026-12-08',
    commit: '92d145edd43370065797ae501e916af667d103a6',
    finalized: false,
  });

  // Two days later the build has one completed day of final rows.
  const finalized = deployWindow({ builtAt: '2026-12-05T22:48:38.820Z', today: new Date('2026-12-08T06:17:00Z') });
  assert.equal(finalized.since, '2026-12-05');
  assert.equal(finalized.until, '2026-12-06');
  assert.equal(finalized.readyOn, '2026-12-08');
  assert.equal(finalized.finalized, true);

  // The date the report names is the first one whose window is not empty.
  const onReadyDay = deployWindow({
    builtAt: '2026-12-05T22:48:38.820Z',
    today: new Date(`${onDeployDay.readyOn}T06:17:00Z`),
  });
  assert.equal(onReadyDay.finalized, true);
  assert.equal(onReadyDay.until, '2026-12-06');

  assert.equal(deployWindow({ builtAt: '' }), null);
  assert.equal(deployWindow({ builtAt: 'not-a-date' }), null);
});

test('the field gate judges the live build window, not a trailing week', () => {
  // No marker: the build cannot be named, so an unjudged build fails.
  const unknown = deployGateOutcome({ available: false });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.exitCode, 1);
  assert.match(unknown.text, /UNKNOWN/);
  assert.match(unknown.text, /build-info\.json/);

  // A build younger than the RUM lag is unmeasured, not red and not green.
  const young = deployGateOutcome({ finalized: false, since: '2026-12-06', readyOn: '2026-12-09', commit: '67874220abcdef' });
  assert.equal(young.status, 'unmeasured');
  assert.equal(young.exitCode, 0);
  assert.match(young.text, /UNMEASURED/);
  assert.match(young.text, /2026-12-09/);
  assert.match(young.text, /6787422/);

  // Final rows but under the sample floor: still no verdict.
  const quiet = deployGateOutcome({ measured: false, since: '2026-12-01', until: '2026-12-05' });
  assert.equal(quiet.status, 'unmeasured');
  assert.equal(quiet.exitCode, 0);
  assert.match(quiet.text, /50 sessions/);

  const failing = deployGateOutcome({ measured: true, failures: 2, since: '2026-12-01' });
  assert.equal(failing.status, 'fail');
  assert.equal(failing.exitCode, 1);
  assert.match(failing.text, /2 device\/path/);

  const passing = deployGateOutcome({ measured: true, failures: 0, since: '2026-12-01' });
  assert.equal(passing.status, 'pass');
  assert.equal(passing.exitCode, 0);
  assert.match(passing.text, /p75 and p95/);
});

test('deploy attribution names the build a red trailing week belongs to', () => {
  const since = '2026-12-05';
  const commit = '92d145edd43370065797ae501e916af667d103a6';

  assert.equal(deployAttribution({ weeklyFailed: false, measured: true, since, commit }).verdict, 'green');

  // Too few final sessions is unmeasured: neither blame nor clearance.
  const unmeasured = deployAttribution({ weeklyFailed: true, measured: false, since, commit });
  assert.equal(unmeasured.verdict, 'not measured');
  assert.match(unmeasured.text, /fewer than 50 sessions/);
  assert.match(unmeasured.text, /92d145e/);

  const current = deployAttribution({
    weeklyFailed: true,
    measured: true,
    deployFailures: [{}, {}],
    since,
    commit,
  });
  assert.equal(current.verdict, 'current build');
  assert.match(current.text, /2 gated row\(s\) fail inside its own window/);

  const earlier = deployAttribution({ weeklyFailed: true, measured: true, deployFailures: [], since, commit });
  assert.equal(earlier.verdict, 'earlier build');
  assert.match(earlier.text, /earlier build or from sessions before 2026-12-05/);
});
