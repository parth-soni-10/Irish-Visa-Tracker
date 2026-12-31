/**
 * Weekday scrape start guard contract.
 *
 * The New Delhi window closes at 06:30 UTC on weekdays. scrape.yml has a 06:30
 * slot and a 06:35 backup slot, and the guard at 07:00 UTC checks that a run
 * actually started in the 06:30-07:00 window. A miss opens one issue and does
 * not comment on it again every weekday while it stays open.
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
  ISSUE_TITLE,
  evaluateScrapeStart,
  failureIssueBody,
  guardWindow,
  isWeekdayUtc
} from '../tools/ops/scrape-start-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'scrape.yml'), 'utf8');
const GUARD_WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'scrape-start-guard.yml');
const GUARD_WORKFLOW = fs.readFileSync(GUARD_WORKFLOW_PATH, 'utf8');
const SCRIPT = path.join(ROOT, 'tools', 'ops', 'scrape-start-guard.mjs');

function runGuard({ now, runs = [], issues = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrape-start-guard-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const runsFile = path.join(dir, 'runs.json');
    const issuesFile = path.join(dir, 'issues.json');
    const logFile = path.join(dir, 'gh.log');
    fs.writeFileSync(runsFile, JSON.stringify(runs));
    fs.writeFileSync(issuesFile, JSON.stringify(issues));
    fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$GH_LOG"
case "$1 $2" in
  "run list") cat "$GH_RUNS" ;;
  "issue list") cat "$GH_ISSUES" ;;
  *) exit 0 ;;
esac
`, { mode: 0o755 });
    const result = spawnSync(process.execPath, [SCRIPT, `--now=${now}`], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GH_LOG: logFile,
        GH_RUNS: runsFile,
        GH_ISSUES: issuesFile,
        GITHUB_REPOSITORY: 'example/test',
      },
    });
    const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, log };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the scrape schedule has a 06:30 and a 06:35 weekday slot', () => {
  assert.match(WORKFLOW, /- cron: '30 6 \* \* 1-5'/);
  assert.match(WORKFLOW, /- cron: '35 6 \* \* 1-5'/);
});

test('the guard workflow runs at 07:00 UTC on weekdays and can open one issue', () => {
  const config = yaml.load(GUARD_WORKFLOW);
  assert.deepEqual(config.on.schedule, [{ cron: '0 7 * * 1-5' }]);
  assert.ok(config.on.workflow_dispatch);
  const step = config.jobs.guard.steps.find((entry) => /scrape-start-guard\.mjs/.test(entry.run || ''));
  assert.ok(step, 'the guard job must run the guard script');
  assert.equal(step.env.GH_TOKEN, '${{ github.token }}');
  assert.equal(step.env.GITHUB_REPOSITORY, '${{ github.repository }}');
  assert.equal(config.permissions.actions, 'read');
  assert.equal(config.permissions.issues, 'write');
  assert.equal(config.permissions.contents, 'read');
  assert.match(GUARD_WORKFLOW, /group:\s*scrape-start-guard[\s\S]*?cancel-in-progress:\s*false/);
});

test('the guard window is 06:30 to 07:00 UTC and only weekdays are required', () => {
  const window = guardWindow(Date.parse('2026-12-23T07:00:00Z'));
  assert.equal(window.date, '2026-12-23');
  assert.equal(window.start.toISOString(), '2026-12-23T06:30:00.000Z');
  assert.equal(window.deadline.toISOString(), '2026-12-23T07:00:00.000Z');
  assert.equal(isWeekdayUtc(Date.parse('2026-12-23T07:00:00Z')), true);
  assert.equal(isWeekdayUtc(Date.parse('2026-12-26T07:00:00Z')), false);
  assert.equal(evaluateScrapeStart({ now: Date.parse('2026-12-26T07:00:00Z'), runs: [] }).ok, true);
});

test('a run in the 06:30-07:00 window passes and an earlier or later run does not count', () => {
  const now = Date.parse('2026-12-23T07:00:00Z');
  const inside = evaluateScrapeStart({
    now,
    runs: [{ createdAt: '2026-12-23T06:35:05Z', event: 'schedule', url: 'https://example.test/run/2' }],
  });
  assert.equal(inside.ok, true);
  assert.equal(inside.started.url, 'https://example.test/run/2');

  for (const createdAt of [
    '2026-12-23T06:29:59Z',
    '2026-12-23T07:00:01Z',
    '2026-12-22T06:35:00Z',
  ]) {
    const result = evaluateScrapeStart({ now, runs: [{ createdAt, event: 'schedule' }] });
    assert.equal(result.ok, false, `${createdAt} must not count`);
    assert.match(result.message, /No Scrape Visa Decisions run started between 06:30 and 07:00 UTC on 2026-12-23/);
  }
});

test('a delayed guard accepts a delayed scrape that started before it ran', () => {
  const delayed = evaluateScrapeStart({
    now: Date.parse('2026-12-23T14:45:24Z'),
    runs: [{ createdAt: '2026-12-23T14:38:04Z', event: 'schedule', url: 'https://example.test/run/2' }],
  });
  assert.equal(delayed.ok, true);
  assert.equal(delayed.started.url, 'https://example.test/run/2');

  const afterGuard = evaluateScrapeStart({
    now: Date.parse('2026-12-23T14:45:24Z'),
    runs: [{ createdAt: '2026-12-23T14:50:00Z', event: 'schedule' }],
  });
  assert.equal(afterGuard.ok, false, 'a run after the guard check does not count');
  assert.match(afterGuard.message, /guard checked at 14:45 UTC/);

  const beforeWindow = evaluateScrapeStart({
    now: Date.parse('2026-12-23T14:45:24Z'),
    runs: [{ createdAt: '2026-12-23T06:29:59Z', event: 'schedule' }],
  });
  assert.equal(beforeWindow.ok, false, 'a run before the 06:30 window does not count');
});

test('a miss opens one issue and repeated misses do not comment again', () => {
  const miss = runGuard({ now: '2026-12-23T07:00:00Z' });
  assert.equal(miss.status, 1);
  assert.match(miss.stderr, /No Scrape Visa Decisions run started/);
  assert.match(miss.log, /issue create --repo example\/test --title Scrape start guard/);
  assert.doesNotMatch(miss.log, /issue comment/);

  const repeated = runGuard({
    now: '2026-12-24T07:00:00Z',
    issues: [{ number: 7, title: ISSUE_TITLE }],
  });
  assert.equal(repeated.status, 1);
  assert.match(repeated.stderr, /issue #7 is already open; not commenting again/);
  assert.match(repeated.log, /issue list/);
  assert.doesNotMatch(repeated.log, /issue create/);
  assert.doesNotMatch(repeated.log, /issue comment/);
});

test('a weekday morning start closes the open guard issue once', () => {
  const recovered = runGuard({
    now: '2026-12-24T07:00:00Z',
    runs: [{ createdAt: '2026-12-24T06:35:02Z', event: 'schedule', url: 'https://example.test/run/9' }],
    issues: [{ number: 7, title: ISSUE_TITLE }],
  });
  assert.equal(recovered.status, 0);
  assert.match(recovered.stdout, /Closed issue #7 after recovery/);
  assert.match(recovered.log, /issue comment 7 --repo example\/test/);
  assert.match(recovered.log, /issue close 7 --repo example\/test/);
  assert.doesNotMatch(recovered.log, /issue create/);
});

test('a delayed guard closes the open issue when the delayed scrape started first', () => {
  const recovered = runGuard({
    now: '2026-12-24T14:45:24Z',
    runs: [{ createdAt: '2026-12-24T14:38:04Z', event: 'schedule', url: 'https://example.test/run/9' }],
    issues: [{ number: 7, title: ISSUE_TITLE }],
  });
  assert.equal(recovered.status, 0);
  assert.match(recovered.stdout, /Closed issue #7 after recovery/);
  assert.match(recovered.log, /issue comment 7 --repo example\/test/);
  assert.match(recovered.log, /issue close 7 --repo example\/test/);
  assert.doesNotMatch(recovered.log, /issue create/);
});

test('a clean weekday start makes no issue writes, and a weekend skips', () => {
  const clean = runGuard({
    now: '2026-12-23T07:00:00Z',
    runs: [{ createdAt: '2026-12-23T06:30:12Z', event: 'schedule' }],
  });
  assert.equal(clean.status, 0);
  assert.match(clean.stdout, /PASS weekday scrape started/);
  assert.doesNotMatch(clean.log, /issue create|issue comment|issue close/);

  const weekend = runGuard({ now: '2026-12-26T07:00:00Z' });
  assert.equal(weekend.status, 0);
  assert.match(weekend.stdout, /SKIP 2026-12-26 is a weekend/);
  assert.equal(weekend.log, '', 'a weekend makes no GitHub calls');
});

test('the guard issue body names the missed date and window', () => {
  const body = failureIssueBody({
    date: '2026-12-23',
    now: Date.parse('2026-12-23T07:00:00Z'),
    runs: [{ createdAt: '2026-12-22T15:34:32Z', event: 'schedule', conclusion: 'success', url: 'https://example.test/run/1' }],
  });
  assert.match(body, /No Scrape Visa Decisions workflow run started between 06:30 and 07:00 UTC on 2026-12-23/);
  assert.match(body, /Checked at: 2026-12-23 07:00 UTC/);
  assert.match(body, /2026-12-22T15:34:32Z schedule success https:\/\/example\.test\/run\/1/);
  assert.match(body, /accepts a scrape run created from 06:30 UTC until this guard actually ran/);
  assert.match(body, /stays open while the guard fails/);
});
