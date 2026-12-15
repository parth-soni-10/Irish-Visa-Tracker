import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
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
});
