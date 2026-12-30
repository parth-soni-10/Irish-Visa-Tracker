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
const store = new Map();
const sandbox = {
  window: { EstimateRule: ruleSandbox.window.EstimateRule },
  console,
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  },
};
sandbox.globalThis = sandbox.window;
vm.runInNewContext(source, sandbox, { filename: 'scripts/case-watch.js' });
const CaseWatch = sandbox.window.CaseWatch;
const EstimateRule = ruleSandbox.window.EstimateRule;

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

test('official words make a date range, and months are not turned into weeks', () => {
  const within = EstimateRule.parseOfficialWords('within 6 to 8 weeks');
  assert.equal(within.unit, 'weeks');
  assert.equal(within.lowAmount, 6);
  assert.equal(within.highAmount, 8);
  assert.equal(within.noWeekCount, false);
  const weeks = EstimateRule.estimateWords('2026-01-15', within);
  assert.equal(weeks.low, '2026-02-26');
  assert.equal(weeks.high, '2026-03-12');

  const upTo = EstimateRule.parseOfficialWords('up to 3 months');
  assert.equal(upTo.unit, 'months');
  assert.equal(upTo.lowAmount, 0);
  assert.equal(upTo.highAmount, 3);
  assert.equal(upTo.noWeekCount, true);
  const months = EstimateRule.estimateWords('2026-01-15', upTo);
  assert.equal(months.low, '2026-01-15');
  assert.equal(months.high, '2026-04-15');
  assert.equal(months.noWeekCount, true);
  assert.equal(EstimateRule.addMonths('2026-01-31', 1), '2026-02-28');
});

test('a real office row gives the other visa type a window from its own words', () => {
  const newDelhi = figures.offices['new-delhi'];
  const study = EstimateRule.wordsWindowFor('2026-10-01', newDelhi, 'study');
  assert.equal(study.words, '4-8 weeks');
  assert.equal(study.low, '2026-10-29');
  assert.equal(study.high, '2026-11-26');
  assert.equal(study.noWeekCount, false);

  const family = EstimateRule.wordsWindowFor('2026-10-01', newDelhi, 'join-family');
  assert.equal(family.words, '12 months');
  assert.equal(family.noWeekCount, true);
  assert.equal(family.low, '2027-10-01');
  assert.equal(family.high, '2027-10-01');

  // The reference type keeps the existing week rule, and two different figures
  // for one type are never collapsed into one.
  assert.equal(EstimateRule.wordsWindowFor('2026-10-01', newDelhi, 'visit'), null);
  const beijingStudy = EstimateRule.categoryFigureFor(figures.offices['beijing'], 'study');
  assert.equal(beijingStudy.ambiguous, true);
  assert.equal(EstimateRule.wordsWindowFor('2026-10-01', figures.offices['beijing'], 'study'), null);
});

test('text with no range stays a clear no-window and invents no date', () => {
  assert.equal(EstimateRule.parseOfficialWords(''), null);
  assert.equal(EstimateRule.parseOfficialWords('Priority processing'), null);
  assert.equal(EstimateRule.parseOfficialWords('24 months plus').openEnded, true);
  assert.equal(EstimateRule.wordsWindowFor('2026-10-01', figures.offices['abu-dhabi'], 'join-family'), null);
  assert.equal(EstimateRule.wordsWindowFor('2026-10-01', figures.offices['ankara'], 'join-family'), null);
  assert.match(source, /Official words, no week count/);
  assert.match(source, /Those words name no usable date range/);
});

test('an edit saves the same case in place and survives a reload', () => {
  store.clear();
  store.set('visa-case-watch', JSON.stringify({
    number: '48850812', office: 'new-delhi', visa: 'visit', submitted: '2026-10-01',
    weeks: 8, lowWeeks: 6, reportDate: '2026-12-10', checkedAt: '2026-12-10T00:00:00.000Z',
  }));
  const saved = CaseWatch.saveEditedCase(CaseWatch.readCase(), {
    office: 'beijing', visa: 'study', submitted: '2026-11-01',
  });
  assert.ok(saved);
  const reloaded = CaseWatch.readCase();
  assert.equal(reloaded.number, '48850812');
  assert.equal(reloaded.office, 'beijing');
  assert.equal(reloaded.visa, 'study');
  assert.equal(reloaded.submitted, '2026-11-01');
  assert.equal(reloaded.weeks, null);
  assert.equal(store.size, 1);
  assert.equal(CaseWatch.saveEditedCase(reloaded, { office: 'mars', visa: 'study', submitted: '2026-11-01' }), null);
  assert.equal(CaseWatch.saveEditedCase(reloaded, { office: 'beijing', visa: 'study', submitted: '2099-01-01' }), null);
  assert.equal(CaseWatch.saveEditedCase(reloaded, { office: 'beijing', visa: 'made-up', submitted: '2026-11-01' }), null);
});

test('the saved case has one Edit control and a Save and Cancel form', () => {
  assert.match(source, /id="case-watch-edit"/);
  assert.match(source, /id="case-watch-edit-form"/);
  assert.match(source, /id="case-watch-edit-office"/);
  assert.match(source, /id="case-watch-edit-visa"/);
  assert.match(source, /id="case-watch-edit-date"/);
  assert.match(source, />Save<\/button>/);
  assert.match(source, />Cancel<\/button>/);
  assert.match(source, /saveEditedCase\(item/);
  assert.match(source, /'visa-case-watch'/);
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
  assert.match(html, /<script src="\/scripts\/case-watch\.js" defer data-lazy="watch"><\/script>/);
  const index = fs.readFileSync(new URL('../scripts/index.js', import.meta.url), 'utf8');
  assert.match(index, /id="case-watch"/);
  assert.match(index, /window\.CaseWatch\.mount\(\)/);
});
