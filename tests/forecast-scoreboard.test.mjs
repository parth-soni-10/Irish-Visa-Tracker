import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  FORECAST_MIN_DATE_HISTORY,
  FORECAST_MIN_RANGE_HISTORY,
  buildForecastBacktest,
  forecastOffice,
  forecastWeekStart,
  normalizeForecastHistory,
  updateForecastLedger
} from '../shared/forecast.js';
import { OFFICE_SLUGS, OFFICES } from '../shared/offices.js';
import { officeForecastHTML, forecastScoreboardBody } from '../tools/build/forecast-render.mjs';
import {
  forecastPageHTML,
  loadCurrentForecastState,
  loadForecastHistories
} from '../tools/build/forecast-scoreboard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function dailyRows(count, start = '2026-01-01', first = 100, step = 10) {
  const rows = [];
  const startMs = Date.parse(start + 'T00:00:00Z');
  for (let index = 0; index < count; index += 1) {
    const date = new Date(startMs + index * 86400000).toISOString().slice(0, 10);
    rows.push({ report_date: date, decisions: first + index * step });
  }
  return rows;
}

function weeklyRows(count, start = '2026-01-03', values = [100, 120, 110, 130, 125, 140, 135, 150]) {
  const rows = [];
  const startMs = Date.parse(start + 'T00:00:00Z');
  for (let index = 0; index < count; index += 1) {
    const date = new Date(startMs + index * 7 * 86400000).toISOString().slice(0, 10);
    rows.push({ report_date: date, decisions: values[index % values.length] });
  }
  return rows;
}

test('short series report not enough data instead of a guessed forecast', () => {
  const three = forecastOffice('new-delhi', dailyRows(3));
  assert.equal(three.history_count, 3);
  assert.equal(three.date_status, 'not_enough_data');
  assert.equal(three.expected_date, null);
  assert.equal(three.range_status, 'not_enough_data');
  assert.equal(three.decisions_range, null);
  assert.equal(three.status, 'not_enough_data');
  assert.match(three.date_reason, new RegExp('At least ' + FORECAST_MIN_DATE_HISTORY));

  const six = forecastOffice('dublin', weeklyRows(6));
  assert.equal(six.date_status, 'forecast');
  assert.ok(six.expected_date);
  assert.equal(six.range_status, 'not_enough_data');
  assert.equal(six.status, 'partial');
  assert.match(six.range_reason, new RegExp('At least ' + FORECAST_MIN_RANGE_HISTORY));
});

test('forecast dates use the median stored gap and ranges follow the file kind', () => {
  const cumulative = forecastOffice('new-delhi', dailyRows(10));
  assert.equal(cumulative.kind, 'cumulative');
  assert.equal(cumulative.date_basis.median_gap_days, 1);
  assert.equal(cumulative.expected_date, '2026-01-11');
  assert.equal(cumulative.range_status, 'forecast');
  assert.equal(cumulative.decisions_range.unit, 'file_total');
  assert.equal(cumulative.decisions_range.window, 6);
  assert.ok(cumulative.decisions_range.low >= 190);
  assert.ok(cumulative.decisions_range.high >= cumulative.decisions_range.low);

  const weekly = forecastOffice('ankara', weeklyRows(8));
  assert.equal(weekly.kind, 'weekly');
  assert.equal(weekly.date_basis.median_gap_days, 7);
  assert.equal(weekly.expected_date, '2026-02-28');
  assert.deepEqual(weekly.decisions_range, {
    low: 110,
    high: 150,
    unit: 'report_decisions',
    unit_label: 'Decisions in the next report',
    method: 'recent_stored_count_range',
    window: 6,
    gap_days: null
  });

  const snapshot = forecastOffice('beijing', weeklyRows(8).map((row, index) => ({
    ...row,
    decisions: 1000 + (index % 5) * 25
  })));
  assert.equal(snapshot.kind, 'snapshot');
  assert.equal(snapshot.decisions_range.unit, 'snapshot_total');
  assert.equal(snapshot.decisions_range.window, 6);
});

