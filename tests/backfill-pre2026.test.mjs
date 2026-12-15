import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { buildPre2026 } from '../tools/data/backfill-pre2026.mjs';

function archiveDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-pre2026-'));
  fs.mkdirSync(path.join(root, 'data', 'archive', 'pre-2026'), { recursive: true });
  return root;
}

test('no archive means no rows, never inferred history', () => {
  const root = archiveDir();
  try {
    const report = buildPre2026({ root });
    assert.equal(report.available, false);
    assert.deepEqual(report.rows, []);
    assert.match(report.reason, /Nothing is backfilled/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a checksummed CSV archive becomes dated history rows', () => {
  const root = archiveDir();
  try {
    const dir = path.join(root, 'data', 'archive', 'pre-2026');
    const csv = 'application_number,decision,decision_date\n12345678,Approved,2025-12-30\n87654321,Refused,2025-02-01\n';
    fs.writeFileSync(path.join(dir, 'new-delhi-2025.csv'), csv);
    const checksum = crypto.createHash('sha256').update(Buffer.from(csv)).digest('hex');
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
      files: [{
        file: 'new-delhi-2025.csv',
        office: 'new-delhi',
        report_date: '2025-12-31',
        source_url: 'https://example.test/file.csv',
        checksum,
      }],
    }));
    const report = buildPre2026({ root });
    assert.equal(report.available, true);
    assert.equal(report.counts.rows, 2);
    assert.equal(report.counts.from, '2025-02-01');
    assert.equal(report.counts.to, '2025-12-30');
    assert.ok(report.rows.every((row) => row.office === 'new-delhi' && row.checksum === checksum));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a checksum mismatch is reported and the file is skipped', () => {
  const root = archiveDir();
  try {
    const dir = path.join(root, 'data', 'archive', 'pre-2026');
    fs.writeFileSync(path.join(dir, 'x.csv'), 'application_number,decision,decision_date\n12345678,Approved,2025-12-30\n');
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
      files: [{ file: 'x.csv', office: 'dublin', report_date: '2025-12-31', checksum: 'deadbeef' }],
    }));
    const report = buildPre2026({ root });
    assert.equal(report.available, true);
    assert.equal(report.counts.rows, 0);
    assert.equal(report.issues[0].issue, 'checksum mismatch');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
