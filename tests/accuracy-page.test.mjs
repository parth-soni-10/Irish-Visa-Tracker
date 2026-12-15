import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { accuracyPageResponse, MIN_ACCURACY_SAMPLE, summariseAccuracy } from '../functions/_lib/content/_accuracy-page.js';
import { estimateBaseline } from '../functions/api/predict.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fakeDb(rows, { fail = false } = {}) {
  return {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async run() { return { success: true, meta: {} }; },
        async all() {
          if (fail && /FROM wait_times/i.test(sql)) throw new Error('D1 read failed');
          return { results: /FROM wait_times/i.test(sql) ? rows : [] };
        },
        async first() { return null; },
      };
      return statement;
    },
  };
}

function envWith(rows, options = {}) {
  return {
    DB: fakeDb(rows, options),
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname !== '/accuracy.html') return new Response('missing', { status: 404 });
        return new Response(fs.readFileSync(path.join(ROOT, 'accuracy.html'), 'utf8'), {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
  };
}

const APPLIED = '2026-10-01';
const OFFICE = 'abu-dhabi';
const predicted = estimateBaseline({ embassy: OFFICE, visa_type: 'visit', application_date: APPLIED }).days;

function report({ office = OFFICE, visaType = 'visit', applied = APPLIED, decision = '2026-12-10', days = predicted } = {}) {
  return {
    office,
    visa_type: visaType,
    applied_date: applied,
    decided_date: decision,
    days_waited: days,
  };
}

function rowsFor(count, options = {}) {
  return Array.from({ length: count }, (_, index) => report({
    ...options,
    days: index < (options.within == null ? count : options.within) ? predicted : predicted + 1,
  }));
}

test('a share carries its base and a small base says too few, not a percentage', () => {
  const rows = [
    ...rowsFor(12, { within: 7 }),
    ...rowsFor(5, { office: 'abuja', within: 3 }),
    ...rowsFor(10, { office: 'ankara', decision: '2026-11-20', within: 10 }),
    report({ visaType: 'business' }),
    report({ visaType: 'business' }),
  ];
  const summary = summariseAccuracy(rows);
  assert.equal(summary.reports, 29);
  assert.equal(summary.scored, 27);
  assert.equal(summary.months.find((item) => item.month === '2026-12' && item.office === OFFICE).base, 12);
  assert.equal(summary.months.find((item) => item.month === '2026-12' && item.office === 'abuja').gated, true);
  assert.equal(summary.months.find((item) => item.month === '2026-11' && item.office === 'ankara').gated, false);
  assert.equal(summary.excluded[0][0], 'business');
  assert.equal(summary.excluded[0][1], 2);
});

test('the served page has the base next to each figure and the low-base words', async () => {
  const rows = [
    ...rowsFor(12, { within: 7 }),
    ...rowsFor(5, { office: 'abuja', within: 3 }),
    ...rowsFor(10, { office: 'ankara', decision: '2026-11-20', within: 10 }),
    report({ visaType: 'business' }),
  ];
  const response = await accuracyPageResponse(new Request('https://irishvisaupdatetracker.pages.dev/accuracy'), envWith(rows));
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /7 of 12 \(58\.3%\)/);
  assert.match(html, /Too few to say \(5 cases\)/);
  assert.match(html, /10 of 10 \(100%\)/);
  assert.match(html, /1 report is not counted/);
  assert.match(html, /not an official figure/i);
  assert.match(html, /may report late/i);
  assert.match(html, /The base is the number of reported cases/);
  assert.match(html, /Minimum sample|at least 10 cases/i);
  assert.doesNotMatch(html, /<meta name="robots" content="noindex"/);
  assert.match(html, /<meta name="viewport"/);
});

test('a base of exactly the minimum shows its share', () => {
  const summary = summariseAccuracy(rowsFor(MIN_ACCURACY_SAMPLE, { within: 6 }));
  assert.equal(summary.months[0].gated, false);
});

test('an empty store says there are no reports yet', async () => {
  const response = await accuracyPageResponse(new Request('https://irishvisaupdatetracker.pages.dev/accuracy'), envWith([]));
  const html = await response.text();
  assert.match(html, /No case reports yet/);
  assert.doesNotMatch(html, /<caption>Reported cases with an estimate/);
});

test('a report with no estimate is counted, not scored', () => {
  const summary = summariseAccuracy([report({ visaType: 'employment' })]);
  assert.equal(summary.reports, 1);
  assert.equal(summary.scored, 0);
  assert.match(summary.excluded[0][0], /employment/);
});

test('a database failure still returns the page and says the figures are unavailable', async () => {
  const response = await accuracyPageResponse(new Request('https://irishvisaupdatetracker.pages.dev/accuracy'), envWith([], { fail: true }));
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /figures are not available right now/);
  assert.match(html, /What this shows and what it does not/);
});
