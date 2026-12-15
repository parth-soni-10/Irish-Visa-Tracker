import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildProductReport, writeProductReport } from '../tools/data/product-report.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the monthly product report summarises committed data only', async () => {
  const report = await buildProductReport({ root: ROOT });
  assert.match(report.month, /^\d{4}-\d{2}$/);
  assert.match(report.markdown, /# Product report/);
  assert.match(report.markdown, /## Decisions published/);
  assert.match(report.markdown, /## Coverage at the end of the month/);
  assert.match(report.markdown, /No analytics/);
  assert.ok(Number.isFinite(report.totals.total));
});

test('writing the report produces a dated file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-product-report-'));
  try {
    const report = await writeProductReport({ root: ROOT, outDir: dir });
    const file = path.join(dir, `product-${report.month}.md`);
    assert.ok(fs.existsSync(file));
    assert.equal(fs.readFileSync(file, 'utf8'), report.markdown);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
