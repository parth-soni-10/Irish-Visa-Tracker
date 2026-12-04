import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

test('Beijing is pinned to its ODS decision list, not a PDF-only fallback', () => {
  const contracts = read('data/source-contracts.json');
  const beijing = contracts.offices.beijing;

  assert.equal(beijing.file_extension, '.ods');
  assert.equal(beijing.content_type, 'application/vnd.oasis.opendocument.spreadsheet');
  assert.match(beijing.file_url, /\.ods($|\?)/);
  assert.doesNotMatch(beijing.file_url, /\.pdf($|\?)/);
  assert.ok(Array.isArray(beijing.required_markers) && beijing.required_markers.length >= 3);
  assert.match(beijing.review_reason, /ODS/i);
});

test('the production contract status and the stored Beijing snapshot agree', () => {
  const contracts = read('data/source-contracts.json');
  const status = read('data/source-contract-status.json');
  const office = read('data/embassy-beijing.json');

  assert.equal(status.outcome, 'success');
  assert.equal(status.baseline_accepted, true);
  assert.deepEqual(status.violations, []);
  assert.deepEqual(status.blocked, []);

  assert.equal(office.report_date, contracts.offices.beijing.report_date);
  assert.equal(office.decisions.length, contracts.offices.beijing.rows);
  assert.ok(office.decisions.every((row) => row && row.number && row.decision && row.date));
});

test('Dublin documents its 403 archive fallback rather than hiding it', () => {
  const status = read('data/source-contract-status.json');
  assert.ok(
    (status.source_fallbacks || []).some((entry) => /^dublin: archive /.test(entry)),
    'the Dublin archive read must stay visible in the contract status',
  );
});
