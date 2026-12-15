import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  BACKUP_FILES,
  missingBackupFiles,
} from '../tools/data/decision-backup.mjs';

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
