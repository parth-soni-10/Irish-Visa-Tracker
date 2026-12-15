import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { buildRunSlo } from '../tools/data/reliability.mjs';
import { findAnomalies } from '../tools/qa/anomaly-check.mjs';
import { auditArchive, restoreTest } from '../tools/qa/archive-maintenance.mjs';

function tempData() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-reliability-'));
}

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

test('run SLO measures detection and first success after the due date', () => {
  const dir = tempData();
  write(path.join(dir, 'freshness.json'), {
    offices: [{
      slug: 'abuja',
      due_at: '2026-11-28',
      overdue: true,
      last_success_at: '2026-12-01T12:00:00.000Z',
      last_attempt_at: '2026-12-01T12:00:00.000Z',
    }],
  });
  write(path.join(dir, 'ingest-ledger.json'), {
    attempts: [
      { stream: 'embassy-ingest', office: 'abuja', attempted_at: '2026-11-27T23:00:00.000Z', outcome: 'source_unavailable' },
      { stream: 'embassy-ingest', office: 'abuja', attempted_at: '2026-11-30T12:00:00.000Z', outcome: 'source_unavailable' },
      { stream: 'embassy-ingest', office: 'abuja', attempted_at: '2026-12-01T12:00:00.000Z', outcome: 'success' },
    ],
  });
  const result = buildRunSlo(dir, Date.parse('2026-12-01T13:00:00.000Z'));
  const office = result.offices[0];
  assert.equal(office.detection_at, '2026-11-30T12:00:00.000Z');
  assert.equal(office.detection_hours, 60);
  assert.equal(office.first_success_at, '2026-12-01T12:00:00.000Z');
  assert.equal(office.ingest_hours, 84);
});

test('anomaly detection flags a valid-shaped count jump and a repeated payload without failing the run', () => {
  const dir = tempData();
  write(path.join(dir, 'data_manifest.json'), {
    offices: [{
      slug: 'abuja',
      report_date: '2026-12-01',
      decisions: 9000,
      approved: 8000,
      refused: 1000,
      archive_reports: [
        { report_date: '2026-12-01', decisions: 9000 },
        { report_date: '2026-11-24', decisions: 100 },
        { report_date: '2026-11-17', decisions: 120 },
        { report_date: '2026-11-10', decisions: 90 },
      ],
    }],
  });
  write(path.join(dir, 'reports', 'index.json'), {
    offices: {
      abuja: [
        { report_date: '2026-12-01', checksum: 'same', decisions: 9000 },
        { report_date: '2026-11-24', checksum: 'same', decisions: 9000 },
      ],
    },
  });
  write(path.join(dir, 'freshness.json'), { offices: [] });
  const result = findAnomalies({ dataDir: dir });
  assert.ok(result.findings.some((finding) => finding.kind === 'count_jump'));
  assert.ok(result.findings.some((finding) => finding.kind === 'repeated_payload'));
  assert.equal(result.counts.high, 1);
});

test('archive audit catches a corrupted artifact and restore test copies the latest bytes', () => {
  const dir = tempData();
  const bytes = Buffer.from('official source bytes');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  write(path.join(dir, 'source-artifacts', 'index.json'), {
    artifacts: [{
      office: 'abuja',
      sha256: sha,
      bytes: bytes.length,
      file: 'source-artifacts/abuja/source.bin',
      first_seen_at: '2026-12-01T00:00:00.000Z',
    }],
  });
  fs.mkdirSync(path.join(dir, 'source-artifacts', 'abuja'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'source-artifacts', 'abuja', 'source.bin'), bytes);
  assert.equal(auditArchive({ dataDir: dir }).ok, true);
  assert.equal(restoreTest({ dataDir: dir }).ok, true);
  fs.writeFileSync(path.join(dir, 'source-artifacts', 'abuja', 'source.bin'), 'tampered');
  const result = auditArchive({ dataDir: dir });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => finding.code === 'checksum-mismatch'));
});
