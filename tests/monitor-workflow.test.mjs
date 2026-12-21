/**
 * Consolidated monitor contract.
 *
 * One workflow owns uptime/freshness, the weekly source-contract digest and
 * weekly coverage. One notify job reports a failure; one resolve job closes the
 * issue only when a weekly run proves every check green.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

const root = new URL('../', import.meta.url);
const workflows = new URL('.github/workflows/', root);
const monitor = fs.readFileSync(new URL('monitor.yml', workflows), 'utf8').replace(/\r\n/g, '\n');
const config = yaml.load(monitor);

/**
 * Evaluate the simple `needs` conditions this workflow uses the way GitHub
 * does. A string-presence assertion would still pass if `&&` were replaced by
 * `||`, which is exactly the false-close bug this contract exists to prevent.
 */
function evaluate(expression, needs = {}) {
  const result = (job) => {
    const value = needs[job];
    // Accept either { result: 'success' } (the needs context) or a bare result.
    return JSON.stringify(typeof value === 'string' ? value : value ? value.result : null);
  };
  const js = String(expression)
    .replace(/always\(\)/g, 'true')
    .replace(/needs\['([a-zA-Z0-9_-]+)'\]\.result/g, (_, job) => result(job))
    .replace(/needs\.([a-zA-Z0-9_-]+)\.result/g, (_, job) => result(job))
    .replace(/==/g, '===')
    .replace(/!=/g, '!==');
  return Function(`return (${js})`)();
}

test('one monitor workflow replaces the standalone check workflows', () => {
  for (const retired of ['uptime.yml', 'funnel-health.yml', 'latency.yml', 'coverage.yml']) {
    assert.equal(
      fs.existsSync(new URL(retired, workflows)),
      false,
      `${retired} must not still schedule a duplicate check`,
    );
  }
  assert.match(monitor, /^name: Consolidated Monitor/m);
  for (const cron of ['17 0,6,12,18 \\* \\* \\*', '0 6 \\* \\* 1']) {
    assert.match(monitor, new RegExp(`cron: '${cron}'`), `missing schedule ${cron}`);
  }
  assert.match(monitor, /node tools\/ops\/monitor\.mjs/);
  assert.match(monitor, /coverage-alert\.mjs[\s\S]*--fail/);
  // The admin dashboard and the alert webhook are gone: no scheduled check may
  // depend on their credentials again.
  assert.doesNotMatch(monitor, /ADMIN_DASHBOARD_TOKEN/);
  assert.doesNotMatch(monitor, /ALERT_WEBHOOK_URL/);
});

test('a scheduled check is never replaced by a different schedule', () => {
  const topLevel = monitor.split('\njobs:')[0];
  assert.doesNotMatch(
    topLevel,
    /^concurrency:/m,
    'a workflow-wide concurrency group can replace a pending check from another schedule',
  );
});

test('a scheduled check is never cancelled by a different schedule', () => {
  // GitHub concurrency keeps one running + one pending run per group and
  // replaces the older pending one. A single workflow-wide group therefore lets
  // the 06:17 uptime run cancel the pending weekly coverage run while a
  // 20-minute coverage run holds the group - a skipped check.
  const lines = monitor.split('\n');
  const start = lines.findIndex((line) => line === 'concurrency:');
  if (start === -1) return; // no workflow-level group: schedules stay independent
  const block = [lines[start]];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') { block.push(line); continue; }
    if (!/^\s/.test(line)) break; // next top-level key
    block.push(line);
  }
  const text = block.join('\n');
  assert.match(text, /cancel-in-progress:\s*false/, 'a running check must not be cancelled');
  assert.match(
    text,
    /github\.event\.schedule/,
    'group must vary per schedule, or one schedule can replace another pending run',
  );
  assert.doesNotMatch(
    text,
    /group:[ \t]*consolidated-monitor[ \t]*\r?$/m,
    'a single static group collapses the different schedules',
  );
});

