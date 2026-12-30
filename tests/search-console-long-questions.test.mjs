import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const recordPath = path.join(ROOT, 'data', 'search-console-long-questions-2026-12-30.json');
const record = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
const wordCount = (query) => query.trim().split(/\s+/).length;

test('Search Console long-question pull keeps the real 16-month window and totals', () => {
  assert.equal(record.schema_version, 1);
  assert.equal(record.property, 'https://irishvisaupdatetracker.pages.dev/');
  assert.equal(record.window.start, '2025-08-24');
  assert.equal(record.window.end, '2026-12-27');
  assert.equal(record.window.days, 491);
  assert.equal(record.criteria.word_count_min, 8);
  assert.equal(record.criteria.filter_expression, '^(.* ){7}.*$');
  assert.equal(record.criteria.boundary_filter_expression, '^(.* ){6}.*$');
  assert.equal(record.totals.clicks, 1384);
  assert.equal(record.totals.impressions, 26463);
  assert.ok(Math.abs(record.totals.ctr - 0.05229943694970336) < 1e-12);
  assert.ok(Math.abs(record.totals.position - 8.131277632921439) < 1e-12);
});

test('Search Console long-question pull records no 8-or-more-word queries and real 7-word boundary rows', () => {
  assert.deepEqual(record.queries, []);
  assert.match(record.not_checked_reason, /No Search Console query .* has 8 or more words/);

  assert.deepEqual(record.boundary_7_word_rows.map((row) => [row.query, row.clicks, row.impressions]), [
    ['ireland visa tracking weekly decisions abu dhabi', 2, 41],
    ['irish immigration service visa decision weekly listing', 1, 29],
    ['embassy of ireland new delhi visa decisions', 3, 21],
    ['ireland visa tracking weekly decisions south africa', 1, 18],
    ['ireland working visa success rate from nepal', 0, 1],
  ]);

  for (const row of record.boundary_7_word_rows) {
    assert.equal(wordCount(row.query), 7);
    assert.ok(row.ctr >= 0 && row.ctr <= 1);
    assert.ok(row.position >= 0);
  }
  for (let i = 1; i < record.boundary_7_word_rows.length; i += 1) {
    assert.ok(record.boundary_7_word_rows[i - 1].impressions >= record.boundary_7_word_rows[i].impressions);
  }
  assert.equal(record.boundary_7_word_rows.filter((row) => wordCount(row.query) >= 8).length, 0);
});
