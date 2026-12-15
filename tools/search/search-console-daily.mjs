#!/usr/bin/env node
/**
 * Daily Search Console read.
 *
 * Reads one finished day of Google Search results - clicks, impressions,
 * click-through rate and average position for the whole site, plus the top ten
 * pages - and appends it to data/search-console-daily.json so a trend is
 * visible.
 *
 * It is off on purpose: nothing schedules it. The read needs a
 * GSC_SERVICE_ACCOUNT_JSON secret, and the repository has none, so a scheduled
 * run could only fail with "Search Console token: missing". Run it by hand
 * once that secret exists.
 *
 * The day it reads is fixed at `SEARCH_CONSOLE_LAG_DAYS` (default 3) behind
 * today, because Search Console finalises a day two to three days late. A day
 * that is still filling in must not be compared with finished days: that is how
 * an ordinary reporting lag turns into a false 80% drop.
 *
 * One plain line is printed for every outcome:
 *   Search Console: <date> - <n> clicks, <n> impressions, <x>% CTR, position <p>.
 *   Search Console alert: <date> had <n> clicks, <x>% below the 7-day median of <m>.
 *   Search Console not ready: ...      (no final row yet; not a failure)
 *   Search Console token: missing|refused - ...
 *   Search Console rate limit: ...
 *   Search Console empty day: ...      (no row, but a later final day exists)
 *
 * A drop of more than 30% below the 7-day median fails the check, so the
 * monitor's notifier reports it instead of leaving it in a log nobody reads. A
 * weekend day, a median below 5 clicks and a baseline of fewer than 4 days of
 * data never warn: those are normal quiet days, not a regression.
 *
 * Credentials (never checked in) come from the environment first, then the
 * gitignored `.dev.vars` / `.env` files, in the same order as the coverage
 * dashboard:
 *   GSC_SERVICE_ACCOUNT_JSON       service-account JSON, or
 *   GSC_SERVICE_ACCOUNT_JSON_FILE  path to that JSON, or
 *   GSC_ACCESS_TOKEN               a short-lived OAuth token
 *   GSC_SITE_URL                   default https://irishvisaupdatetracker.pages.dev/
 *
 *   node tools/search/search-console-daily.mjs            # read and print, write nothing
 *   node tools/search/search-console-daily.mjs --write    # update the history file
 *   node tools/search/search-console-daily.mjs --date=2026-12-11 --write
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readLocalEnv } from '../ops/cloudflare-analytics.mjs';
import { SITE_ORIGIN } from '../build/site-config.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA_FILE = path.join(ROOT, 'data', 'search-console-daily.json');
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const DEFAULT_SITE = `${SITE_ORIGIN}/`;
const API = 'https://www.googleapis.com/webmasters/v3/sites';

/** Search Console finalises a day two to three days late; read the safe edge. */
export const DEFAULT_LAG_DAYS = 3;
/** How many days of history the file keeps, so it stays a readable trend. */
export const KEEP_DAYS = 90;
export const TOP_PAGES = 10;
/** A day counts as a drop when it is more than this far below the median. */
export const DROP_FRACTION = 0.3;
/** A median this small is noise, not a trend a person should act on. */
export const MIN_MEDIAN_CLICKS = 5;
export const BASELINE_DAYS = 7;
/** Fewer than this many days of baseline is not a median worth trusting. */
export const MIN_BASELINE_ROWS = 4;
const WINDOW_DAYS = 21;

export class GscError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'GscError';
    this.kind = kind;
  }
}

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

