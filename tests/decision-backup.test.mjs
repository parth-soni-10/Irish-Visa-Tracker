import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  BACKUP_FILES,
  hashFile,
  missingBackupFiles,
  writeBackup,
} from '../tools/data/decision-backup.mjs';
import { dataChanged } from '../tools/data/data-changed.mjs';

test('every stored decision file is in the daily backup list', () => {
  assert.deepEqual(BACKUP_FILES, [...new Set(BACKUP_FILES)], 'backup list has a duplicate');
  assert.deepEqual(missingBackupFiles(), [], 'add the missing file to tools/data/decision-backup.mjs BACKUP_FILES');
});

test('a new stored decision file fails until it is added to the backup list', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-backup-list-'));
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'embassy-london.json'), '{}\n');
    assert.deepEqual(missingBackupFiles(root), ['data/embassy-london.json']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a same-day backup ignores generated timestamp churn but updates for new decision data', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-backup-idempotent-'));
  try {
    for (const file of BACKUP_FILES) {
      const target = path.join(root, ...file.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `{"file":"${file}"}\n`);
    }
    const date = '2026-12-30';
    const first = writeBackup({ root, date, now: new Date('2026-12-30T14:00:00Z') });
    assert.equal(first.unchanged, false);
    const manifestPath = path.join(root, 'docs', 'backups', 'decisions', date, 'manifest.json');
    const firstManifest = fs.readFileSync(manifestPath, 'utf8');
    const firstCopy = path.join(root, 'docs', 'backups', 'decisions', date, 'data', 'data_manifest.json');

    // A repeat read of unchanged files moves only run stamps and the Dublin
    // cache-busting note. The same-day backup must stay byte-for-byte identical.
    fs.writeFileSync(path.join(root, 'data', 'data_manifest.json'), '{"generated_at":"later"}\n');
    fs.writeFileSync(path.join(root, 'data', 'freshness.json'), '{"generated_at":"later"}\n');
    fs.writeFileSync(path.join(root, 'data', 'visa_meta.json'), '{"lastRunAt":"later"}\n');
    fs.writeFileSync(path.join(root, 'data', 'run-slo.json'), '{"generated_at":"later"}\n');
    const second = writeBackup({ root, date, now: new Date('2026-12-30T15:00:00Z') });
    assert.equal(second.unchanged, true);
    assert.equal(fs.readFileSync(manifestPath, 'utf8'), firstManifest);
    assert.equal(fs.readFileSync(firstCopy, 'utf8'), `{"file":"data/data_manifest.json"}\n`);

    // New decision rows are real content and replace the backup and manifest.
    fs.writeFileSync(path.join(root, 'data', 'embassy-new-delhi.json'), '{"decisions":[{"number":"1"}]}\n');
    const third = writeBackup({ root, date, now: new Date('2026-12-30T16:00:00Z') });
    assert.equal(third.unchanged, false);
    const thirdManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(thirdManifest.created_at, '2026-12-30T16:00:00.000Z');
    const copyPath = path.join(root, 'docs', 'backups', 'decisions', date, 'data', 'embassy-new-delhi.json');
    assert.equal(hashFile(copyPath).sha256, hashFile(path.join(root, 'data', 'embassy-new-delhi.json')).sha256);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a repeat daily read does not make the backup look like a source change', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-backup-changed-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  try {
    for (const file of BACKUP_FILES) {
      const target = path.join(root, ...file.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `{"file":"${file}"}\n`);
    }
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('add', '.');
    git('commit', '-qm', 'initial');
    const date = '2026-12-30';
    writeBackup({ root, date, now: new Date('2026-12-30T14:00:00Z') });
    git('add', '.');
    git('commit', '-qm', 'first backup');

    // A second read moves generated stamps but changes no decision content.
    fs.writeFileSync(path.join(root, 'data', 'data_manifest.json'), '{"generated_at":"later"}\n');
    fs.writeFileSync(path.join(root, 'data', 'visa_meta.json'), '{"lastRunAt":"later"}\n');
    const second = writeBackup({ root, date, now: new Date('2026-12-30T15:00:00Z') });
    assert.equal(second.unchanged, true);
    assert.equal(dataChanged([
      'data/visa_decisions.json',
      'data/embassy-new-delhi.json',
      'data/office-figure-history.json',
      'docs/backups/decisions',
    ], root), false, 'the duplicate run must not open a timestamp-only data PR');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
