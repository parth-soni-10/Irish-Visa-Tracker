/**
 * Data publication contract.
 *
 * Every workflow that changes data/ must go through the protected-main PR
 * publisher. Direct pushes fail branch protection with "7 of 7 required status
 * checks are expected", which loses observations. Pin the publisher and the
 * approval/merge/deploy steps here; each workflow serializes only its own runs
 * so GitHub cannot replace a pending run from another schedule.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const workflows = new URL('.github/workflows/', root);
const script = fs.readFileSync(new URL('tools/publish-data-pr.sh', root), 'utf8');

const DATA_WORKFLOWS = [
  'scrape.yml',
  'timelines.yml',
  'track_1g.yml',
  'track_permits.yml',
  'source-contract.yml',
  'source-canary.yml',
  'replay-archive.yml',
  'monitor.yml',
  'ml-retrain.yml',
];

test('every data writer publishes through the checked PR helper', () => {
  for (const name of DATA_WORKFLOWS) {
    const body = fs.readFileSync(new URL(name, workflows), 'utf8');
    assert.match(body, /tools\/publish-data-pr\.sh/, `${name} must use the protected publisher`);
    assert.doesNotMatch(body, /git push|git commit/, `${name} must not bypass branch protection`);
    assert.match(body, /group:\s*data-writer-/, `${name} must serialize its own data writes`);
    assert.doesNotMatch(body, /group:\s*main-data-writer/, `${name} must not share a cross-workflow lock`);
    assert.match(body, /pull-requests:\s*write/, `${name} needs pull-requests: write`);
    assert.match(body, /actions:\s*write/, `${name} needs actions: write`);
  }
});

test('the publisher approves, checks, merges and deploys', () => {
  assert.match(script, /gh pr create/);
  assert.match(script, /actions\/runs\/\$run_id\/approve/);
  assert.match(script, /gh run watch[\s\S]*--exit-status/);
  assert.match(script, /gh pr merge[\s\S]*--squash/);
  assert.match(script, /gh workflow run Tests[\s\S]*--ref main/);
  assert.match(script, /gh pr update-branch "\$pr_number"/);
  assert.match(script, /main advanced while checks ran/);
  assert.match(script, /gh pr comment "\$pr_number"/);
});

test('retired direct-push examples are gone', () => {
  assert.doesNotMatch(script, /git push origin main/);
  assert.doesNotMatch(script, /git push\s*$/m);
});