const formatNumber = (value) => (Number.isInteger(value) ? String(value) : Number(value).toFixed(1));
const formatDate = (iso) => {
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** Shift an ISO day by a number of days, in UTC. */
export function shiftDate(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The median of a list of numbers, or null when the list is empty. */
export function median(values) {
  const list = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (list.length === 0) return null;
  const middle = Math.floor(list.length / 2);
  return list.length % 2 === 1 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
}

/** Saturday and Sunday are quiet by design, so they never raise an alert. */
export function isWeekend(iso) {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/** The median of the seven days before `iso`, using the days that have data. */
export function baselineFor(dayMap, iso) {
  const clicks = [];
  for (let offset = 1; offset <= BASELINE_DAYS; offset += 1) {
    const row = dayMap.get(shiftDate(iso, -offset));
    if (row) clicks.push(row.clicks);
  }
  if (clicks.length < MIN_BASELINE_ROWS) return { medianClicks: null, days: clicks.length };
  return { medianClicks: median(clicks), days: clicks.length };
}

/**
 * Decide whether a day warns. `medianClicks` is null when the baseline is too
 * thin to judge, and a weekend is recorded but never alerted on.
 */
export function assessDay({ date, clicks, medianClicks }) {
  if (isWeekend(date)) return { status: 'weekend', alert: false, change: null };
  if (medianClicks === null || medianClicks === undefined) {
    return { status: 'no-baseline', alert: false, change: null };
  }
  if (medianClicks < MIN_MEDIAN_CLICKS) return { status: 'low-volume', alert: false, change: null };
  const change = Math.round((clicks / medianClicks - 1) * 100);
  if (clicks < medianClicks * (1 - DROP_FRACTION)) {
    return { status: 'drop', alert: true, change };
  }
  return { status: 'ok', alert: false, change };
}

/** The one line that names the number, the median and the change. */
export function alertLine(day) {
  const change = Math.abs(Number(day.change) || 0);
  return `Search Console alert: ${day.date} had ${day.clicks} clicks, ${change}% below the 7-day median of ${formatNumber(day.median_7d)}.`;
}

/** The one line that reports a finished day. */
export function dayLine(day) {
  const position = Number(day.position) || 0;
  const ctr = ((Number(day.ctr) || 0) * 100).toFixed(1);
  return `Search Console: ${day.date} - ${day.clicks} clicks, ${day.impressions} impressions, ${ctr}% CTR, average position ${position.toFixed(1)}.`;
}

/**
 * Keep one row per day and one row per page per day. A later read of the same
 * day replaces that day instead of adding a duplicate row.
 */
export function mergeHistory(existing, day, pages) {
  const days = [
    ...(Array.isArray(existing.days) ? existing.days : []).filter((row) => row.date !== day.date),
    day,
  ].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, KEEP_DAYS);
  const kept = new Set(days.map((row) => row.date));
  const rows = [
    ...(Array.isArray(existing.pages) ? existing.pages : []).filter((row) => row.date !== day.date),
    ...pages,
  ]
    .filter((row) => kept.has(row.date))
    .sort((a, b) => String(b.date).localeCompare(String(a.date))
      || (b.clicks - a.clicks)
      || String(a.page).localeCompare(String(b.page)));
  return { ...existing, days, pages: rows };
}

/** What changed in the history, ignoring the read stamp. */
export function historyChanged(before, after) {
  return JSON.stringify(before.days || []) !== JSON.stringify(after.days || [])
    || JSON.stringify(before.pages || []) !== JSON.stringify(after.pages || []);
}

/** A page URL becomes a path when it belongs to this site. */
export function pagePath(url, site = DEFAULT_SITE) {
  try {
    const page = new URL(url);
    const origin = new URL(site).origin;
    return page.origin === origin ? `${page.pathname}${page.search}` : page.href;
  } catch { return String(url || ''); }
}

const firstErrorMessage = (body) => {
  if (!body || typeof body !== 'object') return '';
  const error = body.error;
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (Array.isArray(error.errors) && error.errors.length) {
    return error.errors.map((item) => item.message || item.reason || '').filter(Boolean).join('; ');
  }
  return error.message || error.status || '';
};

/**
 * Name the failure instead of printing a stack trace. The token and the rate
 * limit are the two known ways this read stops working.
 */
export function classifyError(status, body) {
  const detail = firstErrorMessage(body) || `HTTP ${status}`;
  const text = `${detail} ${JSON.stringify(body || {})}`.toLowerCase();
  if (status === 429 || /rate ?limit|ratelimitexceeded|quota ?exceeded|userratelimit/.test(text)) {
    return { kind: 'rate', detail };
  }
  if (status === 401 || /invalid_grant|permission_denied|unauthorized|forbidden|invalid credentials|insufficient permission/.test(text)) {
    return { kind: 'token', detail };
  }
  return { kind: 'api', detail };
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : {}; } catch { body = text; }
  if (!response.ok) {
    const error = classifyError(response.status, body);
    throw new GscError(error.kind, error.detail);
  }
  return body;
}

function serviceAccount(credential) {
  const raw = credential('GSC_SERVICE_ACCOUNT_JSON');
  if (raw) {
    try { return JSON.parse(raw); } catch { throw new GscError('token', 'GSC_SERVICE_ACCOUNT_JSON is not valid JSON'); }
  }
  const file = credential('GSC_SERVICE_ACCOUNT_JSON_FILE');
  if (file) {
    if (!fs.existsSync(file)) throw new GscError('token', `GSC_SERVICE_ACCOUNT_JSON_FILE does not exist: ${file}`);
    const parsed = readJson(file, null);
    if (!parsed) throw new GscError('token', `GSC_SERVICE_ACCOUNT_JSON_FILE is not valid JSON: ${file}`);
    return parsed;
  }
  return null;
}

async function accessToken(credential) {
  const direct = credential('GSC_ACCESS_TOKEN');
  if (direct) return direct;
  const account = serviceAccount(credential);
  if (!account) {
    throw new GscError('token', 'no GSC_SERVICE_ACCOUNT_JSON, GSC_SERVICE_ACCOUNT_JSON_FILE or GSC_ACCESS_TOKEN is set');
  }
  if (!account.client_email || !account.private_key) {
    throw new GscError('token', 'the service account has no client_email or private_key');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: account.client_email,
    scope: GSC_SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })).toString('base64url');
  const signature = crypto
    .sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), account.private_key)
    .toString('base64url');
  let result;
  try {
    result = await requestJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${header}.${payload}.${signature}`,
      }),
    });
  } catch (error) {
    if (error instanceof GscError) {
      throw new GscError('token', `the token endpoint refused the service account (${error.message})`);
    }
    throw error;
  }
  if (!result.access_token) throw new GscError('token', 'the token endpoint returned no access_token');
  return result.access_token;
}

async function query(token, site, body, attempt = 0) {
  try {
    return await requestJson(`${API}/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataState: 'final', ...body }),
    });
  } catch (error) {
    // One short retry covers a transient rate limit; a second refusal is
    // reported, never hidden behind a longer ladder in a daily check.
    if (error instanceof GscError && error.kind === 'rate' && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return query(token, site, body, 1);
    }
    throw error;
  }
}

