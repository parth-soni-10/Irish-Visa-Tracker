/**
 * Data publish stall contract.
 *
 * A new official data file must never stall in silence. On 2026-12-14 the
 * 08:45 scrape opened PR #475, five tests pinned to the old New Delhi file
 * failed, and the pull request sat open for an hour with no alert. These tests
 * pin the daily check, its plain words and the log line the publisher owes when
 * it cannot merge.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as yaml from 'js-yaml';

import {
  DEFAULT_MAX_PR_AGE_HOURS,
  RECORD_PULL_REQUEST_PREFIXES,
  evaluateDataPublish,
  formatDetail,
  isRecordPullRequest,
  parseCrons,
  settledDueDays,
  stalePullRequests
} from '../tools/qa/check-data-publish.mjs';
import { summarizeFailedChecks } from '../tools/qa/summarize-failed-checks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'scrape.yml'), 'utf8');
const PUBLISHER = fs.readFileSync(path.join(ROOT, 'tools', 'ops/publish-data-pr.sh'), 'utf8');
const MONITOR = yaml.load(
  fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'monitor.yml'), 'utf8')
);

// The real records on main for the week of 2026-12-14, taken from the commits
// that merged. A weekday that produced one is a healthy day.
const RECORDS = [
  { date: '2026-12-08T13:43:49Z', message: 'data: record 2026-12-08 official decisions (#310)' },
  { date: '2026-12-09T11:06:28Z', message: 'data: record 2026-12-09 official decisions (#344)' },
  { date: '2026-12-10T08:49:19Z', message: 'data: record 2026-12-10 official decisions (#361)' },
  { date: '2026-12-11T08:48:50Z', message: 'data: record 2026-12-11 official decisions (#389)' },
  { date: '2026-12-14T09:34:36Z', message: 'data: record 2026-12-14 official decisions (#475)' },
  { date: '2026-12-15T09:12:00Z', message: 'data: record 2026-12-15 official decisions (#480)' },
  { date: '2026-12-16T09:05:00Z', message: 'data: record 2026-12-16 official decisions (#483)' },
  { date: '2026-12-17T09:21:00Z', message: 'data: record 2026-12-17 official decisions (#486)' },
  { date: '2026-12-18T09:31:00Z', message: 'data: record 2026-12-18 official decisions (#489)' },
];

function recordsUntil(lastDate) {
  return RECORDS.filter((commit) => commit.date.slice(0, 10) <= lastDate);
}

/** Run the real CLI against fixtures, with no network and no GitHub. */
function runCheck({ now, pullRequests = [], commits = [], workflow = null, extra = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-publish-'));
  try {
    const prFile = path.join(dir, 'prs.json');
    const commitFile = path.join(dir, 'commits.json');
    const outputFile = path.join(dir, 'output.txt');
    fs.writeFileSync(prFile, JSON.stringify(pullRequests));
    fs.writeFileSync(commitFile, JSON.stringify(commits));
    const args = [
      path.join(ROOT, 'tools', 'qa/check-data-publish.mjs'),
      `--now=${now}`,
      `--pr-list=${prFile}`,
      `--commit-list=${commitFile}`,
    ];
    if (workflow) {
      const workflowFile = path.join(dir, 'scrape.yml');
      fs.writeFileSync(workflowFile, workflow);
      args.push(`--scrape-workflow=${workflowFile}`);
    }
    const environment = { ...process.env, GITHUB_OUTPUT: outputFile };
    const result = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: environment });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      output: fs.existsSync(outputFile) ? fs.readFileSync(outputFile, 'utf8') : '',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the due weekdays come from the scrape schedule, not a copy of it', () => {
  const crons = parseCrons(WORKFLOW);
  assert.ok(crons.length >= 2, 'scrape.yml must still declare its scheduled runs');
  const days = settledDueDays({ crons, now: Date.parse('2026-12-14T18:17:00Z'), lookbackDays: 7 });
  assert.deepEqual(
    days.map((day) => day.date),
    ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14'],
    'only the settled weekdays inside the lookback window are judged',
  );
});

test('a weekday still inside its publish window is not called a gap', () => {
  // 09:43 UTC on the day itself: the 06:30 scrape may still be publishing.
  const crons = parseCrons(WORKFLOW);
  const days = settledDueDays({ crons, now: Date.parse('2026-12-14T09:43:00Z'), lookbackDays: 7 });
  assert.equal(days.some((day) => day.date === '2026-12-14'), false);
});

test('the check passes on today\'s real state', () => {
  const result = runCheck({
    now: '2026-12-14T12:17:00Z',
    commits: recordsUntil('2026-12-14'),
  });
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.match(result.stdout, /PASS data publish/);
  assert.equal(result.output, '', 'a passing check leaves no detail for the issue');
});

