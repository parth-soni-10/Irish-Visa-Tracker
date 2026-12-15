import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkJsBudget } from '../tools/qa/check-js-budget.mjs';

test('every route stays inside its JavaScript byte budget', () => {
  const rows = checkJsBudget();
  assert.equal(rows.length, 6);
  for (const row of rows) {
    assert.ok(row.ok, `${row.route} loads ${(row.bytes / 1024).toFixed(1)} KiB, budget ${row.maxKiB} KiB`);
    assert.ok(row.bytes > 0, `${row.route} should load at least one local script`);
  }
});
