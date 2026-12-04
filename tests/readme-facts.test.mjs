import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncReadme, readmeDataFacts } from '../tools/readme-facts.mjs';

// The README block between the data-facts markers is generated from
// data/data_manifest.json. Data PRs refresh it through publish-data-pr.sh;
// this guard fails when the committed text drifts from the data.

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

test('the generated facts are internally consistent', () => {
  const facts = readmeDataFacts();
  assert.ok(facts.latestRows > 0 && facts.archiveRows >= facts.latestRows);
  assert.equal(facts.trackerDecisions + facts.trackerPlaceholders, facts.trackerRows);
});
