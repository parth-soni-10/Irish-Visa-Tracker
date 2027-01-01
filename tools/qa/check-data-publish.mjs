#!/usr/bin/env node
/**
 * Daily data-publish check: a real publish failure must never stall in
 * silence, while a readable source with no new official file stays quiet.
 *
 * Two failures are reported, in plain words:
 *
 *   1. An open official-data pull request older than one run cycle (12 hours
 *      by default). Every workflow that records data through the protected
 *      gate opens one with a `data:` or `permits:` title - the scrape, the
 *      permit tracker, the source probe, the canary, the archive replay and
 *      the monthly report - so all of them are watched. The scrape opens its
 *      pull request after the daily ingest and the gate either merges it or
 *      leaves it open. On 2026-12-14 PR #475 sat open for an hour after a
 *      pinned test failed, and #347, #363 and #406 sat open for days.
 *   2. The latest settled daily Scrape run did not succeed. The scheduled
 *      ingest runs once a day after every official publication window closes.
 *      If that run is missing, still running past the grace window, or failed,
 *      no new official file could have been published, whether one existed or
 *      the run crashed. A successful run that found no new file and opened no
 *      data pull request is a healthy quiet day, not a gap.
 *
 * The due time and cadence come from the scrape workflow's own cron list, so a
 * schedule edit moves this check with it.
 *
 *   node tools/qa/check-data-publish.mjs
 *   GITHUB_REPOSITORY=owner/name node tools/qa/check-data-publish.mjs
 *   node tools/qa/check-data-publish.mjs --now=2026-12-14T18:17:00Z \
 *     --pr-list=prs.json --run-list=runs.json
 *
 * A finding exits 1, so the monitor job fails and its issue names the pull
 * request number or the scrape run. Being unable to read the state also exits
 * 1: a check that cannot see the state must not report it as healthy.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Every title prefix a data-writing workflow gives its pull request. The
 * scrape and the daily record use `data:`, the permit tracker uses
 * `permits:`; a `data:` title that is not `data: record` is watched too,
 * because it records data just the same.
 */
export const RECORD_PULL_REQUEST_PREFIXES = ['data:', 'permits:'];
/** The monitor runs every six hours; a data pull request gets two cycles. */
export const DEFAULT_MAX_PR_AGE_HOURS = 12;
export const DEFAULT_LOOKBACK_DAYS = 7;
/**
 * The daily scrape starts at 08:15 UTC after every fixed publication window
 * closes. Four hours of grace means a slow but healthy run is never reported
 * as missing.
 */
export const DEFAULT_GRACE_HOURS = 4;

const HOUR_MS = 3600000;
const DAY_MS = 86400000;

/** A cron day-of-week field: `*`, `1-5`, or `0,2,5,6`. */
function dayList(spec) {
  if (spec === '*') return [0, 1, 2, 3, 4, 5, 6];
  return spec.split(',').flatMap((part) => {
    const [from, to] = part.split('-').map(Number);
    if (!Number.isFinite(from)) return [];
    const last = Number.isFinite(to) ? to : from;
    const days = [];
    for (let day = from; day <= last; day += 1) days.push(day === 7 ? 0 : day);
    return days;
  });
}

