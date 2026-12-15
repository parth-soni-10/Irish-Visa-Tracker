import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncReadme, readmeDataFacts } from '../tools/lib/readme-facts.mjs';
import { readSteps } from './lib/scrape-workflow.mjs';

// The README block between the data-facts markers is generated from
// data/data_manifest.json. Data PRs refresh it through publish-data-pr.sh;
// this guard fails when the committed text drifts from the data.
//
// The ordering test below also pins the scrape job's write discipline: the
// suite must read the tree that gets published, so nothing may write after it.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
test('README data facts match the manifest', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /<!-- data-facts:start -->/);
  assert.match(readme, /<!-- data-facts:end -->/);
  const { changed, block } = syncReadme();
  assert.equal(changed, false, 'README data facts are stale: run node tools/lib/readme-facts.mjs --write');
  assert.match(block, /latest-report rows/);
  assert.match(block, /dated placeholders/);
});

test('the scrape refreshes the facts before the publish step', () => {
  // The scrape job failed for days because this refresh sat in the publish
  // script, which runs after the gate that read the tree. It has to run before
  // the publisher stages the branch, so the facts it quotes and the data it
  // commits cannot disagree. The site suite is not run here; the data PR's
  // required test exercises the generated output.
  const steps = readSteps(fs.readFileSync(
    path.join(root, '.github', 'workflows', 'scrape.yml'),
    'utf8',
  )).map((step) => step.name);
  const refresh = steps.findIndex((name) => name === 'Refresh README data facts');
  const publish = steps.findIndex((name) => name.startsWith('Publish data through the protected gate'));
  assert.ok(refresh > -1, 'scrape.yml must refresh the README data facts');
  assert.ok(publish > refresh, 'the refresh must run before the publish step copies the tree');
  assert.ok(!steps.some((name) => name.startsWith('Run the full Node suite')),
    'the site suite is not a data publish gate');
});

test('the generated facts are internally consistent', () => {
  const facts = readmeDataFacts();
  assert.ok(facts.latestRows > 0 && facts.archiveRows >= facts.latestRows);
  assert.equal(facts.trackerDecisions + facts.trackerPlaceholders, facts.trackerRows);
});
