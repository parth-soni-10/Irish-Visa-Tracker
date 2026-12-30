import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { homepageSeo } from '../tools/build/deploy-inject-base.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const baseline = JSON.parse(read('data/search-console-baseline-2026-12-26.json')).supporting_studies.desktop_2026_11_29_to_2026_12_26;

test('desktop baseline records the real device rows and where the brief differed', () => {
  assert.equal(baseline.window.start, '2026-11-29');
  assert.equal(baseline.window.end, '2026-12-26');
  const mobile = baseline.devices.find((row) => row.device === 'MOBILE');
  const desktop = baseline.devices.find((row) => row.device === 'DESKTOP');
  assert.equal(mobile.impressions, 16923);
  assert.equal(mobile.clicks, 1079);
  assert.equal(mobile.average_position, 7.158718903267742);
  assert.equal(desktop.impressions, 5145);
  assert.equal(desktop.clicks, 174);
  assert.equal(desktop.average_position, 9.094849368318757);
  assert.ok(Math.abs(desktop.ctr - 0.03381924198250729) < 1e-12);
  assert.equal(baseline.brief_figures.desktop.views, 5232);
  assert.equal(baseline.brief_figures.mobile.views, 16767);
  assert.equal(baseline.desktop_top_queries[0].query, 'visa decisions ireland');
  assert.equal(baseline.desktop_top_queries[0].impressions, 439);
  assert.equal(baseline.desktop_top_pages[0].page, '/');
  assert.equal(baseline.desktop_top_pages[0].impressions, 3339);
  assert.equal(baseline.desktop_top_pages[2].page, '/nigeria-visa-decisions');
  assert.equal(baseline.desktop_top_pages[2].impressions, 79);
});

test('desktop rows name home and Nigeria wording that the new snippets use', () => {
  const homeQueries = baseline.desktop_page_query_notes.home;
  assert.match(homeQueries, /ireland visa decisions \(399 impressions, 7 clicks, 1\.75% CTR, pos 8\.12\)/);
  assert.match(homeQueries, /ireland visa decision \(339\/7\/2\.06%\/8\.40\)/);
  assert.match(homeQueries, /visa decision ireland \(163\/1\/0\.61%\/8\.98\)/);

  const manifest = JSON.parse(read('data/data_manifest.json'));
  const newDelhi = manifest.offices.find((office) => office.slug === 'new-delhi');
  const freshness = JSON.parse(read('data/freshness.json'));
  const currentDate = String(freshness.as_of || freshness.generated_at).slice(0, 10);
  const home = homepageSeo(newDelhi, currentDate);
  assert.match(home.title, /^Ireland visa decisions: /);
  assert.match(home.description, /^Ireland visa decisions by office: /);
  assert.match(home.description, /Not an approval rate\./);
  assert.ok(home.title.length <= 60);
  assert.ok(home.description.length <= 155);
  assert.ok(home.title.toLowerCase().includes('ireland visa decisions'));
  assert.ok(home.description.toLowerCase().includes('ireland visa decisions'));

  const nigeria = read('nigeria-visa-decisions.html');
  const title = (nigeria.match(/<title>([^<]+)<\/title>/) || [])[1] || '';
  const description = (nigeria.match(/<meta name="description" content="([^"]+)"/) || [])[1] || '';
  assert.match(title, /^Ireland visa decisions Abuja: /);
  assert.match(description, /^Visa decisions Ireland Abuja: /);
  assert.ok(title.toLowerCase().includes('ireland visa decisions abuja'));
  assert.ok(description.toLowerCase().includes('visa decisions ireland abuja'));
  assert.match(description, /Abuja office/);
  assert.match(description, /No count by nationality\./);
  assert.match(description, /Not an approval rate\./);
  assert.ok(title.length <= 60);
  assert.ok(description.length <= 155);
});

test('measured desktop snippet lengths stay inside the tested title and description limits', () => {
  const pages = baseline.truncation_check.pages;
  assert.ok(pages.length >= 8);
  for (const row of pages) {
    assert.ok(row.title_chars <= 60, `${row.page} title chars ${row.title_chars}`);
    assert.ok(row.title_px_at_20_arial <= 600, `${row.page} title px ${row.title_px_at_20_arial}`);
    assert.ok(row.description_chars <= 160, `${row.page} description chars ${row.description_chars}`);
  }
  assert.match(baseline.truncation_check.conclusion, /None of the measured titles is over 600px/);
  assert.match(baseline.truncation_check.conclusion, /the longest is 154/);
  assert.match(baseline.truncation_check.conclusion, /real gap is wording/);
});
