/**
 * An unreadable ingest baseline must fail instead of being replaced.
 *
 * A new baseline starts from today's totals, so rewriting a corrupt file would
 * hide a falling office total. `--write-baseline` may update a readable
 * baseline only.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { verifyDataInvariants } from '../tools/qa/verify-data-invariants.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILES = [
  'data_manifest.json',
  'freshness.json',
  'visa_decisions.json',
  'ingest-baseline.json',
  'embassy-new-delhi.json',
  'embassy-beijing.json',
  'embassy-dublin.json',
  'embassy-abu-dhabi.json',
  'embassy-abuja.json',
  'embassy-ankara.json',
  'reports/index.json',
];

function copyData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invariants-baseline-'));
  fs.mkdirSync(path.join(dir, 'reports'));
  for (const file of DATA_FILES) {
    fs.copyFileSync(path.join(ROOT, 'data', file), path.join(dir, file));
  }
  return dir;
}

test('a corrupt baseline fails even with --write-baseline and is left untouched', () => {
  const dir = copyData();
  try {
    const baselineFile = path.join(dir, 'ingest-baseline.json');
    fs.writeFileSync(baselineFile, '{ not json');
    const before = fs.readFileSync(baselineFile, 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'data_manifest.json'), 'utf8'));
    // PR #542 moved Beijing's report_date to 2026-12-15, after New Delhi's
    // 2026-12-13 in offices[0]; use the latest report date as "today" so this
    // test isolates the corrupt baseline.
    const latestReportDate = manifest.offices
      .map((office) => office.report_date)
      .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date)))
      .sort()
      .at(-1);
    const result = verifyDataInvariants({
      dataDir: dir,
      writeBaseline: true,
      today: latestReportDate,
    });
    assert.equal(result.errors.length, 1, result.errors.join('\n'));
    assert.match(
      result.errors[0],
      /^data\/ingest-baseline\.json is unreadable; refusing to write a new baseline \(.+\)$/,
    );
    assert.equal(fs.readFileSync(baselineFile, 'utf8'), before, 'the corrupt baseline must not be replaced');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing baseline fails even with --write-baseline', () => {
  const dir = copyData();
  try {
    fs.rmSync(path.join(dir, 'ingest-baseline.json'));
    const result = verifyDataInvariants({ dataDir: dir, writeBaseline: true, today: '2026-12-15' });
    assert.equal(result.errors.length, 1, result.errors.join('\n'));
    assert.match(result.errors[0], /data\/ingest-baseline\.json is unreadable; refusing to write a new baseline \(file is missing\)/);
    assert.equal(fs.existsSync(path.join(dir, 'ingest-baseline.json')), false, 'no new baseline may be written');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
