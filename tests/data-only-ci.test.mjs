import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

import { isDataOnlyChange, isDataOnlyFile } from '../tools/ops/classify-data-change.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const load = (file) => yaml.load(fs.readFileSync(path.join(WORKFLOWS, file), 'utf8'));

test('scraped data and generated data output are data-only changes', () => {
  // The exact shape of the 16 December 2026 official-decisions publish.
  const dataFiles = [
    'data/embassy-new-delhi.json',
    'data/data_manifest.json',
    'data/ingest-ledger.json',
    'data/source-artifacts/new-delhi/20261216T084606Z.ods',
    'docs/backups/decisions/2026-12-16/manifest.json',
    'decisions/2026-12-15.html',
    'reports/new-delhi/2026-12-15.html',
    'monthly-report/2026-12.html',
    'badges/all.svg',
    'assets/social/office-new-delhi.png',
    'content/merged/find-my-office.html',
    'ui-check-shots/data-study-baseline.json',
    'visa-decisions-archive/week/2026-12-21.html',
    'visa-decisions-archive/month/2026-12.html',
    'index.html',
    'new-delhi-visa-decisions.html',
    'sitemap.xml',
    'README.md',
    'functions/_lib/content/_content-dates.js',
  ];
  assert.equal(isDataOnlyChange(dataFiles), true);
  // A 1G data publish changes only data files and two generated pages.
  assert.equal(isDataOnlyChange([
    'data/ingest-ledger.json',
    'data/stream-freshness.json',
    'irish-visa-decisions-today.html',
    'status.html',
  ]), true);
});

test('a code, test, workflow or static page change is not data-only', () => {
  for (const file of [
    'tools/ops/classify-data-change.mjs',
    'tests/date-page-policy.test.mjs',
    '.github/workflows/test.yml',
    'scripts/index.js',
    'styles/site.css',
    'functions/api/health.js',
  ]) {
    assert.equal(isDataOnlyFile(file), false, `${file} must not be data-only`);
    assert.equal(isDataOnlyChange(['data/visa_decisions.json', file]), false);
  }
  // A static page edit without a raw data change runs the tests too.
  assert.equal(isDataOnlyChange(['index.html', 'about.html', 'README.md']), false);
});

test('the Tests workflow skips the suites on data-only changes but keeps the light check', () => {
  const config = load('test.yml');
  const changes = config.jobs.changes;
  assert.ok(changes, 'changes job is missing');
  assert.match(String(changes.outputs.data_only), /steps\..*\.outputs\.data_only/);

  for (const job of ['test', 'chrome', 'build-clean']) {
    const condition = String(config.jobs[job].if);
    assert.match(condition, /!inputs\.deploy_only/, `${job} must still skip for deploy_only`);
    assert.match(condition, /needs\.changes\.outputs\.data_only != 'true'/, `${job} must skip on data-only changes`);
  }

  const sanity = config.jobs['data-sanity'];
  assert.ok(sanity, 'light data sanity job is missing');
  assert.match(String(sanity.if), /needs\.changes\.outputs\.data_only == 'true'/);
  const steps = sanity.steps || [];
  const runText = steps.map((step) => String(step.run || '')).join('\n');
  assert.match(runText, /node tools\/build\/generated-in-step\.mjs/, 'the light check must verify generated artifacts are in step');
  assert.match(runText, /npm run build/, 'the light check must build the data');
  assert.match(runText, /tools\/qa\/verify-operational-health\.mjs/, 'the light check must guard readable source health');
  assert.match(runText, /tools\/qa\/data-load-check\.mjs/, 'the light check must load the data');
  assert.ok(steps.some((step) => step.uses && step.uses.startsWith('actions/upload-artifact@') && /pages-dist/.test(String(step.with && step.with.path))),
    'the light check must provide the built artifact for a data push deploy');

  const deploy = config.jobs.deploy;
  assert.match(String(deploy.needs), /changes/, 'deploy must know whether the change was data-only');
  assert.match(String(deploy.if), /needs\.data-sanity\.result == 'success'/);
  assert.match(String(deploy.if), /needs\.test\.result == 'success'/);
});

test('code-only checks skip a data-only change but still run on code changes', () => {
  for (const file of ['lighthouse.yml', 'security.yml']) {
    const config = load(file);
    assert.ok(config.jobs.scope, `${file} needs a scope classification job`);
    for (const [name, job] of Object.entries(config.jobs)) {
      if (name === 'scope') continue;
      assert.match(String(job.if || ''), /needs\.scope\.outputs\.data_only != 'true'/,
        `${file}:${name} must skip a data-only change`);
    }
  }
});

test('the real scrape data drop is classified data-only so pinned tests cannot block it', () => {
  // The exact file families seen in PR #932 (2027-01-01): raw office data plus
  // the regenerated archive pages and /data-study baseline. A date/count test
  // in the full suite must not run on this shape.
  const drop = [
    'data/visa_decisions.json',
    'data/embassy-new-delhi.json',
    'data/data_manifest.json',
    'data/ingest-ledger.json',
    'data/ingest-attempts.json',
    'data/source-artifacts/new-delhi/20270101T081500Z.ods',
    'data/office-figure-history.json',
    'ui-check-shots/data-study-baseline.json',
    'visa-decisions-archive/week/2026-12-21.html',
    'when-will-i-hear-abu-dhabi.html',
    'status.html',
    'README.md',
    'sitemap.xml',
  ];
  assert.equal(isDataOnlyChange(drop), true);
  for (const file of ['ui-check-shots/data-study-baseline.json', 'visa-decisions-archive/week/2026-12-21.html']) {
    assert.equal(isDataOnlyFile(file), true, `${file} must be data-only`);
  }
});

test('the clean-build gate allows the clock-driven freshness data and the status page rendered from it', () => {
  const config = load('test.yml');
  const steps = config.jobs['build-clean'].steps || [];
  const gate = steps.find((step) => /Fail if the build changed tracked files/.test(String(step.name || '')));
  assert.ok(gate, 'the clean-build gate step is missing');
  const run = String(gate.run || '');
  assert.match(run, /grep -v '\^ M data\/freshness\.json\$'/, 'freshness.json stays allowed');
  assert.match(run, /grep -v '\^ M status\.html\$'/, 'status.html stays allowed because it is rendered from freshness.json');
});