test('every non-watchdog scheduled cron is claimed by a job guard', () => {
  // The weekly job picks its work with
  // `github.event.schedule == '<cron>'`. Editing a cron without editing those
  // literals leaves the job skipped and the monitor silently green, so pin the
  // two lists to each other. The uptime job has no schedule guard, so it is
  // checked separately.
  const crons = [...monitor.matchAll(/^\s+- cron: '([^']+)'/gm)].map((m) => m[1]);
  const guards = [...monitor.matchAll(/github\.event\.schedule == '([^']+)'/g)].map((m) => m[1]);
  const watchdogCron = '17 0,6,12,18 * * *';
  assert.ok(crons.includes(watchdogCron), 'the monitor must keep its six-hour watchdog schedule');
  for (const cron of crons.filter((cron) => cron !== watchdogCron)) {
    assert.ok(guards.includes(cron), `no job guard references the scheduled cron "${cron}"`);
  }
  for (const guard of guards) {
    assert.ok(crons.includes(guard), `a job guard references "${guard}", which is not a scheduled cron`);
  }
});

test('the weekly run executes all three checks so resolve can judge them', () => {
  const uptime = config.jobs.uptime;
  // No guard is correct; a guard is correct only if it keeps BOTH the six-hour
  // watchdog and the weekly run. A weekly-only guard would silently drop the
  // watchdog, and a six-hour-only guard would make the all-success resolve
  // condition impossible to satisfy.
  assert.ok(
    !uptime.if || (/17 0,6,12,18 \* \* \*/.test(uptime.if) && /0 6 \* \* 1/.test(uptime.if)),
    'uptime must run on the six-hour watchdog and on the weekly run',
  );
  for (const job of ['contract-digest', 'coverage']) {
    assert.match(config.jobs[job].if, /github\.event\.schedule == '0 6 \* \* 1'/);
  }
});

test('the check jobs report nothing on their own', () => {
  const checks = monitor.split('  notify:')[0];
  assert.doesNotMatch(checks, /ALERT_WEBHOOK_URL/);
  assert.doesNotMatch(checks, /record-failure-issue\.mjs/);
  assert.doesNotMatch(checks, /--send/);
});

test('the notifier and resolve jobs always run after their dependencies', () => {
  // A job with `needs` and no status function is skipped when a dependency
  // fails, which would silently kill the notifier the failure needs.
  for (const job of ['notify', 'resolve']) {
    assert.match(config.jobs[job].if, /always\(\)/,
      `${job} must call always(); without a status function GitHub skips it`);
  }
});

test('one notify job opens the issue for any failed check', () => {
  const notify = config.jobs.notify;
  assert.deepEqual(notify.needs, ['uptime', 'contract-digest', 'coverage', 'data-publish']);
  assert.equal(
    (monitor.match(/name: Notify on monitor failure/g) || []).length,
    1,
    'there must be exactly one failure notifier',
  );
  assert.match(monitor, /FAILED_CHECKS/);
  assert.doesNotMatch(monitor, /alert-run-failure\.mjs|alert-webhook\.mjs/);
  assert.match(monitor, /summarize-failed-checks\.mjs/);
  assert.match(monitor, /record-failure-issue\.mjs/);
  assert.match(monitor, /toJSON\(needs\)/);
  assert.match(monitor, /ISSUE_TITLE: Monitor failure/);
  assert.doesNotMatch(monitor, /gh issue list|gh issue create|gh issue comment/);

  const run = (results) => evaluate(notify.if, results);
  const quiet = { 'data-publish': 'skipped' };
  assert.equal(run({ uptime: 'failure', 'contract-digest': 'skipped', coverage: 'skipped', ...quiet }), true);
  assert.equal(run({ uptime: 'success', 'contract-digest': 'failure', coverage: 'skipped', ...quiet }), true);
  assert.equal(run({ uptime: 'success', 'contract-digest': 'skipped', coverage: 'failure', ...quiet }), true);
  // A stalled official data publish must reach the issue, not just the log.
  assert.equal(run({ uptime: 'success', 'contract-digest': 'skipped', coverage: 'skipped', 'data-publish': 'failure' }), true);
  assert.equal(run({ uptime: 'success', 'contract-digest': 'skipped', coverage: 'skipped', ...quiet }), false);
  assert.equal(run({ uptime: 'success', 'contract-digest': 'success', coverage: 'success', 'data-publish': 'success' }), false);
});

