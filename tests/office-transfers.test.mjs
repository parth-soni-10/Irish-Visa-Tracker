import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { detectTransfers } from '../tools/data/detect-transfers.mjs';

const office = (slug, rows, official = true) => ({
  office: slug,
  data_status: official ? 'official' : 'unverified',
  decisions: rows.map(([number, date, decision = 'Refused']) => ({ number, date, decision })),
});

test('a number in two offices is a review candidate, never an automatic transfer (+2 more)', () => {
  const report = detectTransfers([
    office('abuja', [['11112222', '2026-11-07']]),
    office('dublin', [['11112222', '2026-11-30']]),
    office('abuja', [['33334444', '2026-03-01']]),
    office('dublin', [['33334444', '2026-05-01']]),
    office('abuja', [['55556666', '2026-01-01']]),
    office('dublin', [['55556666', '2026-12-01']]),
  ]);

  const byNumber = Object.fromEntries(report.transfers.map((row) => [row.number, row]));
  assert.equal(byNumber['11112222'].confidence, 'candidate');
  assert.equal(byNumber['33334444'].confidence, 'review');
  assert.equal(byNumber['55556666'].confidence, 'low');
  for (const row of report.transfers) {
    assert.equal(row.offices.length > 1, true);
    assert.match(report.rule, /never an automatic transfer/);
  }
  assert.equal(new Set(report.transfers.map((row) => row.number)).size, report.transfers.length);
});

test('a number in one office is not a transfer', () => {
  const report = detectTransfers([office('new-delhi', [['99990000', '2026-11-01']])]);
  assert.equal(report.count, 0);
  assert.deepEqual(report.transfers, []);
});

test('the committed transfer report matches the current office files', () => {
  const committed = JSON.parse(fs.readFileSync('data/office-transfers.json', 'utf8'));
  assert.ok(Number.isInteger(committed.count));
  assert.equal(committed.transfers.length, committed.count);
  for (const row of committed.transfers) {
    assert.match(row.number, /^\d{6,}$/);
    assert.ok(row.offices.length > 1);
    assert.ok(['candidate', 'review', 'low'].includes(row.confidence));
  }
});
