import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  annotateSourceArtifact,
  archiveSourceArtifact,
  artifactIndexPath,
  readArtifactIndex,
} from '../tools/qa/source-artifacts.mjs';

test('raw source bytes are archived once by SHA-256', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'irish-visa-artifacts-'));
  try {
    const first = archiveSourceArtifact({
      dataDir: dir,
      office: 'abuja',
      url: 'https://example.test/week.pdf',
      buffer: Buffer.from('exact source bytes'),
      fetchedAt: '2026-12-01T00:00:00.000Z',
      contentType: 'application/pdf',
    });
    assert.match(first.sha256, /^[0-9a-f]{64}$/);
    assert.ok(fs.existsSync(path.join(dir, ...first.file.split('/'))));
    const before = fs.readFileSync(artifactIndexPath(dir));

    const duplicate = archiveSourceArtifact({
      dataDir: dir,
      office: 'abuja',
      url: 'https://example.test/week.pdf',
      buffer: Buffer.from('exact source bytes'),
      fetchedAt: '2026-12-02T00:00:00.000Z',
    });
    assert.equal(duplicate.sha256, first.sha256);
    assert.deepEqual(fs.readFileSync(artifactIndexPath(dir)), before, 'duplicate archive mutated the index');

    annotateSourceArtifact({
      dataDir: dir,
      office: 'abuja',
      sha256: first.sha256,
      reportDate: '2026-11-29',
      sourceChecksum: 'abc123',
    });
    const entry = readArtifactIndex(dir).artifacts[0];
    assert.equal(entry.report_date, '2026-11-29');
    assert.equal(entry.source_checksum, 'abc123');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('per-office retention removes the oldest artifact and its file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'irish-visa-artifacts-'));
  try {
    const first = archiveSourceArtifact({
      dataDir: dir,
      office: 'abuja',
      url: 'https://example.test/one.pdf',
      buffer: Buffer.from('one'),
      fetchedAt: '2026-12-01T00:00:00.000Z',
      retention: 1,
    });
    const second = archiveSourceArtifact({
      dataDir: dir,
      office: 'abuja',
      url: 'https://example.test/two.pdf',
      buffer: Buffer.from('two'),
      fetchedAt: '2026-12-02T00:00:00.000Z',
      retention: 1,
    });
    assert.equal(readArtifactIndex(dir).artifacts.length, 1);
    assert.equal(readArtifactIndex(dir).artifacts[0].sha256, second.sha256);
    assert.equal(fs.existsSync(path.join(dir, ...first.file.split('/'))), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
