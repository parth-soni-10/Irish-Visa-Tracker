import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, '.github', 'workflows');

const load = (file) => yaml.load(fs.readFileSync(path.join(DIR, file), 'utf8'));
const runText = (config) => Object.values(config.jobs)
  .flatMap((job) => (Array.isArray(job && job.steps) ? job.steps : []))
  .map((step) => String(step && step.run || ''))
  .join('\n');

test('the required PR test job does not run scraper or ingest tests', () => {
  const text = runText(load('test.yml'));
  for (const file of ['test_scraper.py', 'test_track_1g.py', 'test_permits.py']) {
    assert.ok(!text.includes(file), `test.yml must not run ${file}; data tests live in data-tests.yml`);
  }
  assert.doesNotMatch(text, /\bpytest\b/, 'test.yml must not run pytest');
});

test('data workflows are not triggered by pull requests', () => {
  for (const file of ['scrape.yml', 'track_1g.yml', 'track_permits.yml', 'source-health.yml']) {
    const config = load(file);
    assert.ok(!config.on.pull_request, `${file} must not run on pull_request`);
    assert.ok(!config.on.pull_request_target, `${file} must not run on pull_request_target`);
  }
});

test('the scrape workflow does not use the site suite as a publish gate', () => {
  const text = runText(load('scrape.yml'));
  assert.ok(
    !/node --test tests\/\*\.test\.mjs/.test(text),
    'scrape.yml must not run the full Node suite; data validation and the data PR gate cover it',
  );
  assert.match(
    text,
    /node --test tests\/source-contract-all-offices\.test\.mjs/,
    'the source-contract check must stay in the data workflow',
  );
  assert.match(
    text,
    /check-consecutive-failures\.mjs --threshold=10/,
    'a blocked source is tolerated for the documented 10 days',
  );
});

test('a scrape with no source change cannot open a telemetry data PR', () => {
  const steps = load('scrape.yml').jobs.scrape.steps;
  const changed = steps.find((step) => step.name === 'Check whether the scrape changed any source data');
  const publish = steps.find((step) => step.name === 'Publish data through the protected gate');
  assert.ok(changed, 'scrape.yml must detect whether source data changed');
  assert.match(changed.run, /git diff --quiet origin\/main --[\s\S]*data\/visa_decisions\.json data\/embassy-\*\.json data\/source-artifacts/);
  assert.match(publish.if, /steps\.changed\.outputs\.changed == 'true'/,
    'a poll that fetched the same files must not publish telemetry-only changes');
});

test('every data publisher installs the Node deps its refresh needs', () => {
  // publish-data-pr.sh runs generated-in-step --write (page generators + the
  // build). A workflow without node_modules crashes in that refresh and pushes
  // a raw branch with no checks; the 1G and permit publishers did exactly that.
  for (const file of ['scrape.yml', 'track_1g.yml', 'track_permits.yml']) {
    const text = runText(load(file));
    assert.match(text, /npm ci --ignore-scripts/,
      `${file} must install Node dependencies before publish-data-pr.sh`);
  }
});

test('scraper and ingest tests live in the non-PR data-tests workflow', () => {
  const config = load('data-tests.yml');
  assert.ok(!config.on.pull_request && !config.on.pull_request_target,
    'data-tests.yml must not be a PR check');
  assert.ok(config.on.schedule || config.on.workflow_dispatch,
    'data-tests.yml must run on a schedule or manual dispatch');
  const text = runText(config);
  for (const file of ['test_scraper.py', 'test_track_1g.py', 'test_permits.py']) {
    assert.ok(text.includes(file), `data-tests.yml should run ${file}`);
  }
});
