#!/usr/bin/env node
/**
 * Daily scrape start guard.
 *
 * The one scheduled ingest runs every day at 08:15 UTC after every fixed
 * official publication window closes. GitHub's schedule has run hours late or
 * not at all, so this guard runs at 09:00 UTC daily and checks that a Scrape
 * Visa Decisions run was created from 08:15 UTC up to the moment the guard
 * actually runs (schedule or external dispatch). When the guard starts on
 * time that is the 08:15-09:00 UTC window; when GitHub delays both the scrape
 * and the guard, the delayed scrape that started before the guard still
 * counts.
 *
 * A miss opens one `Scrape start guard` issue. Repeated misses do not comment
 * on that issue every day; it stays open until a later check sees a scrape
 * start, and then the guard comments once and closes it.
 *
 *   node tools/ops/scrape-start-guard.mjs
 *   node tools/ops/scrape-start-guard.mjs --now=2026-12-23T09:00:00Z \
 *     --runs-file=runs.json
 *
 * A miss exits 1 so the failed workflow run is visible in Actions as well.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const ISSUE_TITLE = 'Scrape start guard';
/** 08:15 UTC: the daily scrape slot after every fixed publication window. */
export const WINDOW_START_MINUTES = 8 * 60 + 15;
/** 09:00 UTC: the deadline for the daily scrape to start. */
export const WINDOW_DEADLINE_MINUTES = 9 * 60;

/** The UTC day and 08:15-09:00 check window for `now`. */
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
 * Judge whether the daily scrape started after the 08:15 UTC slot opened and
 * no later than this guard check. Pure: every input is passed in, so a real
 * miss and a healthy morning can be reproduced without GitHub.
 */
export function evaluateScrapeStart({ now = Date.now(), runs = [] } = {}) {
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) {
    throw new Error('now must be a valid date');
  }
  const date = current.toISOString().slice(0, 10);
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
      date,
      started,
      message: `daily scrape started at ${new Date(started.at).toISOString()} `
        + `(${started.event || 'run'})`,
    };
  }
  const checkedLabel = current.toISOString().slice(11, 16);
  return {
    ok: false,
    date,
    started: null,
    message: `No Scrape Visa Decisions run started between 08:15 and 09:00 UTC on ${date} (guard checked at ${checkedLabel} UTC).`,
  };
}

export function failureIssueBody({ date, now = Date.now(), runs = [] } = {}) {
  const lines = [
    `No Scrape Visa Decisions workflow run started between 08:15 and 09:00 UTC on ${date}.`,
    '',
    `- Checked at: ${new Date(now).toISOString().replace('T', ' ').slice(0, 16)} UTC`,
    '- Expected: the 08:15 UTC daily schedule run, or an external dispatch from 08:15 UTC before 09:00 UTC.',
    '- A delayed guard also accepts a run created from 08:15 UTC until this check actually ran.',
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
    'The guard accepts a scrape run created from 08:15 UTC until this guard actually ran,',
    'because GitHub may delay both schedules; it still fails when no daily scrape ran by then.',
    'This issue stays open while the guard fails and closes when a later check sees a scrape start.',
  );
  return lines.join('\n');
}

export function recoveryComment({ date, runUrl = '', now = Date.now() } = {}) {
  const lines = ['Scrape start guard recovered: the daily scrape started before this guard check.'];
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
