import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  MIN_SAMPLE,
  INSUFFICIENT_MESSAGE,
  aggregateRows,
  buildMyPlaceDataset,
  buildTrends,
  isIsoDate,
  loadDecisionPeriods,
  lookupPeriod,
  monthKey,
  weekStart,
} from '../tools/data/decision-periods.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(ROOT, 'scripts', 'my-place.js'), 'utf8');

function client() {
  const sandbox = { window: {}, globalThis: {} };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'scripts/my-place.js' });
  return sandbox.IVMyPlace;
}

test('date keys and invalid dates are handled without inventing a day', () => {
  assert.equal(isIsoDate('2026-12-18'), true);
  assert.equal(isIsoDate('2026-02-30'), false);
  assert.equal(isIsoDate(''), false);
  assert.equal(isIsoDate('2026-12-18T00:00:00Z'), false);
  assert.equal(weekStart('2026-12-18'), '2026-12-14');
  assert.equal(weekStart('2026-12-20'), '2026-12-14');
  assert.equal(weekStart('2026-12-14'), '2026-12-14');
  assert.equal(weekStart('bad'), '');
  assert.equal(monthKey('2026-12-18'), '2026-12');
  assert.equal(monthKey('bad'), '');
});

test('aggregates exact, week and month windows from stored rows and skips missing dates', () => {
  const aggregates = aggregateRows([
    { date: '2026-12-14', decision: 'Approved' },
    { date: '2026-12-18', decision: 'Refused' },
    { date: '2026-11-30', decision: 'Approved' },
    { date: '', decision: 'Approved' },
    { decision: 'Refused' },
    { date: 'not-a-date', decision: 'Approved' },
  ]);
  assert.equal(aggregates.skipped, 3);
  assert.equal(aggregates.exact['2026-12-14'].total, 1);
  assert.equal(aggregates.exact['2026-12-18'].refused, 1);
  assert.equal(aggregates.week['2026-12-14'].total, 2);
  assert.equal(aggregates.week['2026-11-30'].total, 1);
  assert.equal(aggregates.month['2026-12'].total, 2);
  assert.equal(aggregates.month['2026-11'].total, 1);
  assert.equal(aggregates.minDate, '2026-11-30');
  assert.equal(aggregates.maxDate, '2026-12-18');

  const exact = lookupPeriod(aggregates, 'exact', '2026-12-14');
  assert.equal(exact.total, 1);
  assert.equal(exact.sufficient, false);
  const week = lookupPeriod(aggregates, 'week', '2026-12-18');
  assert.equal(week.total, 2);
  const month = lookupPeriod(aggregates, 'month', '2026-12-01');
  assert.equal(month.total, 2);
  const missing = lookupPeriod(aggregates, 'exact', '');
  assert.equal(missing.missingDate, true);
  assert.equal(missing.total, 0);
});

test('small samples stay insufficient while a full sample carries its base', () => {
  const rows = [];
  for (let i = 0; i < MIN_SAMPLE - 1; i += 1) rows.push({ date: '2026-12-18', decision: i % 3 ? 'Approved' : 'Refused' });
  const small = aggregateRows(rows);
  const result = lookupPeriod(small, 'exact', '2026-12-18');
  assert.equal(result.total, MIN_SAMPLE - 1);
  assert.equal(result.sufficient, false);

  rows.push({ date: '2026-12-18', decision: 'Approved' });
  const full = lookupPeriod(aggregateRows(rows), 'exact', '2026-12-18');
  assert.equal(full.total, MIN_SAMPLE);
  assert.equal(full.sufficient, true);
  assert.equal(full.approved + full.refused, full.total);
});

test('monthly trends split approved and refused, keep thin months out and never fabricate a median', () => {
  const offices = [{
    slug: 'abuja',
    name: 'Abuja',
    month: {
      '2026-11': { total: 60, approved: 40, refused: 20 },
      '2026-12': { total: 49, approved: 30, refused: 19 },
    },
  }];
  const trends = buildTrends(offices);
  assert.equal(trends.rows.length, 1);
  assert.equal(trends.rows[0].month, '2026-11');
  assert.equal(trends.rows[0].approved, 40);
  assert.equal(trends.rows[0].refused, 20);
  assert.equal(trends.rows[0].medianDays, null);
  assert.ok(Math.abs(trends.rows[0].approvedShare - 66.666) < 0.01);
  assert.equal(trends.thin.length, 1);
  assert.equal(trends.thin[0].month, '2026-12');
  assert.equal(trends.thin[0].total, 49);
  assert.equal(Object.hasOwn(trends.thin[0], 'approvedShare'), false);
});

