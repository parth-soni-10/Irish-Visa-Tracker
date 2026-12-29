import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

import { addDays, figureHistory, formatNumber, officeThroughput } from '../tools/build/when-data.mjs';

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
      assert.equal(EstimateRule.windowFor('2026-10-01', office, 'visit'), null, slug);
      continue;
    }
    const type = EstimateRule.visaTypeFor(office.reference.category);
    for (const date of ['2020-01-01', '2026-01-01', '2026-10-01', '2026-12-11']) {
      const shared = EstimateRule.estimateDates(date, office.reference.low_weeks, office.reference.high_weeks);
      const panel = CaseWatch.estimateDates(date, office.reference.low_weeks, office.reference.high_weeks);
      assert.deepEqual(panel, shared, `${slug} ${date}`);
      assert.deepEqual(EstimateRule.windowFor(date, office, type), shared, `${slug} ${date}`);
    }
  }
});

test('an office figure is used only for the visa type it names', () => {
  const date = '2026-10-01';
  const types = ['study', 'visit', 'business', 'employment', 'join-family', 'other'];
  for (const [slug, office] of Object.entries(figures.offices)) {
    const named = office.reference ? EstimateRule.visaTypeFor(office.reference.category) : null;
    for (const type of types) {
      const window = EstimateRule.windowFor(date, office, type);
      if (!named) {
        assert.equal(window, null, `${slug} has no figure for ${type}`);
        continue;
      }
      if (type === named) {
        assert.ok(window, `${slug} ${type} should have a window`);
      } else {
        assert.equal(window, null, `${slug} must not show the ${named} figure to ${type}`);
      }
    }
  }
  for (const slug of ['new-delhi', 'abu-dhabi']) {
    const ref = figures.offices[slug].reference;
    assert.ok(ref, `${slug} needs a reference for this check`);
    const type = EstimateRule.visaTypeFor(ref.category);
    const expected = EstimateRule.estimateDates(date, ref.low_weeks, ref.high_weeks);
    assert.equal(EstimateRule.windowFor(date, figures.offices[slug], type).low, expected.low);
    const other = EstimateRule.visaTypes().map((entry) => entry.key).find((key) => key !== type);
    assert.equal(EstimateRule.windowFor(date, figures.offices[slug], other), null);
  }
});

test('the figure is labelled with its own type and the range reads as words', () => {
  const ref = (category, text, low, high) => ({ reference: { category, text, low_weeks: low, high_weeks: high } });
  assert.equal(EstimateRule.figureLabel(ref('Visit', '6-8 weeks', 6, 8), 'visit'), 'Visit applications: 6 to 8 weeks');
  assert.equal(EstimateRule.figureLabel(ref('Tourist', '6-8 weeks', 6, 8), 'visit'), 'Tourist applications: 6 to 8 weeks');
  assert.equal(EstimateRule.figureLabel(ref('Visit', '20 working days', 4, 4), 'visit'), 'Visit applications: 20 working days');
  assert.equal(EstimateRule.figureLabel(ref('Visit', '6-8 weeks', 6, 8), 'study'), 'Visit applications: 6 to 8 weeks');
  assert.equal(EstimateRule.figureLabel({ reference: null }, 'visit'), '');
  assert.equal(EstimateRule.visaLabel('visit'), 'Visit / Tourist');
  assert.equal(EstimateRule.isVisaType('made-up'), false);
});

test('a non-reference type uses its own published words, including months', () => {
  const date = '2026-10-01';
  const withCategories = (categories) => ({ reference: null, categories });
  const study = EstimateRule.wordsWindowFor(date, withCategories([{ name: 'Study', text: '4-8 weeks' }]), 'study');
  assert.equal(study.words, '4-8 weeks');
  assert.equal(study.low, '2026-10-29');
  assert.equal(study.high, '2026-11-26');
  assert.equal(study.noWeekCount, false);

  const family = EstimateRule.wordsWindowFor(date, withCategories([{ name: 'Join Family', text: '12 months' }]), 'join-family');
  assert.equal(family.words, '12 months');
  assert.equal(family.noWeekCount, true);
  assert.equal(family.low, '2027-10-01');

  const upTo = EstimateRule.estimateWords(date, EstimateRule.parseOfficialWords('up to 3 months'));
  assert.equal(upTo.low, '2026-10-01');
  assert.equal(upTo.high, '2027-01-01');
  assert.equal(upTo.noWeekCount, true);

  // Two different Study rows stay unresolved; an open-ended row gets no window.
  const ambiguous = withCategories([
    { name: 'Study (third level)', text: '20 working days' },
    { name: 'Study (English language)', text: '60 working days' },
  ]);
  assert.equal(EstimateRule.wordsWindowFor(date, ambiguous, 'study'), null);
  const openEnded = withCategories([{ name: 'Join Family', text: '24 months plus' }]);
  assert.equal(EstimateRule.wordsWindowFor(date, openEnded, 'join-family'), null);
  assert.match(read('scripts/when-will-i-hear.js'), /Official words, no week count/);
  assert.match(read('scripts/when-will-i-hear.js'), /wordsWindowFor/);
});

test('the panel and its office page return the same window for the shared type', () => {
  const date = '2026-10-01';
  for (const [slug, office] of Object.entries(figures.offices)) {
    if (!office.reference) continue;
    const type = EstimateRule.visaTypeFor(office.reference.category);
    assert.deepEqual(CaseWatch.windowFor(date, office, type), EstimateRule.windowFor(date, office, type), slug);
    assert.equal(CaseWatch.windowFor(date, office, 'study'), null, `${slug} panel must not borrow another type`);

    const html = read(`when-will-i-hear-${slug}.html`);
    assert.match(html, /data-when-visa/, `${slug} has no visa selector`);
    for (const option of EstimateRule.visaTypes()) {
      assert.match(html, new RegExp(`<option value="${option.key}">${option.label}</option>`), `${slug} is missing ${option.key}`);
    }
  }
  assert.match(read('scripts/case-watch.js'), /rule\.figureFor\(office, item\.visa\)/);
  assert.match(read('scripts/case-watch.js'), /windowFor\(item\.submitted, office, item\.visa\)/);
  assert.doesNotMatch(read('scripts/case-watch.js'), /lowWeeks\s*\*\s*7|86400000/);
  assert.match(read('scripts/when-will-i-hear.js'), /EstimateRule\.windowFor\(value, office, visaType\)/);
  assert.doesNotMatch(read('scripts/when-will-i-hear.js'), /indexOf\('visit'\)/);
  for (const slug of SLUGS) {
    assert.doesNotMatch(read(`when-will-i-hear-${slug}.html`), /does not ask for a visa type/);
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
    assert.deepEqual(payload.categories, figures.offices[slug].categories || [], `${slug} embeds different category words`);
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
  const noReference = Object.entries(figures.offices).filter(([, office]) => !office.reference);
  for (const [slug, office] of noReference) {
    assert.equal(EstimateRule.windowFor('2026-10-01', office, 'visit'), null);
    const html = read(`when-will-i-hear-${slug}.html`);
    assert.match(html, /No official average/);
    assert.match(html, /No window can be shown|no window can be shown/);
    assert.match(html, /No figure to list/);
    const throughput = officeThroughput(slug, reports[slug]);
    if (throughput.count != null) {
      const count = formatNumber(throughput.count);
      assert.ok(html.includes(count), `${slug} should show its real published count`);
    }
  }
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