/** Every scheduled run in a workflow file, as `{ minute, hour, days }`. */
export function parseCrons(workflowText) {
  return [...String(workflowText || '').matchAll(/cron:\s*'([^']+)'/g)]
    .map((match) => {
      const [minute, hour, , , dow] = match[1].trim().split(/\s+/);
      return { minute: Number(minute), hour: Number(hour), days: dayList(dow) };
    })
    .filter((cron) => Number.isFinite(cron.minute)
      && Number.isFinite(cron.hour)
      && cron.days.length > 0);
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Daily scrape windows whose publish grace has passed, oldest first.
 *
 * A day still inside its grace window is not judged yet: the scheduled scrape
 * may be running while this check runs.
 */
export function settledRunWindows({
  crons = [],
  now = Date.now(),
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  graceHours = DEFAULT_GRACE_HOURS
} = {}) {
  const current = new Date(now);
  if (!Number.isFinite(current.getTime()) || !Array.isArray(crons) || !crons.length) return [];
  const days = [];
  for (let offset = Math.max(0, lookbackDays - 1); offset >= 0; offset -= 1) {
    const day = new Date(Date.UTC(
      current.getUTCFullYear(),
      current.getUTCMonth(),
      current.getUTCDate() - offset
    ));
    const weekday = day.getUTCDay();
    const matching = crons.filter((cron) => cron.days.includes(weekday));
    if (!matching.length) continue;
    const runMinutes = Math.max(...matching.map((cron) => cron.hour * 60 + cron.minute));
    const settledAt = day.getTime() + (runMinutes + graceHours * 60) * 60000;
    if (settledAt > current.getTime()) continue;
    days.push({
      date: isoDay(day),
      due_utc: `${String(Math.floor(runMinutes / 60)).padStart(2, '0')}:${String(runMinutes % 60).padStart(2, '0')}`,
      settled_at: new Date(settledAt).toISOString(),
      grace_hours: graceHours
    });
  }
  return days;
}

/** The latest daily scrape window whose grace has passed, or null. */
export function latestSettledRun(options = {}) {
  const days = settledRunWindows(options);
  return days.length ? days[days.length - 1] : null;
}

/** True for a pull request title a data-writing workflow opens. */
export function isRecordPullRequest(title) {
  return typeof title === 'string'
    && RECORD_PULL_REQUEST_PREFIXES.some((prefix) => title.startsWith(prefix));
}

/** Open `data:*` and `permits:*` pull requests only. */
export function openRecordPullRequests(pullRequests) {
  return (Array.isArray(pullRequests) ? pullRequests : [])
    .filter((pull) => pull && isRecordPullRequest(pull.title));
}

/** The check state that explains why a waiting record PR has not merged. */
export function checkFailureReason(pull) {
  const rollup = Array.isArray(pull && pull.statusCheckRollup) ? pull.statusCheckRollup : [];
  const state = (entry) => String((entry && (entry.conclusion || entry.state || entry.status)) || '');
  const label = (entry) => (entry && (entry.name || entry.context)) || 'unnamed check';
  const failed = rollup.filter((entry) => /^(FAILURE|failure|CANCELLED|cancelled|TIMED_OUT|STARTUP_FAILURE|ACTION_REQUIRED|ERROR)$/.test(state(entry)));
  if (failed.length) {
    const names = failed.slice(0, 3).map((entry) => `"${label(entry)}" (${state(entry).toLowerCase()})`);
    return ` Failed check${failed.length === 1 ? '' : 's'}: ${names.join(', ')}${failed.length > 3 ? ', ...' : ''}.`;
  }
  const pending = rollup.filter((entry) => /^(PENDING|pending|QUEUED|queued|IN_PROGRESS|in_progress|WAITING|waiting|REQUESTED|requested|EXPECTED|expected)$/.test(state(entry)));
  if (pending.length) {
    const names = pending.slice(0, 3).map((entry) => `"${label(entry)}"`);
    return ` Checks still running: ${names.join(', ')}.`;
  }
  return '';
}

export function stalePullRequests(pullRequests, {
  now = Date.now(),
  maxAgeHours = DEFAULT_MAX_PR_AGE_HOURS
} = {}) {
  return openRecordPullRequests(pullRequests)
    .map((pull) => {
      const createdAt = Date.parse(pull.createdAt || '');
      const ageHours = Number.isFinite(createdAt) ? (now - createdAt) / HOUR_MS : null;
      return {
        number: Number(pull.number),
        title: pull.title,
        ageHours,
        checkReason: checkFailureReason(pull)
      };
    })
    .filter((pull) => pull.ageHours == null || pull.ageHours > maxAgeHours)
    .map((pull) => ({
      ...pull,
      ageHours: pull.ageHours == null ? null : Math.round(pull.ageHours * 10) / 10
    }));
}

/**
 * Did the daily ingest succeed for `window.date`?
 *
 * A successful Scrape run on the day means the ingest ran, whether it found a
 * new file (and merged its data PR) or confirmed the readable sources still
 * serve their newest official file (a quiet day with no PR). A missing, still
 * running or failed run is a real publish failure.
 */
export function checkScrapeRun(runs, window) {
  if (!window) return { ok: true, problem: null };
  const candidates = (Array.isArray(runs) ? runs : [])
    .filter((run) => run && isoDay(new Date(run.createdAt || '')) === window.date)
    .sort((a, b) => Date.parse(a.createdAt || '') - Date.parse(b.createdAt || ''));
  const success = candidates.find((run) => String(run.conclusion || '').toLowerCase() === 'success');
  if (success) return { ok: true, problem: null };
  const pending = candidates.find((run) => !run.conclusion
    && /^(queued|in_progress|waiting|requested|pending)$/i.test(String(run.status || '')));
  if (pending) {
    const id = pending.databaseId || pending.id || 'unknown';
    const url = pending.url ? ` (${pending.url})` : '';
    return {
      ok: false,
      problem: {
        kind: 'run',
        date: window.date,
        detail: `scrape run #${id} still running for ${window.date}`,
        message: `Scrape run #${id} started on ${window.date} is still running after the ${window.grace_hours ?? DEFAULT_GRACE_HOURS}-hour grace window${url}; no new data can publish until it finishes.`
      }
    };
  }
  const failed = candidates[candidates.length - 1];
  if (failed) {
    const id = failed.databaseId || failed.id || 'unknown';
    const conclusion = failed.conclusion || failed.status || 'failed';
    const url = failed.url ? ` (${failed.url})` : '';
    return {
      ok: false,
      problem: {
        kind: 'run',
        date: window.date,
        detail: `Scrape run #${id} ${conclusion} for ${window.date}`,
        message: `Scrape run #${id} for ${window.date} ended ${conclusion}${url}; no new official data was published. Open the run, fix the failure, and rerun the daily ingest.`
      }
    };
  }
  return {
    ok: false,
    problem: {
      kind: 'run',
      date: window.date,
      detail: `no successful Scrape run for ${window.date}`,
      message: `No Scrape Visa Decisions run started on ${window.date} after the ${window.due_utc} UTC daily slot; no new official data was published. Check the schedule and start the daily ingest.`
    }
  };
}

export function formatStalePullRequest(pull, maxAgeHours = DEFAULT_MAX_PR_AGE_HOURS) {
  const age = pull.ageHours == null
    ? 'for an unknown time'
    : `for ${pull.ageHours} hours`;
  return `data pull request #${pull.number} ("${pull.title}") has been open ${age}, `
    + `more than the ${maxAgeHours}-hour limit.${pull.checkReason || ''} Merge it, or fix the check it failed.`;
}

/** The plain one-line summary the monitor issue carries. */
export function formatDetail(problems) {
  return (Array.isArray(problems) ? problems : [])
    .map((problem) => (problem.kind === 'pull-request'
      ? `PR #${problem.number} open ${problem.ageHours == null ? 'too long' : `${problem.ageHours}h`}`
      : problem.detail || `no successful Scrape run for ${problem.date}`))
    .join('; ');
}

/**
 * Judge one moment in time. Pure: every input is passed in, so the stall of
 * 2026-12-14 can be reproduced in a test without GitHub. When `runs` is null
 * the run check is not judged (older callers that only supply pull requests);
 * the CLI always passes the real run list.
 */
export function evaluateDataPublish({
  now = Date.now(),
  crons = [],
  openPullRequests = [],
  commits = [],
  runs = null,
  maxAgeHours = DEFAULT_MAX_PR_AGE_HOURS,
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  graceHours = DEFAULT_GRACE_HOURS
} = {}) {
  const windows = settledRunWindows({ crons, now, lookbackDays, graceHours });
  const latest = windows.length ? windows[windows.length - 1] : null;
  const stale = stalePullRequests(openPullRequests, { now, maxAgeHours });
  const scrape = Array.isArray(runs) ? checkScrapeRun(runs, latest) : { ok: true, problem: null };
  const problems = [
    ...stale.map((pull) => ({
      kind: 'pull-request',
      number: pull.number,
      ageHours: pull.ageHours,
      message: formatStalePullRequest(pull, maxAgeHours)
    })),
    ...(scrape.problem ? [scrape.problem] : [])
  ];
  return {
    windows,
    latestWindow: latest,
    stalePullRequests: stale,
    runProblem: scrape.problem,
    problems
  };
}

function argValue(args, name, fallback) {
  const flag = `--${name}=`;
  const found = args.find((arg) => arg.startsWith(flag));
  return found === undefined ? fallback : found.slice(flag.length);
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function repository() {
  const fromEnvironment = String(process.env.GITHUB_REPOSITORY || '').trim();
  if (fromEnvironment) return fromEnvironment;
  return execFileSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], {
    encoding: 'utf8'
  }).trim();
}

