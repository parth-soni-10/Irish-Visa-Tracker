/**
 * The daily Search Console read.
 *
 * The rules that matter are the ones that decide whether Parth is told: a drop
 * of more than 30% below the 7-day median fails the check, a quiet weekend and
 * a thin baseline do not, and each known failure gets one labelled line.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

import {
  DEFAULT_LAG_DAYS,
  KEEP_DAYS,
  TOP_PAGES,
  alertLine,
  assessDay,
  baselineFor,
  classifyError,
  dayLine,
  dayRecord,
  historyChanged,
  isWeekend,
  median,
  mergeHistory,
  pagePath,
  shiftDate,
} from '../tools/search/search-console-daily.mjs';

const root = new URL('../', import.meta.url);

const row = (date, clicks, impressions = clicks * 20, position = 8) => ({
  keys: [date],
  clicks,
  impressions,
  position,
});

test('the median handles an odd and an even number of days', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
});

test('only Saturday and Sunday are quiet weekends', () => {
  assert.equal(isWeekend('2026-12-12'), true); // Saturday
  assert.equal(isWeekend('2026-12-13'), true); // Sunday
  assert.equal(isWeekend('2026-12-14'), false); // Monday
  assert.equal(shiftDate('2026-12-14', -3), '2026-12-11');
});

test('a drop must be more than 30% below the median, not exactly 30%', () => {
  assert.equal(assessDay({ date: '2026-12-11', clicks: 10, medianClicks: 14 }).alert, false);
  assert.equal(assessDay({ date: '2026-12-11', clicks: 7, medianClicks: 10 }).alert, false); // -30%
  const drop = assessDay({ date: '2026-12-11', clicks: 6, medianClicks: 10 }); // -40%
  assert.equal(drop.alert, true);
  assert.equal(drop.status, 'drop');
  assert.equal(drop.change, -40);
});

test('a normal quiet weekend never warns', () => {
  const saturday = assessDay({ date: '2026-12-12', clicks: 1, medianClicks: 14 });
  assert.equal(saturday.alert, false);
  assert.equal(saturday.status, 'weekend');
});

test('a thin or small baseline never warns', () => {
  assert.equal(assessDay({ date: '2026-12-11', clicks: 0, medianClicks: null }).status, 'no-baseline');
  assert.equal(assessDay({ date: '2026-12-11', clicks: 0, medianClicks: 4 }).status, 'low-volume');
});

test('the baseline uses the seven days before the day and needs four of them', () => {
  const dayMap = new Map();
  for (const offset of [1, 2, 3, 4, 5, 6, 7]) {
    dayMap.set(shiftDate('2026-12-11', -offset), { clicks: offset * 2 });
  }
  const full = baselineFor(dayMap, '2026-12-11');
  assert.equal(full.days, 7);
  assert.equal(full.medianClicks, 8); // 2,4,6,8,10,12,14

  const thin = new Map([
    [shiftDate('2026-12-11', -1), { clicks: 4 }],
    [shiftDate('2026-12-11', -2), { clicks: 6 }],
    [shiftDate('2026-12-11', -3), { clicks: 8 }],
  ]);
  assert.equal(baselineFor(thin, '2026-12-11').medianClicks, null);
});

test('the alert line names the number, the median and the change', () => {
  const line = alertLine({ date: '2026-12-11', clicks: 4, median_7d: 14, change: -71 });
  assert.equal(line, 'Search Console alert: 2026-12-11 had 4 clicks, 71% below the 7-day median of 14.');
});

test('the day line carries all four measures', () => {
  const line = dayLine({ date: '2026-12-11', clicks: 9, impressions: 214, ctr: 0.0421, position: 8.06 });
  assert.match(line, /9 clicks, 214 impressions, 4\.2% CTR, average position 8\.1/);
});

test('a day record sums its rows and keeps one row per day', () => {
  const day = dayRecord('2026-12-11', [row('2026-12-11', 6, 120, 5), row('2026-12-11', 3, 94, 9)], {
    medianClicks: 14,
    days: 7,
  });
  assert.equal(day.clicks, 9);
  assert.equal(day.impressions, 214);
  assert.equal(day.ctr, 0.0421);
  assert.equal(day.position, 6.76);
  assert.equal(day.median_7d, 14);
  assert.equal(day.status, 'drop');
  assert.equal(day.change, -36);
});

test('the history keeps one row per day and one row per page group', () => {
  const history = { days: [], pages: [] };
  const first = mergeHistory(history, { date: '2026-12-10', clicks: 3 }, [
    { date: '2026-12-10', page: '/', clicks: 2, impressions: 10 },
    { date: '2026-12-10', page: '/data-study', clicks: 1, impressions: 5 },
  ]);
  assert.equal(first.days.length, 1);
  assert.equal(first.pages.length, 2);

  const again = mergeHistory(first, { date: '2026-12-10', clicks: 4 }, [
    { date: '2026-12-10', page: '/', clicks: 4, impressions: 12 },
  ]);
  assert.equal(again.days.length, 1, 'a later read of the same day replaces it');
  assert.equal(again.days[0].clicks, 4);
  assert.equal(again.pages.length, 1, 'that day keeps only its newest page rows');
  assert.equal(again.pages[0].clicks, 4);
});

test('the history stays a readable trend', () => {
  const days = [];
  for (let offset = 0; offset < KEEP_DAYS + 5; offset += 1) {
    days.push({ date: shiftDate('2026-12-11', -offset), clicks: offset });
  }
  const next = mergeHistory({ days, pages: [] }, { date: '2026-12-11', clicks: 1 }, []);
  assert.equal(next.days.length, KEEP_DAYS);
  assert.equal(next.days[0].date, '2026-12-11', 'the newest day is first');
  assert.equal(next.days.at(-1).date, shiftDate('2026-12-11', -(KEEP_DAYS - 1)));
});

test('the history only reports a change when a day or a page row moved', () => {
  const before = { days: [{ date: '2026-12-10', clicks: 3 }], pages: [] };
  assert.equal(historyChanged(before, { days: [{ date: '2026-12-10', clicks: 3 }], pages: [] }), false);
  assert.equal(historyChanged(before, { days: [{ date: '2026-12-10', clicks: 4 }], pages: [] }), true);
  assert.equal(historyChanged(before, { days: before.days, pages: [{ date: '2026-12-10', page: '/' }] }), true);
});

test('the known failures each get their own label', () => {
  assert.equal(classifyError(429, {}).kind, 'rate');
  assert.equal(classifyError(403, { error: { message: 'Quota exceeded', errors: [{ reason: 'rateLimitExceeded' }] } }).kind, 'rate');
  assert.equal(classifyError(401, { error: { message: 'invalid_grant' } }).kind, 'token');
  assert.equal(classifyError(403, { error: { status: 'PERMISSION_DENIED', message: 'User does not have permission' } }).kind, 'token');
  assert.equal(classifyError(500, { error: { message: 'backend error' } }).kind, 'api');
});

test('a page is stored as a path when it belongs to this site', () => {
  assert.equal(pagePath('https://irishvisaupdatetracker.pages.dev/reports/new-delhi'), '/reports/new-delhi');
  assert.equal(pagePath('https://irishvisaupdatetracker.pages.dev/'), '/');
  assert.equal(pagePath('https://example.com/x'), 'https://example.com/x');
});

test('the daily read stays in the repo but nothing schedules it', () => {
  // Parth's decision: the repository has no GSC_SERVICE_ACCOUNT_JSON secret and
  // will not get one, so a scheduled read can only fail with "token: missing".
  // The tool and its history stay for a hand run; the schedule and the job go.
  const monitor = fs.readFileSync(new URL('.github/workflows/monitor.yml', root), 'utf8').replace(/\r\n/g, '\n');
  const config = yaml.load(monitor);
  assert.equal(config.jobs['search-console'], undefined, 'the read must not be a monitor job');
  const jobText = JSON.stringify(config.jobs);
  assert.doesNotMatch(jobText, /search-console-daily\.mjs/, 'no step may run the read');
  assert.doesNotMatch(jobText, /GSC_SERVICE_ACCOUNT_JSON/, 'no step may ask for the missing secret');
  const crons = [...monitor.matchAll(/^\s+- cron: '([^']+)'/gm)].map((match) => match[1]);
  assert.ok(!crons.includes('0 10 * * 1-5'), 'the weekday schedule must be off');
  assert.ok(fs.existsSync(new URL('../tools/search/search-console-daily.mjs', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../data/search-console-daily.json', import.meta.url)));
  assert.match(
    fs.readFileSync(new URL('../tools/search/search-console-daily.mjs', import.meta.url), 'utf8'),
    /It is off on purpose/,
    'the tool must say it is unscheduled on purpose',
  );
});

test('the daily read is out of the monitor alert and recovery loop', () => {
  const monitor = fs.readFileSync(new URL('.github/workflows/monitor.yml', root), 'utf8').replace(/\r\n/g, '\n');
  const notify = monitor.split('  notify:')[1].split('  resolve:')[0];
  assert.doesNotMatch(notify, /search-console/);
  const resolve = monitor.split('  resolve:')[1];
  assert.doesNotMatch(resolve, /search-console/);
});

test('a lag of three days keeps a half-finished day out of the read', () => {
  assert.equal(DEFAULT_LAG_DAYS, 3);
  assert.ok(TOP_PAGES <= 10);
});
