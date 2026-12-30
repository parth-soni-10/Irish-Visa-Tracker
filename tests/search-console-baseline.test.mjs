import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_BASELINE_FILE,
  diffBaseline,
  validateBaseline,
  windowForEnd,
} from '../tools/search/search-console-baseline.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, DEFAULT_BASELINE_FILE), 'utf8'));

test('Search Console baseline keeps one merged shape with the real 27 November to 24 December totals', () => {
  assert.equal(validateBaseline(baseline), true);
  assert.equal(baseline.window.start, '2026-11-27');
  assert.equal(baseline.window.end, '2026-12-24');
  assert.equal(baseline.window.days, 28);
  assert.deepEqual(windowForEnd('2027-01-17'), { start: '2026-12-21', end: '2027-01-17', days: 28 });

  assert.equal(baseline.totals.clicks, 1249);
  assert.equal(baseline.totals.impressions, 22246);
  assert.ok(Math.abs(baseline.totals.ctr - 0.05614492493032455) < 1e-12);
  assert.ok(Math.abs(baseline.totals.position - 7.627798255866223) < 1e-12);
  assert.deepEqual(baseline.devices.map((row) => [row.device, row.clicks, row.impressions]), [
    ['MOBILE', 1067, 16767],
    ['DESKTOP', 171, 5232],
    ['TABLET', 11, 247],
  ]);
  assert.deepEqual(baseline.countries.slice(0, 3).map((row) => [row.country, row.clicks, row.impressions]), [
    ['irl', 642, 9509],
    ['ind', 233, 5257],
    ['pak', 75, 1427],
  ]);
  assert.equal(baseline.queries[0].query, 'ireland visa decisions today');
  assert.equal(baseline.queries[0].clicks, 140);
  assert.equal(baseline.queries[0].impressions, 1703);
  assert.equal(baseline.pages[0].page, '/');
  assert.equal(baseline.pages[0].clicks, 1157);
  assert.equal(baseline.pages[0].impressions, 19515);
  assert.equal(baseline.query_pages.length, 110);
  assert.equal(baseline.context_windows.last_3_months.totals.clicks, 1324);
  assert.equal(baseline.context_windows.last_3_months.totals.impressions, 24866);
  assert.equal(baseline.context_windows.last_16_months.totals.clicks, 1324);
  assert.equal(baseline.context_windows.last_16_months.earliest_date, '2026-11-07');
  assert.equal(baseline.supporting_studies.nigeria_2026_11_29_to_2026_12_26.page_queries.length, 31);
  assert.equal(baseline.supporting_studies.desktop_2026_11_29_to_2026_12_26.devices.find((row) => row.device === 'MOBILE').impressions, 16923);
  assert.equal(baseline.supporting_studies.new_delhi_2026_11_29_to_2026_12_26_and_2026_09_26_to_2026_12_26.windows.last_28_days.start, '2026-11-29');
  assert.equal(baseline.brief_check.desktop_mobile_brief_matches.desktop.impressions, 5232);
  assert.equal(baseline.brief_check.brief_query_matches[0].impressions, 131);

  const selfDiff = diffBaseline(baseline, baseline);
  assert.equal(selfDiff.totals.clicks.delta, 0);
  assert.equal(selfDiff.totals.impressions.delta, 0);
  assert.equal(selfDiff.queries.length, baseline.queries.length);
});
