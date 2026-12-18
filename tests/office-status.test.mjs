import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { OFFICE_STATUSES, officeSourceStatus, parseOfficeStatus, sourceStatus } from '../shared/office-status.js';
import { buildSearchIndex } from '../tools/search/build-search-index.mjs';

test('one office status type accepts known values and fails unknown values', () => {
  assert.deepEqual([...OFFICE_STATUSES], ['official', 'unverified', 'ocr_required', 'error']);
  for (const status of OFFICE_STATUSES) assert.equal(parseOfficeStatus(status), status);
  assert.equal(parseOfficeStatus(undefined), 'official');
  assert.throws(() => parseOfficeStatus('offical'), /Unknown office status "offical"/);
  assert.throws(() => parseOfficeStatus('partial'), /Unknown office status "partial"/);
});

test('source status maps known non-official states to unverified and rejects unknown ones', () => {
  assert.equal(sourceStatus('official'), 'official');
  assert.equal(sourceStatus('unverified'), 'unverified');
  assert.equal(sourceStatus('ocr_required'), 'unverified');
  assert.equal(sourceStatus('error'), 'unverified');
  assert.equal(officeSourceStatus({ data_status: 'official' }), 'official');
  assert.equal(officeSourceStatus({ data_status: 'unverified' }), 'unverified');
  assert.throws(() => officeSourceStatus({ data_status: 'mystery' }), /Unknown office status "mystery"/);
});

test('a build reader refuses an unknown office status', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-status-'));
  try {
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(path.join(dir, 'data', 'data_manifest.json'), JSON.stringify({
      offices: [{ slug: 'dublin', name: 'Dublin', report_date: '2026-12-01', status: 'mystery' }],
    }));
    fs.writeFileSync(path.join(dir, 'data', 'embassy-dublin.json'), JSON.stringify({
      office: 'dublin', report_date: '2026-12-01', data_status: 'mystery', decisions: [],
    }));
    assert.throws(
      () => buildSearchIndex({ root: dir, outFile: path.join(dir, 'index.json') }),
      /Unknown office status "mystery"/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
