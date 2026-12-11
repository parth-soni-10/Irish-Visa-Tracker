import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

const source = fs.readFileSync(new URL('../scripts/case-watch.js', import.meta.url), 'utf8');
const ruleSandbox = { window: {}, console };
ruleSandbox.globalThis = ruleSandbox.window;
vm.runInNewContext(
  fs.readFileSync(new URL('../scripts/estimate-rule.js', import.meta.url), 'utf8'),
  ruleSandbox,
  { filename: 'scripts/estimate-rule.js' }
);
const sandbox = { window: { EstimateRule: ruleSandbox.window.EstimateRule }, console };
sandbox.globalThis = sandbox.window;
vm.runInNewContext(source, sandbox, { filename: 'scripts/case-watch.js' });
const CaseWatch = sandbox.window.CaseWatch;

const figures = JSON.parse(
  fs.readFileSync(new URL('../data/processing-times.json', import.meta.url), 'utf8')
);

test('a changed office figure produces the plain change line', () => {
  const change = CaseWatch.detectChange(
    'New Delhi',
    { weeks: 9, reportDate: '2026-12-09' },
    { weeks: 8, reportDate: '2026-12-10' }
  );
  assert.equal(change.kind, 'figure');
  assert.equal(change.text, 'New figures today: New Delhi is now 8 weeks, was 9.');
});

test('a new report with the same figure is reported as a file change', () => {
  const change = CaseWatch.detectChange(
    'New Delhi',
    { weeks: 8, reportDate: '2026-12-09' },
    { weeks: 8, reportDate: '2026-12-10' }
  );
  assert.equal(change.kind, 'report');
  assert.match(change.text, /^New office file: 10 Dec 2026 \(was 9 Dec 2026\)\./);
  assert.match(change.text, /still 8 weeks/);
});

test('no change returns null, and a first visit has no baseline', () => {
  assert.equal(
    CaseWatch.detectChange('New Delhi', { weeks: 8, reportDate: '2026-12-10' }, { weeks: 8, reportDate: '2026-12-10' }),
    null
  );
  assert.equal(
    CaseWatch.detectChange('New Delhi', null, { weeks: 8, reportDate: '2026-12-10' }),
    null
  );
  assert.equal(
    CaseWatch.detectChange('Abuja', { weeks: null, reportDate: '2026-12-04' }, { weeks: null, reportDate: '2026-12-04' }),
    null
  );
});

test('the estimate counts weeks from the submission date', () => {
  const estimate = CaseWatch.estimateDates('2026-01-01', 6, 8);
  assert.equal(estimate.low, '2026-02-12');
  assert.equal(estimate.high, '2026-02-26');
  assert.equal(estimate.primary, '2026-02-26');
  assert.equal(CaseWatch.estimateDates('not-a-date', 6, 8), null);
  assert.equal(CaseWatch.estimateDates('2026-01-01', 8, 6), null);
});

test('the number matches compact rows and office rows, ignoring formatting', () => {
  const compact = [['2026-12-10', '48850812', 'Approved'], ['2026-12-10', '53698062', 'Refused']];
  const plain = (value) => value && { date: value.date, decision: value.decision };
  assert.equal(JSON.stringify(plain(CaseWatch.matchDecision('IRL 4885-0812', compact))), JSON.stringify({ date: '2026-12-10', decision: 'Approved' }));
  assert.equal(JSON.stringify(plain(CaseWatch.matchDecision('53698062', compact))), JSON.stringify({ date: '2026-12-10', decision: 'Refused' }));
  assert.equal(CaseWatch.matchDecision('99999999', compact), null);
  assert.equal(
    JSON.stringify(plain(CaseWatch.matchDecision('48850812', [{ date: '2026-12-09', number: '48850812', decision: 'Refused' }]))),
    JSON.stringify({ date: '2026-12-09', decision: 'Refused' })
  );
  assert.equal(
    JSON.stringify(plain(CaseWatch.matchDecision('48850812', CaseWatch.decisionsFromPayload({ decisions: compact })))),
    JSON.stringify({ date: '2026-12-10', decision: 'Approved' })
  );
});

test('every office has a source, and each reference is a valid published range', () => {
  assert.deepEqual(Object.keys(figures.offices).sort(), [
    'abu-dhabi', 'abuja', 'ankara', 'beijing', 'dublin', 'new-delhi'
  ]);
  for (const [slug, office] of Object.entries(figures.offices)) {
    assert.match(office.source_url, /^https:\/\//, slug);
    if (office.reference == null) {
      assert.ok(office.note, `${slug} must say why there is no figure`);
      continue;
    }
    assert.ok(office.reference.text, `${slug} needs the published text`);
    assert.ok(office.reference.low_weeks > 0, `${slug} needs a positive low week`);
    assert.ok(office.reference.high_weeks >= office.reference.low_weeks, `${slug} range must be ordered`);
    assert.ok(CaseWatch.estimateDates('2026-10-01', office.reference.low_weeks, office.reference.high_weeks));
  }
});

test('the watch panel asks for a visa type and labels the figure with it', () => {
  const index = fs.readFileSync(new URL('../scripts/index.js', import.meta.url), 'utf8');
  assert.match(index, /id="case-watch-visa"/);
  assert.match(index, /<option value="visit">Visit \/ Tourist<\/option>/);
  assert.match(source, /if \(!root\.EstimateRule \|\| !root\.EstimateRule\.isVisaType\(visa\)\)/);
  assert.match(source, /visa: visa,/);
  assert.match(source, /rule\.figureLabel\(office, item\.visa\)/);
  assert.match(source, /The office figure is for ' \+\n        esc\(official\.category\)/);
});

test('the number is never put in a URL, title, history or analytics call', () => {
  assert.doesNotMatch(source, /document\.title/);
  assert.doesNotMatch(source, /location\./);
  assert.doesNotMatch(source, /history\./);
  assert.doesNotMatch(source, /URLSearchParams/);
  assert.doesNotMatch(source, /trackConversion/);
});

test('the home page loads the panel and its script', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="\/scripts\/case-watch\.js" defer><\/script>/);
  const index = fs.readFileSync(new URL('../scripts/index.js', import.meta.url), 'utf8');
  assert.match(index, /id="case-watch"/);
  assert.match(index, /window\.CaseWatch\.mount\(\)/);
});
