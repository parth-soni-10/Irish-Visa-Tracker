import assert from 'node:assert/strict';
import { test } from 'node:test';

import { failureIssueBody, failureIssueTitle } from '../tools/record-failure-issue.mjs';
import {
  CHECK_LABELS,
  formatFailedChecks,
  summarizeFailedChecks
} from '../tools/summarize-failed-checks.mjs';

test('failed-check summary includes only failed monitor jobs', () => {
  const needs = {
    uptime: { result: 'success' },
    funnel: { result: 'failure' },
    latency: { result: 'skipped' },
    coverage: { result: 'failure' }
  };
  assert.deepEqual(summarizeFailedChecks(needs), ['funnel', 'coverage']);
  assert.equal(formatFailedChecks(summarizeFailedChecks(needs)), 'funnel, coverage');
  assert.equal(CHECK_LABELS.uptime, 'uptime/freshness/1G');
  assert.deepEqual(summarizeFailedChecks(null), []);
});

test('failure issue title is stable and can be overridden', () => {
  assert.equal(
    failureIssueTitle('Consolidated monitor'),
    'Workflow failure: Consolidated monitor'
  );
  assert.equal(
    failureIssueTitle('Consolidated monitor', 'Monitor failure'),
    'Monitor failure'
  );
});

test('failure issue body names failed checks and the run', () => {
  const body = failureIssueBody({
    workflow: 'Consolidated monitor',
    failedChecks: 'uptime/freshness/1G, coverage',
    event: 'schedule',
    runUrl: 'https://example.test/run/1',
    now: new Date('2026-12-03T00:00:00Z')
  });
  assert.match(body, /Consolidated monitor failed\./);
  assert.match(body, /Failed checks: uptime\/freshness\/1G, coverage/);
  assert.match(body, /Trigger: schedule/);
  assert.match(body, /Run: https:\/\/example\.test\/run\/1/);
  assert.match(body, /Detected: 2026-12-03 00:00 UTC/);
  assert.match(body, /ALERT_WEBHOOK_URL/);
});