test('today\'s stall fails the check and names the open pull request', () => {
  // A made-up open data pull request: the real #475 title, opened the day
  // before, which is what a stall looks like after one run cycle.
  const result = runCheck({
    now: '2026-12-14T12:17:00Z',
    pullRequests: [{
      number: 475,
      title: 'data: record 2026-12-14 official decisions',
      createdAt: '2026-12-13T20:00:00Z',
    }],
    commits: recordsUntil('2026-12-14'),
  });
  assert.equal(result.status, 1, `stdout:\n${result.stdout}`);
  assert.match(result.stderr, /data pull request #475/);
  assert.match(result.stderr, /more than the 12-hour limit/);
  assert.match(result.stderr, /Merge it, or fix the check it failed\./);
  assert.match(result.output, /detail=PR #475 open /, 'the issue must carry the pull request number');
});

test('a stalled record PR reports the failed check that blocked it', () => {
  const result = runCheck({
    now: '2026-12-14T12:17:00Z',
    pullRequests: [{
      number: 475,
      title: 'data: record 2026-12-14 official decisions',
      createdAt: '2026-12-13T20:00:00Z',
      statusCheckRollup: [
        { name: 'test', conclusion: 'FAILURE' },
        { name: 'chrome', conclusion: 'SUCCESS' },
      ],
    }],
    commits: recordsUntil('2026-12-14'),
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Failed check: "test" \(failure\)\./);
  assert.match(result.stderr, /Merge it, or fix the check it failed\./);
});

test('a missing weekday record names the date and fails', () => {
  // 18:17 UTC: the day is settled and no `data: record` commit for it exists,
  // which is exactly the state PR #475 left behind while it was stuck.
  const result = runCheck({
    now: '2026-12-14T18:17:00Z',
    commits: recordsUntil('2026-12-11'),
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no "data: record" commit reached main for 2026-12-14/);
  assert.match(result.stderr, /a weekday the scraper runs/);
  assert.match(result.output, /no official data record for 2026-12-14/);
});

test('a weekend with no record does not fail', () => {
  const result = runCheck({
    now: '2026-12-19T18:17:00Z',
    commits: recordsUntil('2026-12-18'),
  });
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
});

test('a day the scraper is not scheduled is not required', () => {
  const weekdaysOnly = "on:\n  schedule:\n    - cron: '30 6 * * 1,3'\n";
  const result = runCheck({
    now: '2026-12-15T18:17:00Z',
    commits: recordsUntil('2026-12-14'),
    workflow: weekdaysOnly,
  });
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);

  // The same day under the real schedule is due, so the schedule is what
  // decides and not a fixed list of weekdays in the tool.
  const real = runCheck({
    now: '2026-12-15T18:17:00Z',
    commits: recordsUntil('2026-12-14'),
  });
  assert.equal(real.status, 1);
  assert.match(real.stderr, /2026-12-15, a weekday the scraper runs/);
});

test('a fresh data pull request is not reported', () => {
  const stale = stalePullRequests([{
    number: 480,
    title: 'data: record 2026-12-15 official decisions',
    createdAt: '2026-12-15T09:00:00Z',
  }], { now: Date.parse('2026-12-15T10:30:00Z') });
  assert.deepEqual(stale, []);
  assert.equal(DEFAULT_MAX_PR_AGE_HOURS, 12);
});

test('a stalled PR with running checks says they are still running', () => {
  const [pull] = stalePullRequests([{
    number: 480,
    title: 'data: record 2026-12-15 official decisions',
    createdAt: '2026-12-15T09:00:00Z',
    statusCheckRollup: [{ name: 'test', status: 'IN_PROGRESS' }],
  }], { now: Date.parse('2026-12-15T22:00:00Z') });
  assert.match(pull.checkReason, /Checks still running: "test"/);
});

test('an older data pull request is reported whatever the day', () => {
  // #406 from 12 December and #347 from 9 December were both left open. A
  // weekend never excuses a waiting pull request.
  const result = evaluateDataPublish({
    now: Date.parse('2026-12-14T12:17:00Z'),
    crons: parseCrons(WORKFLOW),
    openPullRequests: [
      { number: 406, title: 'data: record 2026-12-12 official decisions', createdAt: '2026-12-12T09:00:00Z' },
      { number: 347, title: 'data: record 2026-12-09 official decisions', createdAt: '2026-12-09T09:00:00Z' },
      { number: 477, title: 'fix: remove Dataset structured data', createdAt: '2026-12-01T09:00:00Z' },
    ],
    commits: recordsUntil('2026-12-14'),
  });
  assert.deepEqual(result.problems.map((problem) => problem.number), [406, 347]);
  assert.match(formatDetail(result.problems), /PR #406 open .*; PR #347 open /);
});

test('a stale permits pull request is named, not only the scrape record', () => {
  // PR #406 sat open from 12 December and never reached the monitor issue,
  // because the check only matched `data: record`. The permit tracker writes
  // through the same protected gate, so it is watched the same way.
  const result = runCheck({
    now: '2026-12-12T18:17:00Z',
    pullRequests: [{
      number: 406,
      title: 'permits: record 2026-12-12 processing dates',
      createdAt: '2026-12-12T00:51:30Z',
    }],
    commits: recordsUntil('2026-12-12'),
  });
  assert.equal(result.status, 1, `stdout:\n${result.stdout}`);
  assert.match(result.stderr, /data pull request #406 \("permits: record 2026-12-12 processing dates"\)/);
  assert.match(result.stderr, /more than the 12-hour limit/);
  assert.match(result.output, /detail=PR #406 open /, 'the issue must carry the permit pull request number');
});

test('a data label other than "data: record" is watched too', () => {
  // The gate publishes more than the scrape record. Any `data:` title that
  // records a file is reported, and a label nobody records with is not.
  const result = runCheck({
    now: '2026-12-14T12:17:00Z',
    pullRequests: [{
      number: 500,
      title: 'data: backfill 2026-12-09 official decisions',
      createdAt: '2026-12-13T20:00:00Z',
    }],
    commits: recordsUntil('2026-12-14'),
  });
  assert.equal(result.status, 1, `stdout:\n${result.stdout}`);
  assert.match(result.stderr, /data pull request #500/);
  assert.match(result.output, /detail=PR #500 open /);

  assert.deepEqual(RECORD_PULL_REQUEST_PREFIXES, ['data:', 'permits:']);
  assert.equal(isRecordPullRequest('data: backfill 2026-12-09 official decisions'), true);
  assert.equal(isRecordPullRequest('permits: record 2026-12-12 processing dates'), true);
  assert.equal(isRecordPullRequest('ops: refresh search coverage snapshot'), false,
    'a title that records no data file is not a data pull request');
});

test('the monitor issue names the pull request or the missing date', () => {
  const summary = summarizeFailedChecks({
    uptime: { result: 'success' },
    'data-publish': {
      result: 'failure',
      outputs: { detail: 'PR #475 open 16.3h; no official data record for 2026-12-14' },
    },
  });
  assert.deepEqual(summary, [
    'official data publish: PR #475 open 16.3h; no official data record for 2026-12-14',
  ]);
});

test('the monitor runs the check as its own job and reports it', () => {
  const job = MONITOR.jobs['data-publish'];
  assert.ok(job, 'monitor.yml needs a data publish job');
  const runs = job.steps.map((step) => step.run || '').join('\n');
  assert.match(runs, /node tools\/qa\/check-data-publish\.mjs/);
  assert.equal(job.outputs.detail, '${{ steps.publish.outputs.detail }}',
    'the plain detail must reach the notifier');
  assert.equal(job.permissions['pull-requests'], 'read', 'the check only reads pull requests');
  assert.equal(job.permissions.contents, 'read');
  assert.equal(MONITOR.jobs.notify.needs.includes('data-publish'), true);
  assert.equal(MONITOR.jobs.resolve.needs.includes('data-publish'), true);
  assert.match(MONITOR.jobs.resolve.if, /needs\['data-publish'\]\.result == 'success'/);
});

test('the publisher names the failed check and its step when it cannot merge', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-explain-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    // Two answers, shaped the way `gh --jq` prints them: the failed check with
    // its run URL, then the run's failed job and step.
    fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
case "$*" in
  *statusCheckRollup*) printf 'Tests\\t%s\\n' 'https://github.com/example/repo/actions/runs/555/job/9' ;;
  *'run view'*) printf 'test\\t%s\\n' 'Run the site test suite' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

    const definition = PUBLISHER.match(/\nexplain_blocked_merge\(\) \{[\s\S]*?\n\}\n/);
    assert.ok(definition, 'the publisher needs an explain_blocked_merge helper');
    const result = spawnSync(
      'bash',
      ['-c', `set -euo pipefail\n${definition[0]}\nexplain_blocked_merge 475 "" BLOCKED`],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'example/repo' },
      },
    );
    assert.equal(result.status, 0, `stderr:\n${result.stderr}`);
    assert.match(result.stderr, /merge blocked for PR #475/);
    assert.match(result.stderr, /check "Tests" failed/);
    assert.match(result.stderr, /step "Run the site test suite"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the publisher explains every place it cannot merge', () => {
  assert.match(
    PUBLISHER,
    /merge_attempts=\$\(\(merge_attempts \+ 1\)\)\n\s+explain_blocked_merge "\$pr_number" "" "\$merge_state"/,
    'a failed merge attempt must say which check and step blocked it',
  );
  assert.match(
    PUBLISHER,
    /the Tests gate failed for run[\s\S]*?explain_blocked_merge "\$\{pr_number:-\}" "\$run_id"/,
    'a failed Tests gate must say which check and step failed',
  );
});
