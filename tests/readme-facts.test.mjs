import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncReadme, readmeDataFacts } from '../tools/readme-facts.mjs';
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
  assert.equal(changed, false, 'README data facts are stale: run node tools/readme-facts.mjs --write');
  assert.match(block, /latest-report rows/);
  assert.match(block, /dated placeholders/);
});

test('the scrape refreshes the facts immediately before the gate that reads them', () => {
  // The scrape job failed for days because this refresh sat in the publish
  // script, which runs after the Node suite: every run that changed data left
  // README stale and the gate red. It has to run before the suite, and it has
  // to be the step right before it, so no intervening step can rewrite data/
  // between the write and the read.
  const steps = readSteps(fs.readFileSync(
    path.join(root, '.github', 'workflows', 'scrape.yml'),
    'utf8',
  )).map((step) => step.name);
  const refresh = steps.findIndex((name) => name === 'Refresh README data facts');
  const gate = steps.findIndex((name) => name.startsWith('Run the full Node suite'));
  assert.ok(refresh > -1, 'scrape.yml must refresh the README data facts');
  assert.ok(gate > -1, 'scrape.yml must run the Node suite against the data');
  assert.equal(refresh, gate - 1, 'README facts must be refreshed immediately before the Node suite');
  assert.ok(refresh < steps.findIndex((name) => name.startsWith('Publish data through the protected gate')),
    'the refresh must run before the publish step copies the tree');
});

test('the generated facts are internally consistent', () => {
  const facts = readmeDataFacts();
  assert.ok(facts.latestRows > 0 && facts.archiveRows >= facts.latestRows);
  assert.equal(facts.trackerDecisions + facts.trackerPlaceholders, facts.trackerRows);
});
