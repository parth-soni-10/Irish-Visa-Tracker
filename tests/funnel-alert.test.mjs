import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkFunnel, evaluateFunnel } from '../tools/qa/funnel-alert.mjs';

test('an unmeasured artifact is a skip, not a pass', () => {
  assert.equal(checkFunnel().status, 'insufficient');
});

test('a measured week-over-week drop fails the check', () => {
  const report = evaluateFunnel({
    status: 'ok',
    week_over_week: { drops: [{ event: 'search_started', previous: 40, current: 10, change_pct: -75 }] },
  });
  assert.equal(report.status, 'drop');
  assert.equal(report.drops[0].event, 'search_started');
});

test('a measured week with no drop passes', () => {
  assert.equal(evaluateFunnel({ status: 'ok', week_over_week: { drops: [] } }).status, 'ok');
});
