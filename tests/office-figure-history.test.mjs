import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeOfficeFigures } from '../tools/data/office-figure-history.mjs';

const day = '2026-12-01';
const figures = [
  { office: 'new-delhi', report_date: '2026-11-30', decisions: 100, approved: 70, refused: 30 },
  { office: 'beijing', report_date: '2026-11-29', decisions: 50, approved: 40, refused: 10 },
];

test('the same figure on the same day does not add a second entry', () => {
  const first = mergeOfficeFigures({ version: 1, entries: [] }, figures, day);
  assert.equal(first.history.entries.length, 2);
  assert.equal(first.added, 2);
  assert.equal(first.updated, 0);

  const second = mergeOfficeFigures(first.history, figures, day);
  assert.equal(second.history.entries.length, 2);
  assert.deepEqual(second.history, first.history);
  assert.equal(second.added, 0);
  assert.equal(second.updated, 0);
});

test('a changed figure updates that day and keeps the earlier days', () => {
  const earlier = {
    date: '2026-11-30',
    office: 'new-delhi',
    report_date: '2026-11-29',
    decisions: 99,
    approved: 69,
    refused: 30,
  };
  const first = mergeOfficeFigures({ version: 1, entries: [earlier] }, figures, day);
  assert.equal(first.history.entries.length, 3);

  const changed = figures.map((figure) => (figure.office === 'new-delhi'
    ? { ...figure, report_date: '2026-12-01', decisions: 101, approved: 71, refused: 30 }
    : figure));
  const second = mergeOfficeFigures(first.history, changed, day);

  assert.equal(second.history.entries.length, 3);
  assert.equal(second.added, 0);
  assert.equal(second.updated, 1);
  assert.deepEqual(
    second.history.entries.find((entry) => entry.date === day && entry.office === 'new-delhi'),
    { date: day, office: 'new-delhi', report_date: '2026-12-01', decisions: 101, approved: 71, refused: 30 },
  );
  assert.deepEqual(second.history.entries.find((entry) => entry.date === '2026-11-30'), earlier);
});