const envNumber = (name, fallback) => {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
};

function printSummary(lines) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  try { fs.appendFileSync(file, `${lines.join('\n')}\n`); } catch { /* the log still has it */ }
}

function output(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  try { fs.appendFileSync(file, `${name}=${value}\n`); } catch { /* the log still has it */ }
}

/** Turn the day and page API rows into the rows the history file stores. */
export function dayRecord(date, rows, baseline) {
  const totals = rows.reduce((acc, row) => {
    acc.clicks += Number(row.clicks) || 0;
    acc.impressions += Number(row.impressions) || 0;
    acc.positionWeighted += (Number(row.position) || 0) * (Number(row.impressions) || 0);
    return acc;
  }, { clicks: 0, impressions: 0, positionWeighted: 0 });
  const assessment = assessDay({ date, clicks: totals.clicks, medianClicks: baseline.medianClicks });
  return {
    date,
    clicks: totals.clicks,
    impressions: totals.impressions,
    ctr: totals.impressions ? Number((totals.clicks / totals.impressions).toFixed(4)) : 0,
    position: totals.impressions ? Number((totals.positionWeighted / totals.impressions).toFixed(2)) : 0,
    median_7d: baseline.medianClicks === null ? null : Number(baseline.medianClicks.toFixed(2)),
    baseline_days: baseline.days,
    change: assessment.change,
    status: assessment.status,
  };
}

