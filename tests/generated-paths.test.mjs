import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { isGeneratedPath } from '../tools/build/generated-paths.mjs';

const script = fileURLToPath(new URL('../tools/build/generated-paths.mjs', import.meta.url));

test('generated pages and derived data can be reset to main and rebuilt', () => {
  const generated = [
    'README.md',
    'status.html',
    'sitemap.xml',
    'daily-summaries.html',
    'reports.html',
    'data-study.html',
    'data.html',
    'decisions.html',
    'embed.html',
    'forecast-scoreboard.html',
    'irish-visa-decisions-today.html',
    'monthly-report.html',
    'monthly-report/2026-11.html',
    'visa-decisions-archive/month/2026-12.html',
    'visa-decisions-archive/week/2026-12-21.html',
    'when-are-visa-decisions-published.html',
    'when-will-i-hear-new-delhi.html',
    'approval-list.html',
    'approved-or-refused.html',
    'check.html',
    'how-to-read-irish-visa-decision-list.html',
    'ireland-visa-decision-check.html',
    'ireland-visa-decision-list.html',
    'ireland-visa-tracking-india.html',
    'irish-visa-decision-dates-2026.html',
    'methodology.html',
    'my-place.html',
    'ui-check-shots/data-study-baseline.json',
    'decisions/2026-12-07.html',
    'reports/dublin.html',
    'reports/new-delhi/2026-12-23.html',
    'reports/beijing/2026-12-01.html',
    'badges/decisions.svg',
    'new-delhi-visa-decisions.html',
    'functions/_lib/content/_content-dates.js',
    'functions/_lib/http/_csp-inline-style.js',
    'data/freshness.json',
    'data/last-updated.json',
    'data/stream-freshness.json',
    'data/run-slo.json',
    'data/anomalies.json',
    'data/source-contract-status.json',
    'data/build-audit.json',
    'data/wikidata-proposal.json',
    'data/cohort-analysis.json',
    'data/country-pages.json',
    'data/verified-summaries.json',
    'data/design-tokens.json',
    'data/data-science.json',
    'data/search_index.json',
    'data/search_index/manifest.json',
    'data/search_index/new-delhi.json',
  ];

  for (const file of generated) {
    assert.equal(isGeneratedPath(file), true, `${file} must be safe to regenerate`);
  }
});

test('raw observations and append-only ledgers are never auto-resolved', () => {
  const raw = [
    'data/stamp_1g.json',
    'data/work_permits.json',
    'data/source-contracts.json',
    'data/source-canary.json',
    'data/source-artifacts/index.json',
    'data/source-artifacts/new-delhi/report.xlsx',
    'data/ingest-attempts.json',
    'data/ingest-ledger.json',
    'data/ingest-baseline.json',
    'data/data_manifest.json',
    'data/reports/index.json',
    'data/visa_decisions.json',
    'data/visa_meta.json',
    'data/embassy-new-delhi.json',
    'data/content-dates.json',
    'data/ocr-review.json',
    'data/search_preview.json',
    'data/search-baseline.json',
    'data/search-coverage.json',
    'data/known-gaps.json',
    'data/office-transfers.json',
    'refusal-reasons.html',
    'refusal-reasons-dublin.html',
    'index.html',
    'visa.html',
    'tools/build/generated-paths.mjs',
  ];

  for (const file of raw) {
    assert.equal(isGeneratedPath(file), false, `${file} must stop for review`);
  }
});

test('the shell predicate normalises separators and relative prefixes', () => {
  assert.equal(isGeneratedPath('./status.html'), true);
  assert.equal(isGeneratedPath('data\\anomalies.json'), true);
  assert.equal(isGeneratedPath('.\\data\\anomalies.json'), true);
  assert.equal(isGeneratedPath('data\\stamp_1g.json'), false);
  assert.equal(isGeneratedPath(''), false);
});

test('the CLI exits 0 for generated output and 1 for a raw observation', () => {
  assert.doesNotThrow(() => execFileSync(process.execPath, [script, 'status.html']));
  assert.throws(
    () => execFileSync(process.execPath, [script, 'data/stamp_1g.json'], { stdio: 'pipe' }),
    (error) => error.status === 1,
  );
});
