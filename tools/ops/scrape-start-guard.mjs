#!/usr/bin/env node
/**
 * Weekday scrape start guard.
 *
 * The New Delhi window closes at 06:30 UTC on weekdays. scrape.yml has a
 * 06:30 slot and a backup 06:35 slot, so by 07:00 UTC a weekday scrape run
 * should have started. GitHub's schedule has run late or not at all, so this
 * guard runs at 07:00 UTC on weekdays and checks the workflow runs created
 * since 06:30 UTC. When GitHub delays the guard itself as well as the scrape,
 * a run created between 06:30 UTC and the guard's actual start time counts:
 * otherwise the guard would fail simply because both schedules were delayed.
 *
 * A miss opens one `Scrape start guard` issue. Repeated misses do not comment
 * on that issue every day; it stays open until a later weekday check sees a
 * scrape start, and then the guard comments once and closes it.
 *
 *   node tools/ops/scrape-start-guard.mjs
 *   node tools/ops/scrape-start-guard.mjs --now=2026-12-23T07:00:00Z \
 *     --runs-file=runs.json
 *
 * A miss exits 1 so the failed workflow run is visible in Actions as well.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const ISSUE_TITLE = 'Scrape start guard';
/** 06:30 UTC: the first weekday scrape slot after the New Delhi window closes. */
export const WINDOW_START_MINUTES = 6 * 60 + 30;
/** 07:00 UTC: the deadline for a weekday scrape to start. */
export const WINDOW_DEADLINE_MINUTES = 7 * 60;

/** Monday-Friday in UTC. */
export function isWeekdayUtc(now) {
  const day = new Date(now).getUTCDay();
  return day >= 1 && day <= 5;
}

/** The UTC day and 06:30-07:00 check window for `now`. */
export function guardWindow(now) {
  const date = new Date(now);
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return {
    date: new Date(dayStart).toISOString().slice(0, 10),
    start: new Date(dayStart + WINDOW_START_MINUTES * 60000),
    deadline: new Date(dayStart + WINDOW_DEADLINE_MINUTES * 60000),
  };
}

/**
 * Judge whether a weekday scrape started after the 06:30 UTC window opened and
 * no later than this guard check. When the guard runs on schedule this is the
 * 06:30-07:00 UTC window; a delayed guard accepts a delayed scrape that started
 * before the guard did, while still catching a day with no scrape at all.
 * Pure: every input is passed in, so a real miss and a healthy morning can be
 * reproduced without GitHub.
 */
export function evaluateScrapeStart({ now = Date.now(), runs = [] } = {}) {
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) {
    throw new Error('now must be a valid date');
  }
  const date = current.toISOString().slice(0, 10);
  if (!isWeekdayUtc(current)) {
    return {
      ok: true,
      weekend: true,
      date,
      started: null,
      message: `${date} is a weekend; no weekday morning scrape is required`,
    };
  }
  const window = guardWindow(current);
  const checkedAt = current.getTime();
  const started = (Array.isArray(runs) ? runs : [])
    .map((run) => ({ ...run, at: Date.parse(run.createdAt || run.created_at || '') }))
    .filter((run) => Number.isFinite(run.at)
      && run.at >= window.start.getTime()
      && run.at <= checkedAt)
    .sort((a, b) => a.at - b.at)[0] || null;
  if (started) {
    return {
      ok: true,
      weekend: false,
      date,
      started,
      message: `weekday scrape started at ${new Date(started.at).toISOString()} `
        + `(${started.event || 'run'})`,
    };
  }
  const checkedLabel = current.toISOString().slice(11, 16);
  return {
    ok: false,
    weekend: false,
    date,
    started: null,
    message: `No Scrape Visa Decisions run started between 06:30 and 07:00 UTC on ${date} (guard checked at ${checkedLabel} UTC).`,
  };
}