test('repeated checks of one report date keep the largest count and one row', () => {
  const rows = normalizeForecastHistory([
    { report_date: '2026-01-01', decisions: 100 },
    { report_date: '2026-01-01', decisions: 130 },
    { report_date: '2026-01-02', decisions: 140 },
    { report_date: 'bad', decisions: 999 }
  ]);
  assert.deepEqual(rows, [
    { date: '2026-01-01', decisions: 130 },
    { date: '2026-01-02', decisions: 140 }
  ]);
});

test('the written ledger resolves against the next real list and writes the next forecast', () => {
  const history = dailyRows(10);
  const initial = updateForecastLedger(null, { 'new-delhi': history });
  assert.equal(initial.as_of, '2026-01-10');
  assert.equal(initial.open.length, OFFICE_SLUGS.length);
  const open = initial.open.find((entry) => entry.office === 'new-delhi');
  assert.equal(open.issued_after, '2026-01-10');
  assert.equal(open.expected_date, '2026-01-11');
  assert.equal(open.decisions_range.low, 200);
  assert.equal(open.decisions_range.high, 200);
  assert.equal(open.status, 'forecast');

  // Re-running on unchanged data preserves the written forecast exactly.
  const unchanged = updateForecastLedger(initial, { 'new-delhi': history });
  assert.deepEqual(unchanged.open.find((entry) => entry.office === 'new-delhi'), open);
  assert.equal(unchanged.resolved.length, 0);

  const next = [...history, { report_date: '2026-01-11', decisions: 200 }];
  const resolved = updateForecastLedger(initial, { 'new-delhi': next });
  assert.equal(resolved.resolved.length, 1);
  const result = resolved.resolved[0];
  assert.equal(result.office, 'new-delhi');
  assert.equal(result.expected_date, '2026-01-11');
  assert.equal(result.actual_date, '2026-01-11');
  assert.equal(result.actual_decisions, 200);
  assert.equal(result.date_hit, true);
  assert.equal(result.count_hit, true);
  assert.equal(result.actual_week_start, '2026-01-05');
  const newOpen = resolved.open.find((entry) => entry.office === 'new-delhi');
  assert.equal(newOpen.issued_after, '2026-01-11');
  assert.equal(newOpen.expected_date, '2026-01-12');

  // A missed date and count are recorded as misses, never rewritten as hits.
  const missHistory = [...history, { report_date: '2026-01-12', decisions: 999 }];
  const missed = updateForecastLedger(initial, { 'new-delhi': missHistory });
  assert.equal(missed.resolved.length, 1);
  assert.equal(missed.resolved[0].date_hit, false);
  assert.equal(missed.resolved[0].count_hit, false);
});

test('real walk-forward backtest covers stored past lists without lookahead', () => {
  const histories = loadForecastHistories(ROOT);
  const backtest = buildForecastBacktest(histories);
  const normalized = Object.fromEntries(OFFICE_SLUGS.map((slug) => [slug, normalizeForecastHistory(histories[slug])]));
  assert.ok(backtest.cases.length > 50, 'expected a real multi-office backtest');
  assert.equal(backtest.offices.length, OFFICE_SLUGS.length);
  assert.equal(backtest.offices.reduce((sum, entry) => sum + entry.forecasts, 0), backtest.cases.length);
  assert.equal(backtest.weekly.reduce((sum, entry) => sum + entry.forecasts, 0), backtest.cases.length);
  assert.ok(backtest.cases.some((entry) => entry.date_hit === true));
  assert.ok(backtest.cases.some((entry) => entry.date_hit === false));
  assert.ok(backtest.cases.some((entry) => entry.count_hit === true));
  assert.ok(backtest.cases.some((entry) => entry.count_hit === false));
  for (const entry of backtest.cases) {
    const rows = normalized[entry.office];
    const actualIndex = rows.findIndex((row) => row.date === entry.actual_date);
    assert.ok(actualIndex >= FORECAST_MIN_DATE_HISTORY, `${entry.office} ${entry.actual_date} needs earlier history`);
    assert.equal(entry.history_count, actualIndex);
    assert.equal(entry.issued_after, rows[actualIndex - 1].date);
    assert.equal(rows[actualIndex].decisions, entry.actual_decisions);
    assert.equal(entry.date_hit, entry.expected_date === entry.actual_date);
    if (entry.expected_range) {
      assert.equal(entry.count_hit, entry.actual_decisions >= entry.expected_range.low && entry.actual_decisions <= entry.expected_range.high);
    } else {
      assert.equal(entry.count_hit, null);
    }
    assert.equal(entry.week_start, forecastWeekStart(entry.actual_date));
  }
  for (const week of backtest.weekly) {
    assert.equal(new Date(week.week_start + 'T00:00:00Z').getUTCDay(), 1, 'week buckets start on Monday');
  }
});

