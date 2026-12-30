import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  OFFICE_BY_SLUG,
  OFFICE_FILES,
  OFFICE_PAGES,
  OFFICE_SLUGS,
  SNAPSHOT_OFFICE_SLUGS,
  WEEKLY_OFFICE_SLUGS,
  isOfficeSlug,
} from '../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the shared office list matches the manifest and the data files', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'data_manifest.json'), 'utf8'));
  assert.deepEqual(OFFICE_SLUGS, manifest.offices.map((office) => office.slug));
  assert.equal(new Set(OFFICE_SLUGS).size, OFFICE_SLUGS.length);
  for (const file of OFFICE_FILES) assert.ok(fs.existsSync(path.join(ROOT, 'data', file)), file);
  for (const page of OFFICE_PAGES) assert.ok(fs.existsSync(path.join(ROOT, page)), page);
  assert.deepEqual([...WEEKLY_OFFICE_SLUGS], ['abu-dhabi', 'abuja', 'ankara']);
  assert.deepEqual([...SNAPSHOT_OFFICE_SLUGS], ['beijing', 'dublin']);
  assert.equal(isOfficeSlug('new-delhi'), true);
  assert.equal(isOfficeSlug('toronto'), false);
  for (const office of manifest.offices) {
    const shared = OFFICE_BY_SLUG[office.slug];
    assert.ok(shared, `${office.slug} has a shared entry`);
    assert.equal(shared.name, office.name, `${office.slug} name`);
    assert.equal(shared.sourceUrl, office.source_url, `${office.slug} source URL`);
  }
});

test('build helpers do not redeclare office names, pages, routes or sources', () => {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const officePages = read('tools/build/office-pages.mjs');
  assert.match(officePages, /const OFFICES = OFFICE_CONTENT\.map/);
  assert.doesNotMatch(officePages, /sourceUrl: 'https:\/\//);
  assert.doesNotMatch(officePages, /\bfile: '[a-z-]+-visa-decisions\.html'/);
  const monthly = read('tools/build/monthly-pages.mjs');
  assert.doesNotMatch(monthly, /const OFFICE_SOURCE_URLS =/);
  assert.match(monthly, /OFFICE_BY_SLUG\[slug\]\.sourceUrl/);
  const growth = read('tools/build/growth-pages.mjs');
  assert.doesNotMatch(growth, /source: 'https:\/\//);
  assert.match(growth, /source: shared\.sourceUrl/);
  const insight = read('tools/build/insight-data.mjs');
  assert.doesNotMatch(insight, /short: '(New Delhi|Beijing|Abu Dhabi|Abuja|Ankara|Dublin)'/);
  assert.match(insight, /short: shared\.name/);
  const seo = read('tools/build/office-seo.mjs');
  assert.match(seo, /export function fullDate\(value\) \{\s*return longDate\(value\);/);
});