function readJsonList(file) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error(`${file} does not hold a JSON array`);
  return parsed;
}

function fetchOpenPullRequests() {
  const output = execFileSync('gh', [
    'pr', 'list',
    '--repo', repository(),
    '--state', 'open',
    '--limit', '200',
    '--json', 'number,title,createdAt,statusCheckRollup'
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const parsed = JSON.parse(output || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

function fetchScrapeRuns() {
  const output = execFileSync('gh', [
    'run', 'list',
    '--repo', repository(),
    '--workflow', 'scrape.yml',
    '--limit', '50',
    '--json', 'databaseId,createdAt,status,conclusion,event,url'
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const parsed = JSON.parse(output || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

function main() {
  const args = process.argv.slice(2);
  const now = Date.parse(argValue(args, 'now', new Date().toISOString()));
  if (!Number.isFinite(now)) {
    console.error('::error::--now must be an ISO date and time.');
    process.exit(2);
  }
  const maxAgeHours = positiveNumber(argValue(args, 'max-pr-age-hours'), DEFAULT_MAX_PR_AGE_HOURS);
  const lookbackDays = positiveNumber(argValue(args, 'lookback-days'), DEFAULT_LOOKBACK_DAYS);
  const graceHours = positiveNumber(argValue(args, 'grace-hours'), DEFAULT_GRACE_HOURS);
  const workflowPath = argValue(
    args,
    'scrape-workflow',
    path.join(ROOT, '.github', 'workflows', 'scrape.yml')
  );

  let crons;
  try {
    crons = parseCrons(fs.readFileSync(workflowPath, 'utf8'));
  } catch (error) {
    crons = [];
  }
  if (!crons.length) {
    console.error(`::error::could not read the scrape schedule from ${workflowPath}; `
      + 'the data publish check cannot report health without it.');
    process.exit(1);
  }

  let openPullRequests;
  let runs;
  try {
    const prListFile = argValue(args, 'pr-list');
    const commitListFile = argValue(args, 'commit-list');
    const runListFile = argValue(args, 'run-list');
    openPullRequests = prListFile ? readJsonList(prListFile) : fetchOpenPullRequests();
    if (runListFile) {
      runs = readJsonList(runListFile);
    } else if (prListFile || commitListFile) {
      // Offline fixture callers that only pass pull request / commit files do
      // not have GitHub to read runs; the run check is simply not judged.
      runs = null;
    } else {
      runs = fetchScrapeRuns();
    }
  } catch (error) {
    console.error(`::error::could not read the data publish state (${String(error.message || error).slice(0, 300)}); `
      + 'the check cannot report health without it.');
    process.exit(1);
  }

  const result = evaluateDataPublish({
    now,
    crons,
    openPullRequests,
    runs,
    maxAgeHours,
    lookbackDays,
    graceHours
  });

  if (result.problems.length) {
    for (const problem of result.problems) console.error(`::error::${problem.message}`);
    const detail = formatDetail(result.problems);
    console.error(`Data publish check FAILED: ${detail}.`);
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `detail=${detail}\n`);
    }
    process.exit(1);
  }

  const judged = result.latestWindow
    ? `the daily Scrape run for ${result.latestWindow.date} succeeded`
    : 'the daily Scrape slot has not settled yet';
  console.log(`PASS data publish (no "data:" or "permits:" pull request has waited more than `
    + `${maxAgeHours} hours; ${judged}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
