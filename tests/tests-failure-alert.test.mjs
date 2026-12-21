/**
 * Tests failure alert contract.
 *
 * `Tests` carries the production deploy, so a failed main run must reach an
 * issue. PR runs must never open or close that issue, and the workflow must
 * never execute the triggering run's code or hold more than an issue write.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

import { deploySucceeded } from '../tools/ops/close-failure-issue.mjs';

const root = new URL('../', import.meta.url);
const text = fs.readFileSync(new URL('.github/workflows/tests-failure-alert.yml', root), 'utf8');
const config = yaml.load(text);

/** Evaluate the simple `workflow_run` conditions the way GitHub does. */
function evaluate(expression, run) {
  const js = String(expression)
    .replace(/github\.event\.workflow_run\.conclusion/g, JSON.stringify(run.conclusion))
    .replace(/github\.event\.workflow_run\.event/g, JSON.stringify(run.event))
    .replace(/github\.event\.workflow_run\.head_branch/g, JSON.stringify(run.head_branch))
    .replace(/==/g, '===');
  return Function(`return (${js})`)();
}

test('the alert watches completed Tests runs and nothing else', () => {
  assert.deepEqual(config.on.workflow_run.workflows, ['Tests']);
  assert.deepEqual(config.on.workflow_run.types, ['completed']);
  assert.equal(config.on.pull_request_target, undefined);
});

test('only a failed main deploy run opens the issue', () => {
  const run = (over) => evaluate(config.jobs.notify.if, {
    conclusion: 'failure', event: 'push', head_branch: 'main', ...over,
  });
  assert.equal(run({}), true);
  assert.equal(run({ event: 'workflow_dispatch' }), true);
  assert.equal(run({ event: 'pull_request' }), false);
  assert.equal(run({ event: 'schedule' }), false);
  assert.equal(run({ head_branch: 'feature/x' }), false);
  assert.equal(run({ conclusion: 'success' }), false);
});

test('only a green main deploy run closes the issue', () => {
  const run = (over) => evaluate(config.jobs.resolve.if, {
    conclusion: 'success', event: 'push', head_branch: 'main', ...over,
  });
  assert.equal(run({}), true);
  assert.equal(run({ event: 'workflow_dispatch' }), true);
  assert.equal(run({ event: 'pull_request' }), false);
  assert.equal(run({ event: 'schedule' }), false);
  assert.equal(run({ head_branch: 'feature/x' }), false);
  assert.equal(run({ conclusion: 'failure' }), false);
});

test('both jobs use the same issue so recovery closes the alert', () => {
  for (const job of ['notify', 'resolve']) {
    const env = Object.assign({}, ...config.jobs[job].steps.map((step) => step.env || {}));
    assert.equal(env.ISSUE_TITLE, 'Tests failure on main');
    assert.equal(env.WORKFLOW_NAME, 'Tests (main)');
    assert.match(env.WORKFLOW_RUN_URL, /workflow_run\.html_url/);
  }
});

test('the shared cron notifier does not also watch Tests', () => {
  const cron = fs.readFileSync(new URL('.github/workflows/cron-failure-alerts.yml', root), 'utf8');
  assert.doesNotMatch(cron, /^\s+- Tests\s*$/m,
    'Tests has its own main-only alert; adding it here would double-alert');
});

test('closing requires a deploy, not just a green job graph', () => {
  // A superseded main run concludes success with a green deploy job that skips smoke.
  const env = Object.assign({}, ...config.jobs.resolve.steps.map((step) => step.env || {}));
  assert.equal(env.REQUIRE_VERIFIED_DEPLOY, 'true');
  assert.match(env.WORKFLOW_RUN_ID, /workflow_run\.id/);
});

test('the close gate names the real smoke step in the deploy job', () => {
  const testYml = yaml.load(fs.readFileSync(new URL('.github/workflows/test.yml', root), 'utf8'));
  const deploy = Object.values(testYml.jobs).find((job) => job.name === 'Deploy production (main only)');
  assert.ok(deploy, 'the deploy job the alert requires is missing');
  const smoke = (deploy.steps || []).find((step) => step.name === 'Smoke-test production');
  assert.ok(smoke, 'deploySucceeded requires a step with this exact name');
  assert.match(String(smoke.if || ''), /superseded != 'true'/,
    'smoke must skip on a superseded deploy, which is why the step is the gate');

  // Feed the helper the job shape it receives from `gh run view`. A helper
  // default that drifts from the YAML name must fail here, not silently leave
  // a recovered issue open forever.
  const job = {
    name: deploy.name,
    conclusion: 'success',
    steps: (deploy.steps || []).map((step) => ({ name: step.name, conclusion: 'success' })),
  };
  assert.equal(deploySucceeded([job]), true,
    'the helper must recognise the deploy job and smoke step defined in test.yml');
});

test('it never checks out the triggering run and grants only an issue write', () => {
  // `gh run view --json jobs` needs Actions: read; specifying permissions turns
  // every unlisted scope off, so omitting it would 403 the close.
  assert.deepEqual(config.permissions, { contents: 'read', actions: 'read', issues: 'write' });
  assert.doesNotMatch(text, /secrets\./);
  const steps = Object.values(config.jobs).flatMap((job) => job.steps || []);
  for (const step of steps) {
    assert.ok(!(step.with && step.with.ref), 'no step may check out the triggering run head');
  }
  const runs = steps.map((step) => step.run || '').join('\n');
  assert.match(runs, /node tools\/data\/record-failure-issue\.mjs/);
  assert.match(runs, /node tools\/ops\/close-failure-issue\.mjs/);
});
