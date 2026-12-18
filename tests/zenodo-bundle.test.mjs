import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { buildZenodoBundle } from '../tools/data/zenodo-bundle.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-zenodo-'));
  const snapshot = path.join(root, 'data', 'snapshots', '2026-12-04');
  fs.mkdirSync(snapshot, { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'study'), { recursive: true });
  fs.writeFileSync(path.join(snapshot, 'metadata.json'), '{}');
  fs.writeFileSync(path.join(snapshot, 'CITATION.cff'), 'title: Test\n');
  fs.writeFileSync(path.join(snapshot, 'zenodo.json'), JSON.stringify({ upload_type: 'dataset' }));
  fs.writeFileSync(path.join(root, 'data', 'dataset-identity.json'), JSON.stringify({ title: 'Test dataset', creator: 'Tester' }));
  fs.writeFileSync(path.join(root, 'data', 'embassy-dublin.json'), '{}');
  fs.writeFileSync(path.join(root, 'data', 'study', 'office-summary.csv'), 'a,b\n1,2\n');
  return { root, snapshot };
}

test('the Zenodo bundle copies the deposit set and writes checksums', () => {
  const { root } = fixture();
  try {
    const out = path.join(root, 'bundle');
    const result = buildZenodoBundle({ root, outDir: out });
    assert.equal(result.snapshot, '2026-12-04');
    assert.ok(fs.existsSync(path.join(out, 'zenodo.json')));
    assert.ok(fs.existsSync(path.join(out, 'embassy-dublin.json')));
    assert.ok(fs.existsSync(path.join(out, 'study', 'office-summary.csv')));
    assert.match(fs.readFileSync(path.join(out, 'DEPOSIT.md'), 'utf8'), /not minted/);
    const sums = fs.readFileSync(path.join(out, 'SHA256SUMS'), 'utf8');
    assert.match(sums, /zenodo\.json/);
    assert.match(sums, /embassy-dublin\.json/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a snapshot missing its deposit metadata fails loudly', () => {
  const { root, snapshot } = fixture();
  try {
    fs.rmSync(path.join(snapshot, 'CITATION.cff'));
    assert.throws(() => buildZenodoBundle({ root, outDir: path.join(root, 'bundle') }), /CITATION\.cff/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
