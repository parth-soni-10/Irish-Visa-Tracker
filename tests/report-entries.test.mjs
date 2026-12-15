import assert from 'node:assert/strict';
import { test } from 'node:test';

import { distinctReports, reportSignature } from '../tools/build/report-entries.mjs';

const entry = (report_date, decisions, source_file = 'https://example.test/report') => ({
  report_date,
  decisions,
  approved: decisions - 1,
  refused: 1,
  source_file,
});

test('repeated checks of one unchanged snapshot collapse to its newest date', () => {
  const rows = [
    entry('2026-11-30', 4848),
    entry('2026-11-29', 4848),
    entry('2026-11-24', 4475),
    entry('2026-11-23', 4475),
    entry('2026-11-16', 4335),
  ];

  assert.deepEqual(
    distinctReports(rows).map((row) => row.report_date),
    ['2026-11-30', '2026-11-24', '2026-11-16'],
  );
  assert.equal(reportSignature(rows[0]), reportSignature(rows[1]));
  assert.notEqual(reportSignature(rows[1]), reportSignature(rows[2]));
});

test('a changed source or decision count is a distinct report', () => {
  const rows = [
    entry('2026-11-30', 4848),
    entry('2026-11-23', 4475),
    entry('2026-11-16', 4335, 'https://example.test/other-report'),
  ];
  assert.equal(distinctReports(rows).length, 3);
});

test('invalid report dates are not candidates for a page', () => {
  const rows = [
    entry('not-a-date', 1),
    entry('2026-11-30', 4848),
    entry('2026-11-30', 4848),
  ];
  assert.deepEqual(distinctReports(rows).map((row) => row.report_date), ['2026-11-30']);
});
