import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dependabot = yaml.load(fs.readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8'));
const workflowText = fs.readFileSync(
  path.join(ROOT, '.github', 'workflows', 'dependabot-patch-merge.yml'),
  'utf8',
);
const workflow = yaml.load(workflowText);
const job = workflow.jobs['arm-auto-merge'];
const steps = job.steps;

const npm = dependabot.updates.find((update) => update['package-ecosystem'] === 'npm');
const PATCH_GROUP = 'npm-patch';
const NATIVE_OR_OCR = ['canvas', 'pdf-parse', 'pdf-poppler', 'tesseract.js', 'playwright', '@playwright/test'];

test('npm patches are their own group with native and OCR packages excluded', () => {
  assert.ok(npm.groups[PATCH_GROUP], `${PATCH_GROUP} group is missing`);
  assert.deepEqual(npm.groups[PATCH_GROUP]['update-types'], ['patch']);
  assert.deepEqual(
    [...npm.groups[PATCH_GROUP]['exclude-patterns']].sort(),
    [...NATIVE_OR_OCR].sort(),
  );
  assert.deepEqual(npm.groups['npm-minor']['update-types'], ['minor']);
});

test('no npm group mixes patch updates with another update type', () => {
  for (const [name, group] of Object.entries(npm.groups)) {
    assert.ok(
      !group['update-types'] || !group['update-types'].includes('patch') || name === PATCH_GROUP,
      `${name} must not contain patch updates`,
    );
  }
  // A major update must never land in either group.
  for (const group of Object.values(npm.groups)) {
    assert.ok(!(group['update-types'] || []).includes('major'));
  }
});

test('the merge workflow runs on pull_request only, never pull_request_target', () => {
  assert.ok(workflow.on.pull_request, 'pull_request trigger is missing');
  assert.equal(workflow.on.pull_request_target, undefined);
  assert.equal(workflow.on.push, undefined);
  assert.deepEqual([...workflow.on.pull_request.types].sort(), ['opened', 'reopened', 'synchronize']);
});

test('only a Dependabot PR from this repository against main is eligible', () => {
  assert.match(job.if, /user\.login == 'dependabot\[bot\]'/);
  assert.match(job.if, /head\.repo\.full_name == github\.repository/);
  assert.match(job.if, /base\.ref == 'main'/);
  assert.match(job.if, /draft == false/);
});

test('it verifies the patch type and group name before arming the merge', () => {
  const metadata = steps.find((step) => step.id === 'metadata');
  assert.ok(metadata, 'metadata step is missing');
  assert.match(metadata.uses, /^dependabot\/fetch-metadata@[0-9a-f]{40}$/);
  assert.equal(metadata.with['github-token'], '${{ secrets.GITHUB_TOKEN }}');

  const check = steps.find((step) => step.id === 'eligible');
  assert.ok(check, 'eligibility step is missing');
  assert.equal(check.env.UPDATE_TYPE, '${{ steps.metadata.outputs.update-type }}');
  assert.equal(check.env.DEPENDENCY_GROUP, '${{ steps.metadata.outputs.dependency-group }}');
  assert.match(check.run, /"\$UPDATE_TYPE" != "version-update:semver-patch"/);
  assert.match(check.run, new RegExp(`"\\$DEPENDENCY_GROUP" != "${PATCH_GROUP}"`));
  assert.match(check.run, /echo "eligible=true" >> "\$GITHUB_OUTPUT"/);
});

test('the merge is gated on eligibility and only enables squash auto-merge', () => {
  const merge = steps.find((step) => step.name === 'Enable squash auto-merge');
  assert.ok(merge, 'merge step is missing');
  assert.equal(merge.if, "steps.eligible.outputs.eligible == 'true'");
  assert.match(merge.run, /gh pr merge --auto --squash "\$PR_URL"/);
  assert.equal(merge.env.GH_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
  assert.equal(merge.env.PR_URL, '${{ github.event.pull_request.html_url }}');
  assert.doesNotMatch(workflowText, /gh pr merge.*--(admin|merge|rebase)\b/);
});

test('it never checks out or runs PR code and holds only merge permissions', () => {
  assert.deepEqual(workflow.permissions, { contents: 'write', 'pull-requests': 'write' });
  for (const step of steps) {
    assert.doesNotMatch(step.uses || '', /^actions\/checkout@/);
  }
  // The only command that touches the PR is the merge call; no build or test
  // command runs against the contributor's tree.
  const runs = steps.map((step) => step.run || '').join('\n');
  assert.doesNotMatch(runs, /npm (ci|run|install|test)|node |python |make\b/);
});
