import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ROOT as PROBE_ROOT } from '../tools/qa/source-contract-probe.mjs';

const probe = fileURLToPath(new URL('../tools/qa/source-contract-probe.mjs', import.meta.url));
const REPO_ROOT = path.resolve(fileURLToPath(new URL('../', import.meta.url)));

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'source-contract-'));
  const data = path.join(root, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(
    path.join(root, 'embassy-config.json'),
    JSON.stringify({
      embassies: [{
        slug: 'dublin',
        enabled: true,
        url: 'http://127.0.0.1:1/visa-decisions',
        parser: 'ods-cumulative',
        minRows: 1,
      }],
    }),
  );
  const baseline = {
    generated_at: '2026-12-01T00:00:00.000Z',
    offices: { dublin: { sha256: 'old-dublin', rows: 40 } },
  };
  fs.writeFileSync(path.join(data, 'source-contracts.json'), JSON.stringify(baseline));
  fs.writeFileSync(
    path.join(root, 'blocked-fetch.mjs'),
    "globalThis.fetch = async () => { throw new Error('HTTP 403'); };\n",
  );
  return { root, data, baseline };
}

function runProbe(root, extraArgs = []) {
  const result = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(path.join(root, 'blocked-fetch.mjs')).href, probe, ...extraArgs],
    {
      env: {
        ...process.env,
        SOURCE_CONTRACT_ROOT: root,
        GITHUB_TOKEN: '',
        CONTRACT_REVIEWER: 'test-reviewer',
        CONTRACT_REVIEW_REASON: 'blocked source fixture',
      },
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  return JSON.parse(fs.readFileSync(path.join(root, 'data/source-contract-status.json'), 'utf8'));
}

test('the probe defaults to the repository root, not its own tools directory', () => {
  assert.equal(PROBE_ROOT, REPO_ROOT);
  assert.ok(fs.existsSync(path.join(PROBE_ROOT, 'embassy-config.json')));
  assert.ok(fs.existsSync(path.join(PROBE_ROOT, 'data', 'source-contracts.json')));
});

test('a blocked-only probe is green, writes blocked evidence, and leaves the contract alone', () => {
  const { root, data, baseline } = fixture();
  try {
    const status = runProbe(root);
    assert.equal(status.outcome, 'success');
    assert.deepEqual(status.violations, []);
    assert.ok(Array.isArray(status.source_fallbacks));
    assert.match(status.blocked[0], /^dublin: /);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(data, 'source-contracts.json'), 'utf8')),
      baseline,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('accepting while blocked preserves the previous office entry', () => {
  const { root, data } = fixture();
  try {
    const status = runProbe(root, ['--accept']);
    assert.equal(status.outcome, 'success');
    assert.match(status.blocked[0], /^dublin: /);
    const contract = JSON.parse(fs.readFileSync(path.join(data, 'source-contracts.json'), 'utf8'));
    assert.equal(contract.offices.dublin.sha256, 'old-dublin');
    assert.equal(contract.offices.dublin.rows, 40);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