function pageRecords(date, rows, site) {
  return rows
    .map((row) => ({
      date,
      page: pagePath(row.keys && row.keys[0], site),
      clicks: Number(row.clicks) || 0,
      impressions: Number(row.impressions) || 0,
      ctr: Number(row.impressions) ? Number(((Number(row.clicks) || 0) / Number(row.impressions)).toFixed(4)) : 0,
      position: Number((Number(row.position) || 0).toFixed(2)),
    }))
    .sort((a, b) => (b.clicks - a.clicks) || (b.impressions - a.impressions) || a.page.localeCompare(b.page))
    .slice(0, TOP_PAGES);
}

async function main() {
  const flags = process.argv.slice(2);
  const write = flags.includes('--write');
  const requestedDate = (flags.find((flag) => flag.startsWith('--date=')) || '').slice('--date='.length);
  const localEnv = readLocalEnv();
  const credential = (name) => process.env[name] || localEnv[name] || '';
  const site = credential('GSC_SITE_URL') || DEFAULT_SITE;
  const lag = envNumber('SEARCH_CONSOLE_LAG_DAYS', DEFAULT_LAG_DAYS);

  const today = new Date().toISOString().slice(0, 10);
  const cutoff = requestedDate || shiftDate(today, -lag);
  const startDate = shiftDate(cutoff, -WINDOW_DAYS);

  let token;
  try {
    token = await accessToken(credential);
  } catch (error) {
    const detail = error instanceof GscError ? error.message : String(error && error.message);
    const kind = /^no GSC_|^the service account has no/.test(detail) ? 'missing' : 'refused';
    console.log(`::error::Search Console token: ${kind} - ${detail}`);
    printSummary([`**Search Console token: ${kind}** - ${detail}`]);
    process.exitCode = 1;
    return;
  }

  let dayRows;
  let pageRows;
  try {
    const result = await query(token, site, {
      startDate,
      endDate: cutoff,
      dimensions: ['date'],
      rowLimit: 100,
    });
    dayRows = Array.isArray(result.rows) ? result.rows : [];
  } catch (error) {
    const gsc = error instanceof GscError ? error : new GscError('api', String(error && error.message));
    if (gsc.kind === 'rate') {
      console.log(`::error::Search Console rate limit: the API refused the read after one retry (${gsc.detail}).`);
    } else if (gsc.kind === 'token') {
      console.log(`::error::Search Console token: refused - ${gsc.detail}`);
    } else {
      console.log(`::error::Search Console read failed: ${gsc.detail}`);
    }
    printSummary([`**Search Console read failed** - ${gsc.detail}`]);
    process.exitCode = 1;
    return;
  }

  const dayMap = new Map();
  for (const row of dayRows) {
    const date = row.keys && row.keys[0];
    if (!date) continue;
    if (!dayMap.has(date)) dayMap.set(date, []);
    dayMap.get(date).push(row);
  }
  const dates = [...dayMap.keys()].sort();

  const existing = readJson(DATA_FILE, { days: [], pages: [] });
  const history = {
    site,
    metric: 'Google Search results, web, one finished day per row; page rows are the top ten by clicks',
    lag_days: lag,
    days: Array.isArray(existing.days) ? existing.days : [],
    pages: Array.isArray(existing.pages) ? existing.pages : [],
  };

  if (!dayMap.has(cutoff)) {
    const later = dates.filter((date) => date > cutoff).pop();
    if (!later) {
      const newest = dates.pop();
      if (!newest) {
        console.log(`Search Console not ready: no final day between ${startDate} and ${cutoff} yet.`);
        printSummary([`**Search Console not ready** - no final day between ${startDate} and ${cutoff}.`]);
        return;
      }
      console.log(`Search Console not ready: ${cutoff} has no final row yet; the newest final day is ${newest}.`);
      printSummary([`**Search Console not ready** - ${cutoff} has no final row yet; the newest final day is ${newest}.`]);
      return;
    }

    const empty = {
      date: cutoff,
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
      median_7d: null,
      baseline_days: 0,
      change: null,
      status: 'empty',
    };
    const next = { ...history, ...mergeHistory(history, empty, []) };
    if (historyChanged(history, next)) {
      next.updated_at = new Date().toISOString();
      if (write) writeJSONIfChanged(DATA_FILE, next);
      output('changed', 'true');
      output('day', cutoff);
    }
    console.log(`::error::Search Console empty day: ${cutoff} has no row while ${later} does, so the day had no impressions. 0 clicks and 0 impressions recorded.`);
    printSummary([`**Search Console empty day** - ${cutoff} has no row while ${later} does.`]);
    process.exitCode = 1;
    return;
  }

  const baseline = baselineFor(new Map([...dayMap].map(([date, rows]) => [date, { clicks: rows.reduce((sum, row) => sum + (Number(row.clicks) || 0), 0) }])), cutoff);
  const day = dayRecord(cutoff, dayMap.get(cutoff), baseline);

  try {
    const result = await query(token, site, {
      startDate: cutoff,
      endDate: cutoff,
      dimensions: ['page'],
      rowLimit: 100,
    });
    pageRows = pageRecords(cutoff, Array.isArray(result.rows) ? result.rows : [], site);
  } catch (error) {
    const gsc = error instanceof GscError ? error : new GscError('api', String(error && error.message));
    const prefix = gsc.kind === 'rate' ? 'Search Console rate limit' : gsc.kind === 'token' ? 'Search Console token: refused' : 'Search Console read failed';
    console.log(`::error::${prefix}: could not read the top pages (${gsc.detail}).`);
    printSummary([`**${prefix}** - could not read the top pages.`]);
    process.exitCode = 1;
    return;
  }

  const next = { ...history, ...mergeHistory(history, day, pageRows) };
  const changed = historyChanged(history, next);
  if (changed) {
    next.updated_at = new Date().toISOString();
    if (write) writeJSONIfChanged(DATA_FILE, next);
    output('changed', 'true');
    output('day', day.date);
    output('clicks', String(day.clicks));
  }

  console.log(dayLine(day));
  for (const row of pageRows) {
    console.log(`  ${row.clicks} clicks, ${row.impressions} impressions, ${(row.ctr * 100).toFixed(1)}% CTR, position ${row.position.toFixed(1)} - ${row.page}`);
  }
  const summary = [dayLine(day)];
  if (pageRows.length) {
    summary.push('', '| Page | Clicks | Impressions | CTR | Position |', '| --- | --- | --- | --- | --- |');
    for (const row of pageRows) {
      summary.push(`| \`${row.page}\` | ${row.clicks} | ${row.impressions} | ${(row.ctr * 100).toFixed(1)}% | ${row.position.toFixed(1)} |`);
    }
  }

  if (day.status === 'drop') {
    const line = alertLine(day);
    console.log(`::warning::${line}`);
    summary.push('', `**${line}**`);
    printSummary(summary);
    process.exitCode = 1;
    return;
  }

  if (day.status === 'no-baseline' || day.status === 'low-volume') {
    console.log(`Search Console baseline: ${day.baseline_days} of the last ${BASELINE_DAYS} days had data, so no drop was judged.`);
    summary.push('', `No drop judged: ${day.baseline_days} of the last ${BASELINE_DAYS} days had data.`);
  } else if (day.status === 'weekend') {
    summary.push('', 'Weekend day: recorded, not alerted on.');
  }
  printSummary(summary);

  if (!write) console.log('Dry run: the history file was not changed. Add --write to update it.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.log(`::error::Search Console read failed: ${error && error.message ? error.message : error}`);
    process.exitCode = 1;
  });
}
