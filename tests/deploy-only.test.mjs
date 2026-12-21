import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const load = (file) => yaml.load(fs.readFileSync(path.join(WORKFLOWS, file), 'utf8'));

test('a data publish skips the duplicate main test and keeps every deploy guard', () => {
  const config = load('test.yml');
  const input = config.on.workflow_dispatch.inputs.deploy_only;
  assert.equal(input.type, 'boolean');
  assert.equal(input.default, false);

  assert.match(String(config.jobs.test.if), /!inputs\.deploy_only/, 'the duplicate main test must skip');
  assert.match(String(config.jobs.chrome.if), /!inputs\.deploy_only/, 'the duplicate browser job must skip');
  assert.match(String(config.jobs['build-clean'].if), /!inputs\.deploy_only/, 'the duplicate clean build must skip');

  const deployIf = String(config.jobs.deploy.if);
  assert.match(deployIf, /inputs\.deploy_only/, 'deploy must run for a data publish');
  assert.match(deployIf, /needs\.test\.result == 'success'/, 'a normal push must still wait for the test job');

  const steps = config.jobs.deploy.steps;
  const byName = (name) => steps.find((step) => step.name === name);
  assert.match(String(byName('Download built site').if), /!inputs\.deploy_only/, 'no artifact exists in a deploy-only run');
  const build = byName('Build static assets for a data publish');
  assert.match(String(build.if), /inputs\.deploy_only/);
  assert.match(build.run, /npm run build/);

  for (const name of [
    'Wait for production and compare artifacts',
    'Smoke-test production',
    'Canary the deployed tree',
  ]) {
    const step = byName(name);
    assert.ok(step, `${name} must stay on the deploy path`);
    assert.doesNotMatch(String(step.if || ''), /deploy_only/, `${name} must run for a data publish`);
  }

  const script = fs.readFileSync(path.join(ROOT, 'tools', 'ops/publish-data-pr.sh'), 'utf8');
  assert.match(script, /gh workflow run Tests[\s\S]*--ref main[\s\S]*-f deploy_only=true/);
});

test('the scrape installs Python, OCR and Node at the same time', () => {
  const steps = load('scrape.yml').jobs.scrape.steps;
  const installs = steps.filter((step) => /npm ci --ignore-scripts/.test(String(step.run || '')));
  assert.equal(installs.length, 1, 'the scrape must run one Node install');
  const run = String(installs[0].run);
  assert.match(run, /pip install -r requirements\.txt &/);
  assert.match(run, /sudo apt-get install[^\n]*&/);
  assert.match(run, /npm ci --ignore-scripts &/);
  assert.match(run, /wait "\$pip_pid"/);
  assert.match(run, /wait "\$apt_pid"/);
  assert.match(run, /wait "\$npm_pid"/);
});
