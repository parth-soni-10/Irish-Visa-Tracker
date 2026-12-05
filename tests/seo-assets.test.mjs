import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { auditSeo } from '../tools/seo-audit.mjs';
import { checkAssetBudget } from '../tools/asset-budget.mjs';

test('the built pages pass the SEO invariants', () => {
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  const { failures } = auditSeo();
  assert.deepEqual(failures, []);
});

test('the shared asset directories stay inside their byte budgets', () => {
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  for (const row of checkAssetBudget()) {
    assert.ok(row.ok, `${row.dir} is ${(row.bytes / 1024).toFixed(0)} KiB, budget ${row.maxKiB} KiB`);
  }
});
