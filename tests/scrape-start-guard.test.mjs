/**
 * Daily scrape start guard contract.
 *
 * The single daily ingest runs at 08:15 UTC after every fixed publication
 * window closes. The guard runs at 09:00 UTC daily and checks that a run
 * actually started in the 08:15-09:00 window (or before a delayed guard ran).
 * A miss opens one issue and does not comment on it again every day while it
 * stays open.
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
  guardWindow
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

test('the scrape schedule has one daily 08:15 UTC slot', () => {
  const schedule = yaml.load(WORKFLOW).on.schedule;
  assert.deepEqual(schedule, [{ cron: '15 8 * * *' }]);
});

test('the guard workflow runs at 09:00 UTC every day and can open one issue', () => {
  const config = yaml.load(GUARD_WORKFLOW);
  assert.deepEqual(config.on.schedule, [{ cron: '0 9 * * *' }]);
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

test('the guard window is 08:15 to 09:00 UTC every day', () => {
  const window = guardWindow(Date.parse('2026-12-23T09:00:00Z'));
  assert.equal(window.date, '2026-12-23');
  assert.equal(window.start.toISOString(), '2026-12-23T08:15:00.000Z');
  assert.equal(window.deadline.toISOString(), '2026-12-23T09:00:00.000Z');
  assert.equal(evaluateScrapeStart({ now: Date.parse('2026-12-26T09:00:00Z'), runs: [] }).ok, false,
    'a weekend still needs the daily scrape');
});

test('a run in the 08:15-09:00 window passes and an earlier or later run does not count', () => {
  const now = Date.parse('2026-12-23T09:00:00Z');
  const inside = evaluateScrapeStart({
    now,
    runs: [{ createdAt: '2026-12-23T08:15:05Z', event: 'schedule', url: 'https://example.test/run/2' }],
  });
  assert.equal(inside.ok, true);
  assert.equal(inside.started.url, 'https://example.test/run/2');

  for (const createdAt of [
    '2026-12-23T08:14:59Z',
    '2026-12-23T09:00:01Z',
    '2026-12-22T08:15:00Z',
  ]) {
    const result = evaluateScrapeStart({ now, runs: [{ createdAt, event: 'schedule' }] });
    assert.equal(result.ok, false, `${createdAt} must not count`);
    assert.match(result.message, /No Scrape Visa Decisions run started between 08:15 and 09:00 UTC on 2026-12-23/);
  }
});

test('a delayed guard accepts a delayed scrape that started before it ran', () => {
  const delayed = evaluateScrapeStart({
    now: Date.parse('2026-12-23T15:45:24Z'),
    runs: [{ createdAt: '2026-12-23T15:38:04Z', event: 'schedule', url: 'https://example.test/run/2' }],
  });
  assert.equal(delayed.ok, true);
  assert.equal(delayed.started.url, 'https://example.test/run/2');

  const afterGuard = evaluateScrapeStart({
    now: Date.parse('2026-12-23T15:45:24Z'),
    runs: [{ createdAt: '2026-12-23T15:50:00Z', event: 'schedule' }],
  });
  assert.equal(afterGuard.ok, false, 'a run after the guard check does not count');
  assert.match(afterGuard.message, /guard checked at 15:45 UTC/);

  const beforeWindow = evaluateScrapeStart({
    now: Date.parse('2026-12-23T15:45:24Z'),
    runs: [{ createdAt: '2026-12-23T08:14:59Z', event: 'schedule' }],
  });
  assert.equal(beforeWindow.ok, false, 'a run before the 08:15 window does not count');
});

test('a miss opens one issue and repeated misses do not comment again', () => {
  const miss = runGuard({ now: '2026-12-23T09:00:00Z' });
  assert.equal(miss.status, 1);
  assert.match(miss.stderr, /No Scrape Visa Decisions run started/);
  assert.match(miss.log, /issue create --repo example\/test --title Scrape start guard/);
  assert.doesNotMatch(miss.log, /issue comment/);

  const repeated = runGuard({
    now: '2026-12-24T09:00:00Z',
    issues: [{ number: 7, title: ISSUE_TITLE }],
  });
  assert.equal(repeated.status, 1);
  assert.match(repeated.stderr, /issue #7 is already open; not commenting again/);
  assert.match(repeated.log, /issue list/);
  assert.doesNotMatch(repeated.log, /issue create/);
  assert.doesNotMatch(repeated.log, /issue comment/);
});

test('a daily start closes the open guard issue once', () => {
  const recovered = runGuard({
    now: '2026-12-24T09:00:00Z',
    runs: [{ createdAt: '2026-12-24T08:15:02Z', event: 'schedule', url: 'https://example.test/run/9' }],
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
    now: '2026-12-24T15:45:24Z',
    runs: [{ createdAt: '2026-12-24T15:38:04Z', event: 'schedule', url: 'https://example.test/run/9' }],
    issues: [{ number: 7, title: ISSUE_TITLE }],
  });
  assert.equal(recovered.status, 0);
  assert.match(recovered.stdout, /Closed issue #7 after recovery/);
  assert.match(recovered.log, /issue comment 7 --repo example\/test/);
  assert.match(recovered.log, /issue close 7 --repo example\/test/);
});

test('a clean daily start makes no issue writes', () => {
  const clean = runGuard({
    now: '2026-12-23T09:00:00Z',
    runs: [{ createdAt: '2026-12-23T08:15:12Z', event: 'schedule' }],
  });
  assert.equal(clean.status, 0);
  assert.match(clean.stdout, /PASS daily scrape started/);
  assert.doesNotMatch(clean.log, /issue create|issue comment|issue close/);
});

test('the guard issue body names the missed date and window', () => {
  const body = failureIssueBody({
    date: '2026-12-23',
    now: Date.parse('2026-12-23T09:00:00Z'),
    runs: [{ createdAt: '2026-12-22T15:34:32Z', event: 'schedule', conclusion: 'success', url: 'https://example.test/run/1' }],
  });
  assert.match(body, /No Scrape Visa Decisions workflow run started between 08:15 and 09:00 UTC on 2026-12-23/);
  assert.match(body, /Checked at: 2026-12-23 09:00 UTC/);
  assert.match(body, /2026-12-22T15:34:32Z schedule success https:\/\/example\.test\/run\/1/);
  assert.match(body, /accepts a scrape run created from 08:15 UTC until this guard actually ran/);
  assert.match(body, /stays open while the guard fails/);
});
