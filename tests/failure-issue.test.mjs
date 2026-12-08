import assert from 'node:assert/strict';
import { test } from 'node:test';

import { closeFailureIssue, deploySucceeded } from '../tools/close-failure-issue.mjs';
import { failureIssueBody, failureIssueTitle } from '../tools/record-failure-issue.mjs';
import {
  CHECK_LABELS,
  formatFailedChecks,
  summarizeFailedChecks
} from '../tools/summarize-failed-checks.mjs';

test('failed-check summary includes only failed monitor jobs', () => {
  const needs = {
    uptime: { result: 'failure' },
    'contract-digest': { result: 'success' },
    coverage: { result: 'skipped' }
  };
  assert.deepEqual(summarizeFailedChecks(needs), ['uptime/freshness/1G']);
  assert.equal(formatFailedChecks(summarizeFailedChecks(needs)), 'uptime/freshness/1G');
  assert.equal(CHECK_LABELS.uptime, 'uptime/freshness/1G');
  assert.equal(CHECK_LABELS['contract-digest'], 'source contract digest');
  assert.deepEqual(
    summarizeFailedChecks({ 'contract-digest': { result: 'failure' }, coverage: { result: 'success' } }),
    ['source contract digest'],
    'a failed weekly digest must be named in the monitor issue',
  );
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

test('a successful run that did not deploy never closes the issue', () => {
  const jobs = [
    { name: 'test', conclusion: 'success' },
    { name: 'Deploy production (main only)', conclusion: 'skipped' },
  ];
  assert.equal(deploySucceeded(jobs), false);
  assert.equal(deploySucceeded([{ name: 'Deploy production (main only)', conclusion: 'success' }]), true);
  assert.equal(deploySucceeded([]), false);

  // A superseded success must not even look for an issue to close.
  let called = false;
  const result = closeFailureIssue({
    workflow: 'Tests (main)',
    title: 'Tests failure on main',
    deploy: { jobs },
    runner: () => { called = true; return '[]'; },
  });
  assert.equal(result.closed, false);
  assert.equal(result.skipped, 'the run did not deploy');
  assert.equal(called, false);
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
});
