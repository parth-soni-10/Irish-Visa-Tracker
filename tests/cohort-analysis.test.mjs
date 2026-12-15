import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildCohortAnalysis, durationDays, MIN_SAMPLE } from '../tools/data/cohort-analysis.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function submission(office, applied, decided) {
  return { office, applied, decided };
}

test('cohort shares are gated by the minimum sample', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-cohort-'));
  try {
    fs.mkdirSync(path.join(dir, 'data'));
    const samples = [];
    for (let i = 0; i < 6; i += 1) samples.push(submission('dublin', '2026-01-01', '2026-01-20'));
    for (let i = 0; i < 3; i += 1) samples.push(submission('dublin', '2026-01-01', '2026-02-20'));
    for (let i = 0; i < 3; i += 1) samples.push(submission('dublin', '2026-01-01', '2026-03-25'));
    for (let i = 0; i < 4; i += 1) samples.push(submission('ankara', '2026-01-01', '2026-01-10'));
    samples.push(submission('ankara', 'not-a-date', '2026-01-10'));
    fs.writeFileSync(
      path.join(dir, 'data', 'community-wait-times.json'),
      JSON.stringify({ submissions: samples })
    );

    const report = buildCohortAnalysis({ root: dir });
    assert.equal(report.total_samples, 16);
    const dublin = report.offices.find((office) => office.office === 'dublin');
    assert.equal(dublin.status, 'ok');
    assert.equal(dublin.samples, 12);
    assert.equal(dublin.within_30, 50);
    assert.equal(dublin.within_60, 75);
    assert.equal(dublin.within_90, 100);
    const ankara = report.offices.find((office) => office.office === 'ankara');
    assert.equal(ankara.status, 'insufficient');
    assert.equal(ankara.within_30, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('duration parsing accepts both submission shapes and rejects negatives', () => {
  assert.equal(durationDays({ applied: '2026-01-01', decided: '2026-01-31' }), 30);
  assert.equal(durationDays({ application_date: '2026-01-01', decision_date: '2026-02-01' }), 31);
  assert.equal(durationDays({ applied: '2026-02-01', decided: '2026-01-01' }), null);
  assert.equal(durationDays({ applied: 'nope', decided: '2026-01-01' }), null);
});

test('the data page shows an explicit cohort empty state', () => {
  const html = fs.readFileSync(path.join(ROOT, 'data.html'), 'utf8');
  assert.match(html, /id="cohort-table"/);
  assert.match(html, /id="cohort-note"/);
  assert.match(html, /scripts\/cohort\.js/);
  assert.match(html, new RegExp(`at least ${MIN_SAMPLE} reports`));
});
