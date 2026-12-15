import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import * as XLSX from 'xlsx';

import { readSheetRows } from '../tools/data/xlsx-isolate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function workbookBuffer(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

test('the isolated reader returns the first sheet as a grid', () => {
  const buffer = workbookBuffer([
    ['Application Number', 'Decision'],
    ['123456', 'Approved'],
    ['654321', 'Refused'],
  ]);
  const rows = readSheetRows(buffer);
  assert.deepEqual(rows[0], ['Application Number', 'Decision']);
  assert.deepEqual(rows[1], ['123456', 'Approved']);
  assert.equal(rows.length, 3);
});

test('the live ingestion modules no longer import xlsx directly', () => {
  for (const file of ['tools/data/scrape-embassies.mjs', 'tools/qa/source-contract-probe.mjs']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(source, /from\s+['"]xlsx['"]/, `${file} must use the subprocess wrapper`);
    assert.match(source, /xlsx-isolate\.mjs/, `${file} must use the subprocess wrapper`);
  }
});

test('an empty payload fails in the worker, not the caller', () => {
  assert.throws(() => readSheetRows(Buffer.alloc(0)), /Command failed|no input|worker/i);
});
