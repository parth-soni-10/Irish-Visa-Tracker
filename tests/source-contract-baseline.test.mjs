import assert from 'node:assert/strict';
import { test } from 'node:test';

import { acceptsForOffice, preserveUnavailableOffices, violationsFor } from '../tools/qa/source-contract-probe.mjs';

test('accepting a contract carries blocked and OCR-required offices forward', () => {
  const previous = {
    dublin: { sha256: 'old-dublin', rows: 40 },
    ankara: { sha256: 'old-ankara', rows: 174 },
    london: { sha256: 'old-london', rows: 20 },
  };
  const accepted = {
    london: { sha256: 'new-london', rows: 21 },
  };

  preserveUnavailableOffices(accepted, previous, new Set(['dublin', 'ankara', 'new-office']));

  assert.deepEqual(accepted.london, { sha256: 'new-london', rows: 21 });
  assert.deepEqual(accepted.dublin, { sha256: 'old-dublin', rows: 40 });
  assert.deepEqual(accepted.ankara, { sha256: 'old-ankara', rows: 174 });
  assert.equal(accepted['new-office'], undefined);
});

test('targeted acceptance applies the accept policy only to the named office', () => {
  assert.equal(acceptsForOffice(true, 'beijing', 'beijing'), true);
  assert.equal(acceptsForOffice(true, 'beijing', 'new-delhi'), false);
  assert.equal(acceptsForOffice(true, '', 'new-delhi'), true);
  assert.equal(acceptsForOffice(false, 'beijing', 'beijing'), false);
});

test('configured spreadsheet extensions are accepted and listed as content changes', () => {
  const config = {
    minRows: 10,
    requiredMarkers: [],
    acceptedExtensions: ['.ods', '.xlsx'],
  };
  const previous = {
    file_extension: '.ods',
    content_type: 'application/vnd.oasis.opendocument.spreadsheet',
    report_date: '2026-12-04',
    bytes: 100,
    rows: 10,
    sha256: 'old',
  };
  const current = {
    page_status: 200,
    rows: 10,
    file_extension: '.xlsx',
    content_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    report_date: '2026-12-04',
    bytes: 200,
    sha256: 'new',
    text: '',
  };

  const result = violationsFor('new-delhi', config, current, previous);
  assert.deepEqual(result.violations, []);
  assert.ok(result.changes.includes('new-delhi: file type .ods -> .xlsx'));
  assert.ok(result.changes.includes('new-delhi: content type application/vnd.oasis.opendocument.spreadsheet -> application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
});

test('accept clears a reviewed file type and content type change', () => {
  const config = {
    minRows: 10,
    requiredMarkers: ['decisions?\\s+for\\s+period', 'approved', 'refused'],
  };
  const previous = {
    file_extension: '.pdf',
    content_type: 'application/pdf',
    report_date: '2026-11-22',
    bytes: 100,
    rows: 10,
    sha256: 'old',
  };
  const current = {
    page_status: 200,
    rows: 10,
    file_extension: '.ods',
    content_type: 'application/vnd.oasis.opendocument.spreadsheet',
    report_date: '2026-12-01',
    bytes: 200,
    sha256: 'new',
    text: 'Decisions for period 01/01/2026 to 01/12/2026 Approved Refused',
  };

  const rejected = violationsFor('beijing', config, current, previous);
  assert.equal(rejected.violations.length, 2, 'normal probe must flag the type change');
  assert.deepEqual(violationsFor('beijing', config, current, previous, true).violations, []);
});

test('accept does not bypass the report-date guard', () => {
  const config = { minRows: 1, requiredMarkers: [] };
  const previous = { report_date: '2026-11-22', bytes: 1, rows: 1, sha256: 'old' };
  const current = {
    page_status: 200,
    rows: 1,
    report_date: '2026-11-01',
    bytes: 2,
    sha256: 'new',
    text: '',
  };
  assert.match(
    violationsFor('beijing', config, current, previous, true).violations.join('\n'),
    /report date moved backwards/,
  );
});
