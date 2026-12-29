#!/usr/bin/env node
/**
 * Daily data-publish check: a new official data file must never stall in
 * silence.
 *
 * Two silent stalls are reported, in plain words:
 *
 *   1. An open official-data pull request older than one run cycle (12 hours
 *      by default). Every workflow that records data through the protected
 *      gate opens one with a `data:` or `permits:` title - the scrape, the
 *      permit tracker, the source probe, the canary, the archive replay and
 *      the monthly report - so all of them are watched. The scrape opens its
 *      pull request at about 08:45 UTC and the gate either merges it or leaves
 *      it open. On 2026-12-14 PR #475 sat open for an hour after a pinned test
 *      failed, and #347, #363 and #406 sat open for days.
 *   2. A weekday the scraper is due with no `data: record` commit on main.
 *
 * Weekends and days the scraper is not scheduled are never reported, so the
 * check cannot fail on a quiet day. The due days come from the scrape
 * workflow's own cron list, so a schedule edit moves this check with it.
 *
 *   node tools/qa/check-data-publish.mjs
 *   GITHUB_REPOSITORY=owner/name node tools/qa/check-data-publish.mjs
 *   node tools/qa/check-data-publish.mjs --now=2026-12-14T18:17:00Z \
 *     --commit-list=commits.json --pr-list=prs.json
 *
 * A finding exits 1, so the monitor job fails and its issue names the pull
 * request number or the missing date. Being unable to read the state also
 * exits 1: a check that cannot see the state must not report it as healthy.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Every daily official-data commit starts with this prefix. */
export const DATA_RECORD_PREFIX = 'data: record ';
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
 * The weekday scrape starts at 06:30 UTC with a 06:35 backup, and a publish
 * takes about an hour. Four hours of grace means a slow but healthy run is
 * never reported as a gap.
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
 * The weekdays a new official file is required. Weekend runs exist, but a
 * weekend produces no required record: no office publishes a fixed window that
 * obliges one, and a weekend alert would page on a normal quiet day.
 */
export function dueWeekdays(crons) {
  const days = new Set();
  for (const cron of Array.isArray(crons) ? crons : []) {
    for (const day of cron.days) if (day >= 1 && day <= 5) days.add(day);
  }
  return days;
}

/** The latest minute past midnight a due run starts on each due weekday. */
function latestRunMinutes(crons, due) {
  const latest = new Map();
  for (const cron of crons) {
    const minutes = cron.hour * 60 + cron.minute;
    for (const day of cron.days) {
      if (!due.has(day)) continue;
      latest.set(day, Math.max(latest.get(day) ?? -1, minutes));
    }
  }
  return latest;
}

/**
 * Weekdays whose scrape has had time to finish and publish, oldest first.
 *
 * A day still inside its grace window is not judged yet: the scrape that
 * serves it may be running while this check runs.
 */
export function settledDueDays({
  crons = [],
  now = Date.now(),
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  graceHours = DEFAULT_GRACE_HOURS
} = {}) {
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) return [];
  const due = dueWeekdays(crons);
  if (!due.size) return [];
  const latest = latestRunMinutes(crons, due);
  const days = [];
  for (let offset = Math.max(0, lookbackDays - 1); offset >= 0; offset -= 1) {
    const day = new Date(Date.UTC(
      current.getUTCFullYear(),
      current.getUTCMonth(),
      current.getUTCDate() - offset
    ));
    const weekday = day.getUTCDay();
    if (!due.has(weekday)) continue;
    const runMinutes = latest.get(weekday);
    const settledAt = day.getTime() + (runMinutes + graceHours * 60) * 60000;
    if (settledAt > current.getTime()) continue;
    days.push({
      date: isoDay(day),
      due_utc: `${String(Math.floor(runMinutes / 60)).padStart(2, '0')}:${String(runMinutes % 60).padStart(2, '0')}`,
      settled_at: new Date(settledAt).toISOString()
    });
  }
  return days;
}

/**
 * The span in which a `data: record` commit counts for a given day.
 *
 * A publish that crosses midnight still belongs to the day it ran, so the span
 * runs to 06:00 UTC of the next day; the next day's first scheduled scrape
 * starts at 06:30/06:35, so no commit can belong to two days.
 */
