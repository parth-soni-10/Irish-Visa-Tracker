import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

import { addDays, figureHistory, formatNumber, officeThroughput } from '../tools/when-data.mjs';

const ROOT = new URL('../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, ROOT), 'utf8');
const ruleSandbox = { window: {}, console };
ruleSandbox.globalThis = ruleSandbox.window;
vm.runInNewContext(read('scripts/estimate-rule.js'), ruleSandbox, { filename: 'scripts/estimate-rule.js' });
const EstimateRule = ruleSandbox.window.EstimateRule;

const watchSandbox = { window: { EstimateRule }, console };
watchSandbox.globalThis = watchSandbox.window;
vm.runInNewContext(read('scripts/case-watch.js'), watchSandbox, { filename: 'scripts/case-watch.js' });
const CaseWatch = watchSandbox.window.CaseWatch;
const figures = JSON.parse(read('data/processing-times.json'));
const reports = JSON.parse(read('data/reports/index.json')).offices || {};

const SLUGS = Object.keys(figures.offices);

test('the watch panel and the pages call the same estimate rule', () => {
  for (const [slug, office] of Object.entries(figures.offices)) {
    if (!office.reference) {
      assert.equal(EstimateRule.windowFor('2026-10-01', office), null, slug);
      continue;
    }
    for (const date of ['2020-01-01', '2026-01-01', '2026-10-01', '2026-12-11']) {
      const shared = EstimateRule.estimateDates(date, office.reference.low_weeks, office.reference.high_weeks);
      const panel = CaseWatch.estimateDates(date, office.reference.low_weeks, office.reference.high_weeks);
      assert.deepEqual(panel, shared, `${slug} ${date}`);
      assert.deepEqual(EstimateRule.windowFor(date, office), shared, `${slug} ${date}`);
    }
  }
});

test('the shared rule counts whole weeks and rejects impossible dates or ranges', () => {
  const estimate = EstimateRule.estimateDates('2026-01-01', 6, 8);
  assert.equal(estimate.low, '2026-02-12');
  assert.equal(estimate.high, '2026-02-26');
  assert.equal(estimate.primary, '2026-02-26');
  assert.equal(EstimateRule.estimateDates('2026-02-31', 6, 8), null);
  assert.equal(EstimateRule.estimateDates('2026-01-01', 8, 6), null);
  assert.equal(EstimateRule.estimateDates('', 6, 8), null);
});

test('the pages and the home panel load the rule before their own script', () => {
  for (const slug of SLUGS) {
    const html = read(`when-will-i-hear-${slug}.html`);
    const rule = html.indexOf('/scripts/estimate-rule.js');
    const page = html.indexOf('/scripts/when-will-i-hear.js');
    assert.ok(rule > -1, `${slug} is missing the shared rule`);
    assert.ok(page > rule, `${slug} loads its script before the rule`);
    assert.match(html, /data-when-form/);
    assert.match(html, /data-when-result/);
    assert.match(html, /<input[^>]+type="date"/);
    assert.match(html, /<title>.+ visa: when will I hear about my application\?<\/title>/);
    assert.match(html, /name="description" content="[^"]+"/);
    assert.match(html, new RegExp(`rel="canonical" href="https://irishvisaupdatetracker\\.pages\\.dev/when-will-i-hear-${slug}"`));
    const payload = JSON.parse((html.match(/id="when-office">([^<]+)</) || [])[1] || 'null');
    assert.ok(payload, `${slug} has no embedded office record`);
    assert.deepEqual(payload.reference, figures.offices[slug].reference, `${slug} embeds a different figure`);
    const throughput = officeThroughput(slug, reports[slug]);
    if (throughput.count != null) {
      assert.match(html, new RegExp(formatNumber(throughput.count)), `${slug} does not show its throughput count`);
    }
    if (figures.offices[slug].reference) {
      assert.ok(html.includes(figures.offices[slug].reference.text), `${slug} does not show its official figure`);
    }
  }
  const home = read('index.html');
  assert.ok(home.indexOf('/scripts/estimate-rule.js') > -1, 'home page is missing the shared rule');
  assert.ok(home.indexOf('/scripts/estimate-rule.js') < home.indexOf('/scripts/case-watch.js'));
  assert.match(read('scripts/case-watch.js'), /root\.EstimateRule/);
  assert.match(read('scripts/when-will-i-hear.js'), /EstimateRule\.windowFor/);
  assert.doesNotMatch(read('scripts/when-will-i-hear.js'), /86400000|lowWeeks\s*\*\s*7/);
});

test('every office decision page and the all-pages sheet link to its page', () => {
  for (const slug of SLUGS) {
    const page = read(`${slug}-visa-decisions.html`);
    assert.match(page, new RegExp(`href="/when-will-i-hear-${slug}"`), `${slug} decision page has no link`);
    const when = read(`when-will-i-hear-${slug}.html`);
    assert.match(when, /All pages<\/summary>/);
    assert.match(when, new RegExp(`href="/when-will-i-hear-${slug}"`));
    const sitemap = read('sitemap.xml');
    assert.match(sitemap, new RegExp(`/when-will-i-hear-${slug}</loc>`), `${slug} is not in the sitemap`);
  }
});

test('an office with no official average has no window and says so', () => {
  for (const slug of ['abuja', 'dublin']) {
    const office = figures.offices[slug];
    assert.equal(office.reference, null);
    assert.equal(EstimateRule.windowFor('2026-10-01', office), null);
    const html = read(`when-will-i-hear-${slug}.html`);
    assert.match(html, /No official average/);
    assert.match(html, /No window can be shown|no window can be shown/);
    assert.match(html, /No figure to list/);
  }
  assert.match(read('when-will-i-hear-abuja.html'), /636/, 'Abuja should show its real four-week count');
  assert.match(read('when-will-i-hear-dublin.html'), /10/, 'Dublin should show the newest Tuesday count');
});

test('throughput uses the dated reports and never invents a total', () => {
  const weekly = officeThroughput('abuja', [
    { report_date: '2026-12-06', decisions: 420 },
    { report_date: '2026-11-21', decisions: 216 },
    { report_date: '2026-10-01', decisions: 999 },
  ]);
  assert.equal(weekly.kind, 'weekly');
  assert.equal(weekly.count, 636);
  assert.equal(weekly.endDate, '2026-12-06');
  assert.equal(weekly.reports, 2);

  const cumulative = officeThroughput('new-delhi', [
    { report_date: '2026-12-10', decisions: 1000 },
    { report_date: '2026-11-12', decisions: 900 },
    { report_date: '2026-10-01', decisions: 800 },
  ]);
  assert.equal(cumulative.kind, 'cumulative');
  assert.equal(cumulative.count, 100);
  assert.equal(cumulative.baselineDate, '2026-11-12');

  const dublin = officeThroughput('dublin', [
    { report_date: '2026-12-09', decisions: 10 },
    { report_date: '2026-11-30', decisions: 4848 },
  ]);
  assert.equal(dublin.available, false);
  assert.equal(dublin.kind, 'newest');
  assert.equal(dublin.count, 10);
  assert.equal(dublin.stored, 4848);
  assert.match(dublin.reason, /does not publish a four-week total/);

  const noFiles = officeThroughput('ankara', []);
  assert.equal(noFiles.available, false);
  assert.equal(noFiles.count, undefined);
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('the recorded history ends at the current published figure', () => {
  for (const [slug, office] of Object.entries(figures.offices)) {
    const history = figureHistory(office);
    if (!office.reference) {
      assert.equal(history.length, 0, slug);
      continue;
    }
    const last = history[history.length - 1];
    assert.equal(Number(last.low_weeks), Number(office.reference.low_weeks), slug);
    assert.equal(Number(last.high_weeks), Number(office.reference.high_weeks), slug);
    assert.equal(String(last.text), String(office.reference.text), slug);
    assert.match(String(last.recorded_at), /^\d{4}-\d{2}-\d{2}$/, slug);
  }
});
