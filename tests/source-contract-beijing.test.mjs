import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Beijing used to publish its decision list as a PDF; the accepted baseline is
// the ODS file. This locks both the contract and the served manifest so a
// silent revert to PDF-only fails the suite instead of being discovered by a
// monitor run days later.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

const contracts = read('data/source-contracts.json');
const manifest = read('data/data_manifest.json');

test('Beijing keeps the accepted ODS source contract', () => {
  const contract = contracts.offices?.beijing;
  assert.ok(contract, 'Beijing contract is missing');
  assert.equal(contract.file_extension, '.ods');
  assert.match(contract.content_type, /opendocument\.spreadsheet/);
  assert.match(contract.file_url, /\.ods$/);
});

test('the served Beijing manifest still resolves to the ODS file', () => {
  const beijing = manifest.offices.find((office) => office.slug === 'beijing');
  assert.ok(beijing, 'Beijing is missing from the manifest');
  assert.match(beijing.source_file, /\.ods$/, 'Beijing must not fall back to PDF-only');
  assert.equal(new URL(beijing.source_file).host, new URL(contracts.offices.beijing.file_url).host);
});

// The probe status rule (a success carries no violations, a recorded
// contract_violation may be published but must stay failed) lives in
// tests/source-contract-all-offices.test.mjs.
