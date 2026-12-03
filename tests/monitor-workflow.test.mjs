/**
 * Consolidated monitor contract.
 *
 * One workflow owns uptime/freshness, funnel, latency and weekly coverage.
 * Each check fails on a real problem; only the notify job may send a webhook,
 * and decision alerts must stay in their own workflow.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const workflows = new URL('.github/workflows/', root);
const monitor = fs.readFileSync(new URL('monitor.yml', workflows), 'utf8');

test('one monitor workflow replaces the standalone check workflows', () => {
  for (const retired of ['uptime.yml', 'funnel-health.yml', 'latency.yml', 'coverage.yml']) {
    assert.equal(
      fs.existsSync(new URL(retired, workflows)),
      false,
      `${retired} must not still schedule a duplicate check`,
    );
  }
  assert.match(monitor, /^name: Consolidated Monitor/m);
  for (const cron of ['17 \\*/6 \\* \\* \\*', '15 6 \\* \\* \\*', '0 6 \\* \\* 1']) {
    assert.match(monitor, new RegExp(`cron: '${cron}'`), `missing schedule ${cron}`);
  }
  assert.match(monitor, /node tools\/monitor\.mjs/);
  assert.match(monitor, /node tools\/funnel-alert\.mjs --fail/);
  assert.match(monitor, /node tools\/latency-alert\.mjs --fail/);
  assert.match(monitor, /coverage-alert\.mjs[\s\S]*--fail/);
  // A missing admin token must fail the job through the script, not silently
  // skip the check and leave the monitor green.
  assert.doesNotMatch(monitor, /skipping the funnel check|skipping the latency check/);
  assert.doesNotMatch(monitor, /ADMIN_DASHBOARD_TOKEN[\s\S]{0,120}exit 0/);
});

test('a scheduled check is never replaced by a different schedule', () => {
  const topLevel = monitor.split('\njobs:')[0];
  assert.doesNotMatch(
    topLevel,
    /^concurrency:/m,
    'a workflow-wide concurrency group can replace a pending check from another schedule',
  );
});

test('every scheduled cron is claimed by exactly one job guard', () => {
  // The jobs pick their work with `github.event.schedule == '<cron>'`. Editing
  // a cron without editing those literals leaves every job skipped and the
  // monitor silently green, so pin the two lists to each other.
  const crons = [...monitor.matchAll(/^\s+- cron: '([^']+)'/gm)].map((m) => m[1]);
  assert.ok(crons.length >= 3, 'the monitor must keep its three schedules');
  const guards = [...monitor.matchAll(/github\.event\.schedule == '([^']+)'/g)].map((m) => m[1]);
  for (const cron of crons) {
    assert.ok(guards.includes(cron), `no job guard references the scheduled cron "${cron}"`);
  }
  for (const guard of guards) {
    assert.ok(crons.includes(guard), `a job guard references "${guard}", which is not a scheduled cron`);
  }
});

test('the check jobs do not send their own alerts', () => {
  const checks = monitor.split('  notify:')[0];
  assert.doesNotMatch(checks, /ALERT_WEBHOOK_URL/);
  assert.doesNotMatch(checks, /--send/);
});

test('one notify job handles every failed check', () => {
  assert.match(monitor, /needs: \[uptime, funnel, latency, coverage\]/);
  assert.equal(
    (monitor.match(/name: Notify on monitor failure/g) || []).length,
    1,
    'there must be exactly one failure notifier',
  );
  assert.match(monitor, /FAILED_CHECKS/);
  assert.match(monitor, /alert-run-failure\.mjs/);
  assert.match(monitor, /summarize-failed-checks\.mjs/);
  assert.match(monitor, /record-failure-issue\.mjs/);
  assert.match(monitor, /toJSON\(needs\)/);
  assert.match(monitor, /ISSUE_TITLE: Monitor failure/);
  assert.doesNotMatch(monitor, /gh issue list|gh issue create|gh issue comment/);
});

test('decision alerts remain a separate workflow', () => {
  const alerts = fs.readFileSync(new URL('alerts.yml', workflows), 'utf8');
  assert.match(alerts, /^name: Decision Alerts/m);
  assert.doesNotMatch(monitor, /Decision Alerts|api\/alerts\/run/);
  const cronFailure = fs.readFileSync(
    new URL('cron-failure-alerts.yml', workflows),
    'utf8',
  );
  assert.doesNotMatch(
    cronFailure,
    /Consolidated Monitor/,
    'the monitor has its own single notifier; do not duplicate it in cron-failure-alerts',
  );
  assert.match(cronFailure, /record-failure-issue\.mjs/);
  assert.doesNotMatch(cronFailure, /gh issue list|gh issue create|gh issue comment/);
  // A workflow without its own notifier must be forwarded, or its failures
  // reach only the account that last edited the file.
  assert.match(
    cronFailure,
    /- Field Core Web Vitals/,
    'the field CWV gate has no notifier of its own; forward its failures',
  );
});
