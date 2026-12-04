import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stamp1gMissingCompletedDays } from '../tools/dead-man.mjs';

// A reviewed gap is a day that was actually checked. It is displayed and
// excused for exactly that date; it must never excuse a different missing day,
// and it expires.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const ledger = JSON.parse(read('data/known-gaps.json'));
const reviewed = (ledger.gaps || []).filter((gap) => gap.stream === 'stamp-1g');
const reviewedDays = reviewed.map((gap) => gap.date);

const rows = [
  { run_date: '2026-12-02', category: '1G', processing_date: '2026-10-02', carried_forward: false },
  { run_date: '2026-12-01', category: '1G', processing_date: '2026-10-02', carried_forward: true },
  { run_date: '2026-12-03', category: '1G', processing_date: '2026-10-02', carried_forward: true },
];
const now = Date.parse('2026-12-04T12:00:00Z');

test('the ledger reviews exactly the two known Stamp 1G gaps', () => {
  assert.deepEqual(reviewedDays.sort(), ['2026-12-01', '2026-12-03']);
  for (const gap of reviewed) {
    assert.ok(gap.reason && gap.owner && gap.reviewed_at && gap.expires, 'every reviewed gap needs a reason, owner, review date and expiry');
    assert.ok(gap.expires > gap.reviewed_at, 'a reviewed gap must expire after it was reviewed');
  }
  expectNoInventedData();
});

test('reviewed days are excused but any other missing day still fails', () => {
  assert.deepEqual(stamp1gMissingCompletedDays(rows, now), ['2026-12-01', '2026-12-03']);
  assert.deepEqual(stamp1gMissingCompletedDays(rows, now, reviewedDays), []);

  const withNewGap = rows.concat([
    { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-02', carried_forward: true },
  ]);
  assert.deepEqual(stamp1gMissingCompletedDays(withNewGap, now, reviewedDays), ['2026-11-30']);
});

test('the visible note names the reviewed dates', () => {
  const page = read('stamp-1g-processing-dates.html');
  assert.match(page, /Reviewed source gaps/);
  for (const day of reviewedDays) assert.ok(page.includes(`datetime="${day}"`), `page must mention ${day}`);
});

function expectNoInventedData() {
  const rowsJson = JSON.parse(read('data/stamp_1g.json'));
  for (const gap of reviewed) {
    const real = rowsJson.some((row) => row.run_date === gap.date && !row.carried_forward && row.processing_date);
    assert.equal(real, false, `${gap.date} must not have an invented observation`);
  }
}
