import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import * as yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, '.github', 'workflows');
const PINNED = /^[^@\s]+@[0-9a-f]{40}$/;

test('every workflow parses and every action stays pinned', () => {
  const files = fs.readdirSync(DIR).filter((name) => /\.ya?ml$/i.test(name));
  // A floor, not a target: consolidation reduces the number deliberately, but
  // a bad path or an empty directory must still fail loudly.
  assert.ok(files.length >= 12, `only ${files.length} workflow file(s) found`);
  for (const file of files) {
    const text = fs.readFileSync(path.join(DIR, file), 'utf8');
    let config;
    try {
      config = yaml.load(text);
    } catch (error) {
      assert.fail(`${file}: ${error.message}`);
    }
    assert.ok(config && typeof config === 'object', `${file} has no mapping`);
    assert.ok(config.on, `${file} has no trigger`);
    assert.ok(config.jobs && typeof config.jobs === 'object', `${file} has no jobs`);
    for (const [name, job] of Object.entries(config.jobs)) {
      if (!job || typeof job !== 'object') continue;
      assert.ok(job['runs-on'] || job.uses, `${file}:${name} has no runner or reusable workflow`);
      const uses = [job.uses, ...(Array.isArray(job.steps) ? job.steps.map((step) => step && step.uses) : [])]
        .filter(Boolean);
      for (const action of uses) {
        if (action.startsWith('./')) continue;
        assert.match(action, PINNED, `${file}:${name} uses an unpinned action: ${action}`);
      }
    }
  }
});

test('workflows avoid pull_request_target, which this repository blocks', () => {
  for (const file of fs.readdirSync(DIR).filter((name) => /\.ya?ml$/i.test(name))) {
    const config = yaml.load(fs.readFileSync(path.join(DIR, file), 'utf8'));
    assert.ok(!config.on || !config.on.pull_request_target,
      `${file} must not use pull_request_target; every such run failed at startup here`);
  }
});
