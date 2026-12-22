import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { root, postSuiteWriters, writeCommands } from './lib/scrape-workflow.mjs';

// The data workflow no longer runs the site suite: data invariants, checksums,
// source contracts and the build are its gates, and the data PR's required
// `test` exercises the generated output. The post-suite write detector is kept
// and tested synthetically so the invariant cannot regress if the suite ever
// returns to this workflow. The README ordering test pins the refresh before
// the publisher, which is the write that stages the branch.
//
// The detector itself lives in tests/lib/scrape-workflow.mjs so the invariant
// and the command classification are reviewed in one place rather than drifting
// between this test and tests/readme-facts.test.mjs.

const workflowPath = path.join(root, '.github', 'workflows', 'scrape.yml');

test('the scrape installs Playwright Chromium for the Dublin browser read', () => {
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(workflow, /npx playwright install --with-deps chromium/,
    'the scheduled scrape must install Chromium so Dublin is read in a browser');
  assert.match(workflow, /Cache Playwright Chromium/,
    'the browser download is cached by the Playwright version');
});

test('the scrape passes the ZenRows key to the Dublin ingest step', () => {
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(workflow, /ZENROWS_API_KEY:\s*\$\{\{\s*secrets\.ZENROWS_API_KEY\s*\}\}/,
    'the cloud runner needs the ZenRows secret for the last Dublin fallback');
});

test('the scrape does not run the site suite as a publish gate', () => {
  const { suiteIndex } = postSuiteWriters(fs.readFileSync(workflowPath, 'utf8'));
  assert.equal(suiteIndex, -1,
    'scrape.yml must not run the full Node suite; data validation and the data PR gate cover it');
});

test('the post-suite invariant flags a writer below the suite and allows the publisher', () => {
  // Guard against a slice that silently sees nothing.
  const workflow = [
    '      - name: Run the full Node suite',
    '        run: node --test tests/*.test.mjs',
    '      - name: Rewrite the tree',
    '        run: node tools/build/office-pages.mjs --write',
    '      - name: Publish data through the protected gate',
    '        run: bash tools/ops/publish-data-pr.sh "data: record"'
  ].join('\n');
  const { suiteIndex, offenders } = postSuiteWriters(workflow);
  assert.equal(suiteIndex, 0);
  assert.equal(offenders.length, 1, offenders.join('; '));
  assert.match(offenders[0], /Rewrite the tree/);
});

test('the post-suite write detector sees writers and leaves readers alone', () => {
  // Guard against a parser that silently matches nothing.
  assert.ok(writeCommands('node tools/build/office-pages.mjs --write').length > 0,
    'a direct write flag must be recognised');
  assert.ok(writeCommands('node tools/lib/readme-facts.mjs --write').length > 0,
    'a direct --write must be recognised');
  assert.ok(writeCommands('npm run rebuild:pages').length > 0,
    'the detector must follow `npm run` into package.json');
  assert.ok(writeCommands('node tools/ops/status-sync.mjs').length > 0,
    'a tool that writes on every run must be recognised without a flag');
  assert.ok(writeCommands('echo updated > data/visa_decisions.json').length > 0,
    'a shell redirect must be recognised');
  assert.deepEqual(writeCommands('node tools/qa/verify-data-invariants.mjs --require-official'), [],
    'a read-only verification (its write mode needs --write-baseline) must not be flagged');
  assert.deepEqual(writeCommands('bash tools/ops/publish-data-pr.sh "data: record"'), [],
    'the publish wrapper is not a generator');
});
