import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, '.github', 'workflows');
const DATA_SUITE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'data-suite.json'), 'utf8'));

const load = (file) => yaml.load(fs.readFileSync(path.join(DIR, file), 'utf8'));
const runText = (config) => Object.values(config.jobs)
  .flatMap((job) => (Array.isArray(job && job.steps) ? job.steps : []))
  .map((step) => String(step && step.run || ''))
  .join('\n');

test('the required PR test job does not run ingestion or data tests', () => {
  const text = runText(load('test.yml'));
  for (const file of ['test_scraper.py', 'test_track_1g.py', 'test_permits.py']) {
    assert.ok(!text.includes(file), `test.yml must not run ${file}; data tests live in data-tests.yml`);
  }
  assert.doesNotMatch(text, /\bpytest\b/, 'test.yml must not run pytest');
  assert.match(text, /npm run test:site:coverage/, 'test.yml must run the site suite');
  assert.doesNotMatch(text, /\bnpm run test:coverage\b/, 'the all-tests script includes data tests');
  for (const file of DATA_SUITE.files) {
    assert.ok(!text.includes(file), `test.yml must not run data test ${file}`);
  }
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
  assert.match(changed.run, /node tools\/data\/data-changed\.mjs data\/visa_decisions\.json/);
  assert.match(changed.run, /data\/embassy-\*\.json'? data\/source-artifacts/);
  assert.match(publish.if, /steps\.changed\.outputs\.changed == 'true'/,
    'a poll that fetched the same files must not publish telemetry-only changes');
});

test('every data publisher installs Node dependencies exactly once', () => {
  // publish-data-pr.sh runs generated-in-step --write (page generators + the
  // build). A workflow without node_modules crashes in that refresh and pushes
  // a raw branch with no checks; a duplicate install doubles the wait.
  for (const file of ['scrape.yml', 'track_1g.yml', 'track_permits.yml']) {
    const text = runText(load(file));
    const installs = (text.match(/npm ci --ignore-scripts/g) || []).length;
    assert.equal(installs, 1, `${file} must install Node dependencies exactly once`);
    assert.match(text, /npm run rebuild:pages/, `${file} must refresh generated pages before publishing`);
  }
});

test('the 1G and permit workflows run their own parser tests before publishing', () => {
  for (const [file, testFile] of [['track_1g.yml', 'test_track_1g.py'], ['track_permits.yml', 'test_permits.py']]) {
    const steps = load(file).jobs[Object.keys(load(file).jobs)[0]].steps;
    const text = steps.map((step) => String(step && step.run || '')).join('\n');
    assert.match(text, new RegExp(`python -m pytest ${testFile.replace('.', '\\.')}`),
      `${file} must test its tracker`);
    const publish = steps.find((step) => step.name === 'Publish updated history through the protected gate');
    assert.match(publish.if, /steps\.tests\.outcome != 'failure'/,
      `${file} must not publish a failed parser test`);
  }
});

test('scraper, tracker and Node data tests live in the non-PR data-tests workflow', () => {
  const config = load('data-tests.yml');
  assert.ok(!config.on.pull_request && !config.on.pull_request_target,
    'data-tests.yml must not be a PR check');
  assert.ok(config.on.schedule || config.on.workflow_dispatch,
    'data-tests.yml must run on a schedule or manual dispatch');
  const text = runText(config);
  for (const file of ['test_scraper.py', 'test_track_1g.py', 'test_permits.py']) {
    assert.ok(text.includes(file), `data-tests.yml should run ${file}`);
  }
  assert.match(text, /npm run test:data/, 'data-tests.yml must run the Node data suite');
  for (const file of [
    'data-publish.test.mjs', 'data-changed.test.mjs', 'scrape-workflow.test.mjs',
    'readme-facts.test.mjs', 'vfs-appointments.test.mjs', 'vfs-tracking.test.mjs',
  ]) {
    assert.ok(DATA_SUITE.files.includes(file), `tests/data-suite.json should include ${file}`);
  }
});