test('the client lookup resolves exact, week and month keys and gates small samples', () => {
  const myPlace = client();
  const aggregates = aggregateRows([
    { date: '2026-12-18', decision: 'Approved' },
    { date: '2026-12-18', decision: 'Refused' },
  ]);
  const data = buildMyPlaceDataset([{
    slug: 'dublin',
    name: 'Dublin',
    kind: 'snapshot',
    reportDate: '2026-12-18',
    dateBasis: 'fetched',
    dateBasisLabel: 'capture date of the saved copy (not the application date)',
    ...aggregates,
  }]);
  const exact = myPlace.resolvePeriod(data, 'dublin', 'exact', '2026-12-18');
  assert.equal(exact.total, 2);
  assert.equal(exact.sufficient, false);
  assert.equal(myPlace.resolvePeriod(data, 'dublin', 'week', '2026-12-16').key, '2026-12-14');
  assert.equal(myPlace.resolvePeriod(data, 'dublin', 'month', '2026-12-01').key, '2026-12');
  const missing = myPlace.resolvePeriod(data, 'dublin', 'exact', 'bad');
  assert.equal(missing.missing, true);
  const html = myPlace.buildResultMarkup(data, { office: 'dublin', mode: 'exact', date: '2026-12-18' });
  assert.match(html, /Not enough data for this period yet/);
  assert.match(html, new RegExp(INSUFFICIENT_MESSAGE));
  assert.doesNotMatch(html, /Approved share/);
  const empty = myPlace.buildResultMarkup(data, { office: 'dublin', mode: 'month', date: '' });
  assert.match(empty, /Choose an office and a valid date/);
});

test('the client result states the missing application date instead of inventing share decided or days', () => {
  const myPlace = client();
  const rows = [];
  for (let i = 0; i < MIN_SAMPLE; i += 1) rows.push({ date: '2026-12-18', decision: i < 40 ? 'Approved' : 'Refused' });
  const aggregates = aggregateRows(rows);
  const data = buildMyPlaceDataset([{
    slug: 'dublin',
    name: 'Dublin',
    kind: 'snapshot',
    reportDate: '2026-12-18',
    dateBasis: 'fetched',
    dateBasisLabel: 'capture date of the saved copy (not the application date)',
    ...aggregates,
  }]);
  const html = myPlace.buildResultMarkup(data, { office: 'dublin', mode: 'exact', date: '2026-12-18' });
  assert.match(html, /50 stored decision records|50/);
  assert.match(html, /Approved share/);
  assert.match(html, /80\.0%/);
  assert.match(html, /Share of applications decided/);
  assert.match(html, /Not available: official files do not store application or submission dates/);
  assert.match(html, /Median days from application to decision/);
  assert.match(html, /Not calculated: no application date is stored/);
  assert.match(html, /not a prediction or advice/i);
  assert.match(html, /cannot say when a specific application will be decided/);
});

test('stored official offices load with dated rows and no invented application date field', () => {
  const periods = loadDecisionPeriods(ROOT);
  assert.equal(periods.length, 6);
  for (const office of periods) {
    assert.ok(office.rows > 0, `${office.slug} should have stored rows`);
    assert.ok(office.reportDate, `${office.slug} should have a report date`);
    assert.ok(office.dateBasis, `${office.slug} should keep its stored date basis`);
    for (const bucket of Object.values(office.exact)) {
      assert.equal(bucket.approved + bucket.refused <= bucket.total, true);
      assert.equal(Object.hasOwn(bucket, 'applicationDate'), false);
    }
  }
  const dublin = periods.find((office) => office.slug === 'dublin');
  assert.equal(dublin.dateBasis, 'fetched');
  assert.match(dublin.dateBasisLabel, /capture date/i);
  const dataset = buildMyPlaceDataset(periods);
  assert.equal(dataset.missingApplicationDate, true);
  assert.equal(dataset.minSample, MIN_SAMPLE);
});