test('the committed ledger, backtest and page are in step with the stored archive', () => {
  const histories = loadForecastHistories(ROOT);
  const current = loadCurrentForecastState(ROOT);
  const committedLedger = JSON.parse(read('data/forecast-ledger.json'));
  const committedBacktest = JSON.parse(read('data/forecast-backtest.json'));
  assert.deepEqual(committedLedger, current.ledger);
  assert.deepEqual(committedBacktest, current.backtest);
  assert.equal(committedLedger.open.length, OFFICES.length);
  for (const slug of OFFICE_SLUGS) {
    const entry = committedLedger.open.find((item) => item.office === slug);
    assert.ok(entry, slug + ' is missing from the open forecast ledger');
    assert.ok(entry.issued_after);
    assert.ok(entry.date_status === 'forecast' || entry.date_status === 'not_enough_data');
    assert.ok(entry.range_status === 'forecast' || entry.range_status === 'not_enough_data');
  }
  const page = read('forecast-scoreboard.html');
  assert.match(page, /<h1>Irish visa publication forecast scoreboard<\/h1>/);
  assert.match(page, /data-forecast-office="new-delhi"/);
  assert.match(page, /Accuracy week by week/);
  assert.match(page, /Backtest against past lists/);
  assert.match(page, /forecast-ledger\.json/);
  assert.match(page, /forecast-backtest\.json/);
  assert.match(read('sitemap.xml'), /https:\/\/irishvisaupdatetracker\.pages\.dev\/forecast-scoreboard/);
  assert.match(read('site-chrome.css'), /sitebar-nav/);
  for (const slug of OFFICE_SLUGS) {
    assert.match(read(`${slug}-visa-decisions.html`), new RegExp(`data-office-forecast="${slug}"`));
    assert.match(read(`${slug}-visa-decisions.html`), /href="\/forecast-scoreboard"/);
  }
  assert.match(read('index.html'), /href="\/forecast-scoreboard"/);
  assert.equal(forecastPageHTML({ ledger: committedLedger, backtest: committedBacktest }), page);
});

test('renderers show not enough data and hit or miss rows for synthetic inputs', () => {
  const short = forecastOffice('new-delhi', dailyRows(3));
  const shortHtml = officeForecastHTML({ ...short, issued_after: '2026-01-03' });
  assert.match(shortHtml, /Not enough data/);
  assert.match(shortHtml, /href="\/forecast-scoreboard"/);
  assert.match(shortHtml, /href="\/reports\/new-delhi"/);

  const full = forecastOffice('new-delhi', dailyRows(10));
  const fullHtml = officeForecastHTML({ ...full, issued_after: '2026-01-10' });
  assert.match(fullHtml, /11 January 2026/);
  assert.match(fullHtml, /200 to 200/);
  assert.doesNotMatch(fullHtml, /Not enough data/);

  const ledger = updateForecastLedger(null, { 'new-delhi': dailyRows(10) });
  ledger.resolved.push({
    office: 'new-delhi', office_name: 'New Delhi', issued_after: '2026-01-10',
    expected_date: '2026-01-11', date_status: 'forecast', date_hit: false,
    expected_range: { low: 220, high: 230, unit: 'file_total', unit_label: 'Next file total' },
    range_status: 'forecast', count_hit: true, actual_date: '2026-01-12',
    actual_decisions: 225, actual_week_start: '2026-01-12'
  });
  const backtest = buildForecastBacktest({ 'new-delhi': dailyRows(10) });
  const body = forecastScoreboardBody({ ledger, backtest });
  assert.match(body, /Recorded forecast results/);
  assert.match(body, /Date result"><\/td>|Date result/);
  assert.match(body, /Miss/);
  assert.match(body, /Hit/);
  assert.match(body, /Not enough data/);
});