test('the monitor issue closes only on a fully green weekly run', () => {
  const resolve = config.jobs.resolve;
  assert.ok(resolve, 'the monitor needs a resolve job, or its issue never closes');
  assert.deepEqual(resolve.needs, ['uptime', 'contract-digest', 'coverage', 'data-publish']);
  assert.match(resolve.steps.map((step) => step.run || '').join('\n'), /close-failure-issue\.mjs/);
  const env = Object.assign({}, ...resolve.steps.map((step) => step.env || {}));
  assert.equal(env.WORKFLOW_NAME, 'Consolidated monitor');
  assert.equal(env.ISSUE_TITLE, 'Monitor failure');
  assert.ok(resolve.permissions && resolve.permissions.issues === 'write');
  assert.equal(resolve.permissions.contents, 'read');
  assert.equal(resolve.permissions['pull-requests'], undefined);

  const allGreen = { uptime: 'success', 'contract-digest': 'success', coverage: 'success', 'data-publish': 'success' };
  const run = (results) => evaluate(resolve.if, results);
  assert.equal(run(allGreen), true);
  for (const failing of ['uptime', 'contract-digest', 'coverage', 'data-publish']) {
    assert.equal(run({ ...allGreen, [failing]: 'failure' }), false, `${failing} must block the close`);
  }
  // The six-hour run: the weekly jobs are skipped, so an uptime success must
  // not clear a coverage or digest failure from earlier in the week.
  assert.equal(run({ uptime: 'success', 'contract-digest': 'skipped', coverage: 'skipped' }), false);
  assert.equal(run({ uptime: 'cancelled', 'contract-digest': 'skipped', coverage: 'skipped' }), false);
});

test('the monitor never reads Search Console', () => {
  // Parth's decision: no GSC_SERVICE_ACCOUNT_JSON secret will be added, so a
  // scheduled read can only fail with "Search Console token: missing". The read
  // is gone from the monitor and its schedule; the tool stays in the repo,
  // unscheduled, so a secret can bring it back by hand.
  assert.equal(config.jobs['search-console'], undefined, 'the daily read must not be a monitor job');
  const jobText = JSON.stringify(config.jobs);
  assert.doesNotMatch(jobText, /search-console-daily\.mjs/, 'no step may run the daily read');
  assert.doesNotMatch(jobText, /GSC_SERVICE_ACCOUNT_JSON/, 'no step may ask for the missing secret');
  const crons = [...monitor.matchAll(/^\s+- cron: '([^']+)'/gm)].map((match) => match[1]);
  assert.ok(!crons.includes('0 10 * * 1-5'), 'the weekday Search Console schedule must be off');
  assert.doesNotMatch(JSON.stringify(config.jobs.coverage), /--sources=gsc|search-console-daily/,
    'the weekly snapshot must not ask for a Search Console read');
  assert.ok(
    fs.existsSync(new URL('../tools/search/search-console-daily.mjs', import.meta.url)),
    'the tool stays in the repo, unscheduled',
  );
});

test('a failed primary probe fails the uptime job', () => {
  const steps = config.jobs.uptime.steps;
  const probe = steps.find((step) => (step.run || '').includes('node tools/ops/monitor.mjs'));
  assert.ok(probe, 'the uptime job must run tools/ops/monitor.mjs');
  assert.equal(probe['continue-on-error'], true,
    'the lighter probes still run after a primary failure');
  assert.ok(probe.id, 'the probe needs an id so the job can read its outcome');

  // A green job hides the failure from notify and lets resolve close on a run
  // that was not fully green, so the later gate must fail the job itself.
  const gate = steps.find((step) => (step.if || '').includes(`steps.${probe.id}.outcome == 'failure'`)
    && /exit 1/.test(step.run || ''));
  assert.ok(gate, 'a failed probe must fail the uptime job');
  assert.match(gate.if, new RegExp(`steps\\.${probe.id}\\.outcome == 'failure'`));
  assert.match(gate.if, /always\(\)/);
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
