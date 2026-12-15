import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { checkDoiReadiness } from '../tools/lib/doi-readiness.mjs';

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'iv-doi-'));
}

test('a missing snapshot is a blocker, not a claimed DOI', () => {
  const root = tempRoot();
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'dataset-identity.json'), JSON.stringify({ title: 'T', citationUrl: 'https://x.test' }));
    const report = checkDoiReadiness({ root });
    assert.equal(report.ready, false);
    assert.equal(report.deposited, false);
    assert.ok(report.blockers.some((blocker) => /no dated snapshot/.test(blocker)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a complete deposit set is ready but still not deposited', () => {
  const root = tempRoot();
  try {
    const dir = path.join(root, 'data', 'snapshots', '2026-12-04');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'dataset-identity.json'), JSON.stringify({
      title: 'Irish Visa Decision Tracker',
      citationUrl: 'https://x.test/data-study',
      doi: null,
      doiUrl: null,
    }));
    fs.writeFileSync(path.join(dir, 'metadata.json'), '{}');
    fs.writeFileSync(path.join(dir, 'CITATION.cff'), 'title: Irish Visa Decision Tracker\n');
    fs.writeFileSync(path.join(dir, 'zenodo.json'), JSON.stringify({ upload_type: 'dataset' }));
    const report = checkDoiReadiness({ root });
    assert.equal(report.snapshot, '2026-12-04');
    assert.equal(report.ready, true);
    assert.equal(report.deposited, false);
    assert.equal(report.doi, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
