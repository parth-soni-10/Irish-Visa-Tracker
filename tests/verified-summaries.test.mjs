import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildVerifiedSummaries } from '../tools/data/verified-summaries.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('every verified summary restates a cited number and date', async () => {
  const report = await buildVerifiedSummaries({ root: ROOT });
  assert.ok(report.offices.length >= 6);
  for (const office of report.offices) {
    assert.match(office.statement, new RegExp(String(office.decisions).replace(/\B(?=(\d{3})+(?!\d))/g, ',')));
    assert.ok(office.report_date);
    assert.ok(office.source_file || office.source_url);
    assert.ok(office.checksum, `${office.office} should carry a checksum`);
  }
  assert.ok(report.overall.decisions > 0);
  assert.equal(
    report.overall.decisions,
    report.offices.reduce((sum, office) => sum + office.decisions, 0)
  );
  assert.match(report.overall.statement, /approved and .* refused/);
  assert.match(report.disclaimer, /not a prediction/);
});