export function failureIssueBody({ date, now = Date.now(), runs = [] } = {}) {
  const lines = [
    `No Scrape Visa Decisions workflow run started between 06:30 and 07:00 UTC on ${date}.`,
    '',
    `- Checked at: ${new Date(now).toISOString().replace('T', ' ').slice(0, 16)} UTC`,
    '- Expected: the 06:30 or 06:35 UTC weekday schedule run, or an external dispatch before 07:00 UTC.',
    '- A delayed guard also accepts a run created from 06:30 UTC until this check actually ran.',
    '- Recent scrape runs:',
  ];
  const recent = (Array.isArray(runs) ? runs : []).slice(0, 5);
  if (recent.length) {
    for (const run of recent) {
      lines.push(`  - ${run.createdAt || 'unknown'} ${run.event || ''} ${run.conclusion || run.status || ''} ${run.url || ''}`.trim());
    }
  } else {
    lines.push('  - none found');
  }
  lines.push(
    '',
    'The guard accepts a scrape run created from 06:30 UTC until this guard actually ran,',
    'because GitHub may delay both schedules; it still fails when no scrape ran by then.',
    'This issue stays open while the guard fails and closes when a weekday scrape starts before a check.',
  );
  return lines.join('\n');
}

export function recoveryComment({ date, runUrl = '', now = Date.now() } = {}) {
  const lines = ['Scrape start guard recovered: a weekday scrape started before this guard check.'];
  if (date) lines.push(`- Checked date: ${date}`);
  if (runUrl) lines.push(`- Run: ${runUrl}`);
  lines.push(`- Closed: ${new Date(now).toISOString().replace('T', ' ').slice(0, 16)} UTC`);
  return lines.join('\n');
}

function gh(args, options = {}) {
  const output = execFileSync('gh', args, { encoding: 'utf8', ...options });
  return typeof output === 'string' ? output.trim() : '';
}

function repository() {
  const fromEnvironment = String(process.env.GITHUB_REPOSITORY || '').trim();
  if (fromEnvironment) return fromEnvironment;
  return gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']);
}

function fetchRuns() {
  const output = gh([
    'run', 'list',
    '--repo', repository(),
    '--workflow', 'scrape.yml',
    '--limit', '50',
    '--json', 'createdAt,event,status,conclusion,url',
  ]);
  const parsed = JSON.parse(output || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

function openIssues() {
  const output = gh([
    'issue', 'list',
    '--repo', repository(),
    '--state', 'open',
    '--limit', '100',
    '--json', 'number,title',
  ]);
  const parsed = JSON.parse(output || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

function argValue(args, name, fallback) {
  const flag = `--${name}=`;
  const found = args.find((arg) => arg.startsWith(flag));
  return found === undefined ? fallback : found.slice(flag.length);
}

function main() {
  const args = process.argv.slice(2);
  const now = Date.parse(argValue(args, 'now', new Date().toISOString()));
  if (!Number.isFinite(now)) {
    console.error('::error::--now must be an ISO date and time.');
    process.exit(2);
  }
  if (!isWeekdayUtc(now)) {
    console.log(`SKIP ${evaluateScrapeStart({ now }).message}`);
    return;
  }
  const runsFile = argValue(args, 'runs-file', '');
  const runs = runsFile
    ? JSON.parse(fs.readFileSync(runsFile, 'utf8'))
    : fetchRuns();
  const result = evaluateScrapeStart({ now, runs });
  const existing = openIssues().find((issue) => issue && issue.title === ISSUE_TITLE) || null;

  if (result.ok) {
    if (existing) {
      gh(['issue', 'comment', String(existing.number), '--repo', repository(),
        '--body', recoveryComment({ date: result.date, runUrl: result.started?.url || '', now })],
      { stdio: 'inherit' });
      gh(['issue', 'close', String(existing.number), '--repo', repository()], { stdio: 'inherit' });
      console.log(`Closed issue #${existing.number} after recovery.`);
    }
    console.log(`PASS ${result.message}.`);
    return;
  }

  console.error(`::error::${result.message}`);
  if (existing) {
    console.error(`Scrape start guard issue #${existing.number} is already open; not commenting again.`);
    process.exitCode = 1;
    return;
  }
  gh(['issue', 'create', '--repo', repository(), '--title', ISSUE_TITLE,
    '--body', failureIssueBody({ date: result.date, now, runs })],
  { stdio: 'inherit' });
  console.error('Opened the Scrape start guard issue.');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
