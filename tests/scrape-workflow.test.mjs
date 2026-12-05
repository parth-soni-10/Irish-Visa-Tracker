import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { root, postSuiteWriters, writeCommands } from './lib/scrape-workflow.mjs';

// The scrape job runs `npm run rebuild:pages` and refreshes the README before
// the Node suite, because the suite compares data/ with the pages generated
// from it. A generator that runs with `--write` *after* the suite rewrites the
// very files the gate just read: the run goes red on values that changed after
// the read, or the committed tree carries a page the gate never saw. The README
// ordering test pins the refresh to the step before the suite; this test closes
// the other half of the hazard by refusing any later step that writes derived
// files at all.
//
// The detector itself lives in tests/lib/scrape-workflow.mjs so the invariant
// and the command classification are reviewed in one place rather than drifting
// between this test and tests/readme-facts.test.mjs.

const workflowPath = path.join(root, '.github', 'workflows', 'scrape.yml');

test('the scrape never rewrites generated files after the Node suite', () => {
  const { suiteIndex, offenders } = postSuiteWriters(fs.readFileSync(workflowPath, 'utf8'));
  assert.ok(suiteIndex > -1, 'scrape.yml must run the Node suite');

  assert.deepEqual(offenders, [],
    'a scrape step after the Node suite regenerates checked-in files, so the gate reads a '
    + 'tree that no longer matches what gets committed. Move the generator before '
    + '"Run the full Node suite" and let the publish step reuse its output: '
    + offenders.join('; '));
});

test('the post-suite invariant flags a writer below the suite and allows the publisher', () => {
  // Guard against a slice that silently sees nothing.
  const workflow = [
    '      - name: Run the full Node suite',
    '        run: node --test tests/*.test.mjs',
    '      - name: Rewrite the tree',
    '        run: node tools/office-pages.mjs --write',
    '      - name: Publish data through the protected gate',
    '        run: bash tools/publish-data-pr.sh "data: record"'
  ].join('\n');
  const { suiteIndex, offenders } = postSuiteWriters(workflow);
  assert.equal(suiteIndex, 0);
  assert.equal(offenders.length, 1, offenders.join('; '));
  assert.match(offenders[0], /Rewrite the tree/);
});

test('the post-suite write detector sees writers and leaves readers alone', () => {
  // Guard against a parser that silently matches nothing.
  assert.ok(writeCommands('node tools/office-pages.mjs --write').length > 0,
    'a direct write flag must be recognised');
  assert.ok(writeCommands('node tools/readme-facts.mjs --write').length > 0,
    'a direct --write must be recognised');
  assert.ok(writeCommands('npm run rebuild:pages').length > 0,
    'the detector must follow `npm run` into package.json');
  assert.ok(writeCommands('node tools/status-sync.mjs').length > 0,
    'a tool that writes on every run must be recognised without a flag');
  assert.ok(writeCommands('echo updated > data/visa_decisions.json').length > 0,
    'a shell redirect must be recognised');
  assert.deepEqual(writeCommands('node tools/verify-data-invariants.mjs --require-official'), [],
    'a read-only verification (its write mode needs --write-baseline) must not be flagged');
  assert.deepEqual(writeCommands('bash tools/publish-data-pr.sh "data: record"'), [],
    'the publish wrapper is not a generator');
});