export function recordCommitWindow(date) {
  const start = Date.parse(`${date}T00:00:00Z`);
  return { start, end: start + DAY_MS + 6 * HOUR_MS };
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

/** Open `data:*` and `permits:*` pull requests that waited longer than the limit. */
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

/** Due days with no `data: record` commit on main inside their span. */
export function findMissingRecordDays(commits, days) {
  const recordTimes = (Array.isArray(commits) ? commits : [])
    .filter((commit) => commit && typeof commit.message === 'string'
      && commit.message.startsWith(DATA_RECORD_PREFIX))
    .map((commit) => Date.parse(commit.date))
    .filter(Number.isFinite);
  return (Array.isArray(days) ? days : [])
    .filter((day) => {
      const { start, end } = recordCommitWindow(day.date);
      return !recordTimes.some((at) => at >= start && at < end);
    })
    .map((day) => day.date);
}

export function formatStalePullRequest(pull, maxAgeHours = DEFAULT_MAX_PR_AGE_HOURS) {
  const age = pull.ageHours == null
    ? 'for an unknown time'
    : `for ${pull.ageHours} hours`;
  return `data pull request #${pull.number} ("${pull.title}") has been open ${age}, `
    + `more than the ${maxAgeHours}-hour limit.${pull.checkReason || ''} Merge it, or fix the check it failed.`;
}

export function formatMissingRecord(date) {
  return `no "data: record" commit reached main for ${date}, a weekday the scraper runs. `
    + 'Open that day\'s Scrape run, then merge its pull request or fix the check it failed.';
}

/** The plain one-line summary the monitor issue carries. */
export function formatDetail(problems) {
  return (Array.isArray(problems) ? problems : [])
    .map((problem) => (problem.kind === 'pull-request'
      ? `PR #${problem.number} open ${problem.ageHours == null ? 'too long' : `${problem.ageHours}h`}`
      : `no official data record for ${problem.date}`))
    .join('; ');
}

/**
 * Judge one moment in time. Pure: every input is passed in, so the stall of
 * 2026-12-14 can be reproduced in a test without GitHub.
 */
export function evaluateDataPublish({
  now = Date.now(),
  crons = [],
  openPullRequests = [],
  commits = [],
  maxAgeHours = DEFAULT_MAX_PR_AGE_HOURS,
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  graceHours = DEFAULT_GRACE_HOURS
} = {}) {
  const days = settledDueDays({ crons, now, lookbackDays, graceHours });
  const stale = stalePullRequests(openPullRequests, { now, maxAgeHours });
  const missing = findMissingRecordDays(commits, days);
  return {
    days,
    stalePullRequests: stale,
    missingDays: missing,
    problems: [
      ...stale.map((pull) => ({
        kind: 'pull-request',
        number: pull.number,
        ageHours: pull.ageHours,
        message: formatStalePullRequest(pull, maxAgeHours)
      })),
      ...missing.map((date) => ({ kind: 'gap', date, message: formatMissingRecord(date) }))
    ]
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

function fetchCommits(since) {
  const output = execFileSync('gh', [
    'api', '--paginate',
    `repos/${repository()}/commits?per_page=100&since=${since}`,
    '--jq', '.[] | [(.commit.committer.date // .commit.author.date // ""), '
      + '((.commit.message // "") | split("\n")[0])] | @tsv'
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [date, ...rest] = line.split('\t');
      return { date, message: rest.join('\t') };
    });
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
  let commits;
  try {
    const prListFile = argValue(args, 'pr-list');
    const commitListFile = argValue(args, 'commit-list');
    openPullRequests = prListFile ? readJsonList(prListFile) : fetchOpenPullRequests();
    commits = commitListFile
      ? readJsonList(commitListFile)
      : fetchCommits(new Date(now - (lookbackDays + 2) * DAY_MS).toISOString());
  } catch (error) {
    console.error(`::error::could not read the data publish state (${String(error.message || error).slice(0, 300)}); `
      + 'the check cannot report health without it.');
    process.exit(1);
  }

  const result = evaluateDataPublish({
    now,
    crons,
    openPullRequests,
    commits,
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

  const judged = result.days.length
    ? `every weekday the scraper was due since ${result.days[0].date} has a record on main`
    : 'no weekday scrape was due in the last lookback window';
  console.log(`PASS data publish (no "data:" or "permits:" pull request has waited more than `
    + `${maxAgeHours} hours; ${judged}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
