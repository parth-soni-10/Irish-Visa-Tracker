/**
 * Data publication contract.
 *
 * Every workflow that changes data/ must go through the protected-main PR
 * publisher. Direct pushes fail branch protection because the required PR
 * checks are missing, which loses observations. Pin the publisher and the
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
  'track_1g.yml',
  'track_permits.yml',
  'source-health.yml',
  'monitor.yml',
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

test('every reliability writer regenerates derived files before publishing', () => {
  // The build regenerates stream-freshness.json and run-slo.json from the
  // attempt ledger. A workflow that publishes only its raw data leaves the
  // build-clean gate with a diff it can never clear, which blocked the 1G and
  // permit observations on 6 December 2026.
  for (const name of ['track_1g.yml', 'track_permits.yml', 'source-health.yml']) {
    const body = fs.readFileSync(new URL(name, workflows), 'utf8');
    // Each workflow must run rebuild:pages and build before publishing,
    // so the data PR includes the regenerated derived files.
    assert.match(body, /npm run rebuild:pages/, `${name} must regenerate derived pages`);
    assert.match(body, /npm run build/, `${name} must build static assets`);
    assert.match(body, /publish-data-pr\.sh/, `${name} must publish through the protected gate`);
  }

  const sourceHealth = fs.readFileSync(new URL('source-health.yml', workflows), 'utf8');
  assert.match(
    sourceHealth,
    /Refresh reliability state[\s\S]*?node tools\/reliability\.mjs --write/,
    'source-health must rebuild reliability state after the probe',
  );
  assert.match(sourceHealth, /workflow_dispatch:[\s\S]*?job:/, 'source-health must let a dispatch select one job');
  assert.match(sourceHealth, /inputs\.job == 'probe'/, 'the probe must still run on dispatch');

  const track1g = fs.readFileSync(new URL('track_1g.yml', workflows), 'utf8');
  assert.match(track1g, /--manual-run-date/, 'manual 1G observations must be able to target a reviewed day');
  assert.match(track1g, /id: manual/, 'the manual step must expose its outcome');
  assert.match(
    track1g,
    /Publish updated history[\s\S]*?steps\.skip\.outputs\.present == 'true'/,
    'a recorded skipped attempt must be published even without a data diff',
  );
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
